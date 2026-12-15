import { afterEach, describe, expect, it, vi } from 'vitest';

import { appUpdateErrorMessage, fetchAppRelease, isNewerVersion, MAX_APK_BYTES, RELEASE_ENDPOINT, selectAppRelease } from '@/utils/appUpdates';

const digest = 'a'.repeat(64);
function fixture() {
  return {
    draft: false, prerelease: false, tag_name: 'v1.1.6',
    assets: [{
      name: 'app-release.apk', state: 'uploaded', size: 48_000_000,
      digest: `sha256:${digest}`,
      browser_download_url: 'https://github.com/osmankamilcil/iznik-sales/releases/download/v1.1.6/app-release.apk',
    }],
  };
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('app update errors', () => {
  it('removes the native bridge and Java class prefix', () => {
    expect(appUpdateErrorMessage(new Error("Call to function 'IznikAppUpdater.download' has been rejected.\n→ Caused by: java.lang.IllegalStateException: Bu güncelleme cihazınızın işlemcisiyle uyumlu değil.")))
      .toBe('Bu güncelleme cihazınızın işlemcisiyle uyumlu değil.');
  });

  it('maps network failures to an actionable Turkish message', () => {
    expect(appUpdateErrorMessage(new Error('java.net.SocketTimeoutException: Read timed out'))).toMatch(/İnternet bağlantınızı/);
  });

  it('handles missing messages safely', () => {
    expect(appUpdateErrorMessage(null)).toMatch(/Lütfen yeniden deneyin/);
    expect(appUpdateErrorMessage(new Error(''))).toMatch(/Lütfen yeniden deneyin/);
  });
});

describe('app release policy', () => {
  it.each([
    ['1.1.10', '1.1.9', true], ['v2.0.0', '1.99.99', true],
    ['1.2.0', '1.1.99', true], ['1.1.5', '1.1.5', false],
    ['1.1.4', '1.1.5', false], ['1.1.6-beta', '1.1.5', false],
    ['01.1.6', '1.1.5', false], ['1.1.6', 'unknown', false],
    ['999999999999999999.0.0', '1.1.5', false],
  ])('compares %s against %s numerically', (next, current, expected) => {
    expect(isNewerVersion(next, current)).toBe(expected);
  });

  it('selects only the canonical stable APK and its checksum', () => {
    expect(selectAppRelease(fixture(), '1.1.5')).toEqual({
      version: '1.1.6', bytes: 48_000_000, sha256: digest,
      url: fixture().assets[0].browser_download_url,
    });
  });

  it.each([null, {}, { ...fixture(), draft: true }, { ...fixture(), prerelease: true },
    { ...fixture(), draft: undefined }, { ...fixture(), tag_name: 'v1.1.5' },
    { ...fixture(), assets: [] }, { ...fixture(), assets: [...fixture().assets, ...fixture().assets] },
  ])('ignores malformed, old, draft or ambiguous releases', (payload) => {
    expect(selectAppRelease(payload, '1.1.5')).toBeNull();
  });

  it.each([
    { name: 'debug.apk' }, { state: 'new' }, { digest: null }, { digest: 'sha256:invalid' },
    { size: 0 }, { size: MAX_APK_BYTES + 1 }, { size: 1.5 },
    { browser_download_url: 'http://github.com/osmankamilcil/iznik-sales/releases/download/v1.1.6/app-release.apk' },
    { browser_download_url: 'https://github.com.evil.test/osmankamilcil/iznik-sales/releases/download/v1.1.6/app-release.apk' },
    { browser_download_url: 'https://github.com/emrkkya1/iznik-sales/releases/download/v1.1.6/app-release.apk' },
    { browser_download_url: 'https://github.com/osmankamilcil/iznik-sales/releases/download/v1.1.6/app-release.apk?token=secret' },
  ])('rejects untrusted APK metadata %j', (overrides) => {
    const payload = fixture();
    expect(selectAppRelease({ ...payload, assets: [{ ...payload.assets[0], ...overrides }] }, '1.1.5')).toBeNull();
  });
});

describe('GitHub release requests', () => {
  it('uses the public release endpoint without credentials', async () => {
    const request = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => fixture() });
    vi.stubGlobal('fetch', request);
    expect((await fetchAppRelease('1.1.5'))?.version).toBe('1.1.6');
    expect(request).toHaveBeenCalledWith(RELEASE_ENDPOINT, {
      signal: expect.any(AbortSignal),
      headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    });
  });

  it('treats missing releases as no update', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ status: 404 }));
    expect(await fetchAppRelease('1.1.5')).toBeNull();
  });

  it('reports rate limits and server failures', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 403 }));
    await expect(fetchAppRelease('1.1.5')).rejects.toThrow('Güncellemeler kontrol edilemedi.');
  });

  it('aborts a stalled request after 15 seconds', async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    vi.stubGlobal('fetch', vi.fn((_url, options) => {
      signal = options.signal;
      return new Promise((_resolve, reject) => signal!.addEventListener('abort', () => reject(new Error('aborted'))));
    }));
    const outcome = expect(fetchAppRelease('1.1.5')).rejects.toThrow('aborted');
    await vi.advanceTimersByTimeAsync(15_000);
    await outcome;
    expect(signal?.aborted).toBe(true);
  });
});
