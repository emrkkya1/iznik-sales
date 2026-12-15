export const UPDATE_REPOSITORY = 'osmankamilcil/iznik-sales';
export const RELEASE_ENDPOINT = `https://api.github.com/repos/${UPDATE_REPOSITORY}/releases/latest`;
export const MAX_APK_BYTES = 200 * 1024 * 1024;

export type AppRelease = {
  version: string;
  url: string;
  bytes: number;
  sha256: string;
};

/** Expo wraps native failures; show the useful cause, not Java/bridge details. */
export function appUpdateErrorMessage(error: unknown): string {
  if (!(error instanceof Error)) return 'Güncelleme tamamlanamadı. Lütfen yeniden deneyin.';
  const cause = error.message.split(/\n?→ Caused by:/).pop()?.trim() ?? '';
  const message = cause.replace(/^(?:[\w$]+\.)+[\w$]+(?:Exception|Error):\s*/, '');
  if (/timed? out|timeout|network|unable to resolve host/i.test(message)) {
    return 'Güncelleme indirilemedi. İnternet bağlantınızı kontrol edip yeniden deneyin.';
  }
  return message.slice(0, 500) || 'Güncelleme tamamlanamadı. Lütfen yeniden deneyin.';
}

function versionParts(value: string): number[] | null {
  const match = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(value);
  if (!match) return null;
  const parts = match.slice(1).map(Number);
  return parts.every(Number.isSafeInteger) ? parts : null;
}

export function isNewerVersion(candidate: string, installed: string): boolean {
  const next = versionParts(candidate);
  const current = versionParts(installed);
  if (!next || !current) return false;
  for (let index = 0; index < 3; index += 1) {
    if (next[index] !== current[index]) return next[index] > current[index];
  }
  return false;
}

/** Trust one public repository, stable tags and the exact CI-produced APK only. */
export function selectAppRelease(payload: unknown, installedVersion: string): AppRelease | null {
  if (!payload || typeof payload !== 'object') return null;
  const release = payload as Record<string, unknown>;
  if (release.draft !== false || release.prerelease !== false || typeof release.tag_name !== 'string') return null;
  const tag = release.tag_name;
  if (!/^v\d+\.\d+\.\d+$/.test(tag) || !isNewerVersion(tag, installedVersion)) return null;
  if (!Array.isArray(release.assets)) return null;
  const candidates = release.assets.filter((value) => value && typeof value === 'object'
    && value.name === 'app-release.apk' && value.state === 'uploaded');
  if (candidates.length !== 1) return null;
  const asset = candidates[0] as Record<string, unknown>;
  const url = `https://github.com/${UPDATE_REPOSITORY}/releases/download/${tag}/app-release.apk`;
  if (asset.browser_download_url !== url || typeof asset.size !== 'number'
    || !Number.isSafeInteger(asset.size) || asset.size <= 0 || asset.size > MAX_APK_BYTES
    || typeof asset.digest !== 'string' || !/^sha256:[a-f\d]{64}$/i.test(asset.digest)) return null;
  return { version: tag.slice(1), url, bytes: asset.size, sha256: asset.digest.slice(7).toLowerCase() };
}

export async function fetchAppRelease(installedVersion: string): Promise<AppRelease | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(RELEASE_ENDPOINT, {
      signal: controller.signal,
      headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error('Güncellemeler kontrol edilemedi.');
    return selectAppRelease(await response.json(), installedVersion);
  } finally {
    clearTimeout(timeout);
  }
}
