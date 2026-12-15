// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(), download: vi.fn(), install: vi.fn(), installedVersion: vi.fn(),
  listeners: new Map<string, (event: any) => void>(),
  appState: vi.fn(), logMutation: vi.fn(),
}));

vi.mock('@/services/appUpdater', () => ({ appUpdater: {
  installedVersion: mocks.installedVersion, download: mocks.download, install: mocks.install,
  addListener: (name: string, callback: (event: any) => void) => {
    mocks.listeners.set(name, callback);
    return { remove: () => mocks.listeners.delete(name) };
  },
} }));
vi.mock('@/utils/appUpdates', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/utils/appUpdates')>(), fetchAppRelease: mocks.fetch,
}));
vi.mock('@/utils/logger', () => ({ instrumentQuery: (_name: string, fn: unknown) => fn, logMutation: mocks.logMutation }));
vi.mock('react-native', () => ({ AppState: { addEventListener: mocks.appState } }));

import { useAppUpdates } from '@/hooks/useAppUpdates';

const release = { version: '1.1.6', url: 'https://github.com/example.apk', bytes: 100, sha256: 'a'.repeat(64) };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listeners.clear();
  mocks.installedVersion.mockReturnValue('1.1.5');
  mocks.fetch.mockResolvedValue(release);
  mocks.download.mockResolvedValue(undefined);
  mocks.install.mockResolvedValue('installer-opened');
  mocks.appState.mockReturnValue({ remove: vi.fn() });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

async function available() {
  const hook = renderHook(() => useAppUpdates());
  await waitFor(() => expect(hook.result.current.release).toEqual(release));
  return hook;
}

describe('shared app updates', () => {
  it('checks the installed native version and prompts at startup', async () => {
    const { result } = await available();
    expect(mocks.fetch).toHaveBeenCalledWith('1.1.5');
    expect(result.current.visible).toBe(true);
    expect(mocks.download).not.toHaveBeenCalled();
  });

  it('Sonra hides the prompt but keeps the update available to both headers', async () => {
    const { result } = await available();
    act(() => result.current.dismiss());
    expect(result.current.visible).toBe(false);
    expect(result.current.release).toEqual(release);
    act(() => result.current.show());
    expect(result.current.visible).toBe(true);
    expect(mocks.download).not.toHaveBeenCalled();
  });

  it('downloads before opening the installer and updates progress', async () => {
    const { result } = await available();
    mocks.download.mockImplementation(async () => {
      expect(mocks.install).not.toHaveBeenCalled();
      mocks.listeners.get('downloadProgress')?.({ progress: 55 });
    });
    await act(async () => { await result.current.update(); });
    expect(result.current.progress).toBe(55);
    expect(mocks.download).toHaveBeenCalledWith(release);
    expect(result.current.phase).toBe('installer-opened');
    expect(mocks.logMutation).toHaveBeenCalledWith('install_app_update', 'success', expect.objectContaining({ status: 'installer-opened' }));
  });

  it('blocks duplicate downloads and dismissal while downloading', async () => {
    let finish!: () => void;
    mocks.download.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve; }));
    const { result } = await available();
    let first!: Promise<void>;
    act(() => { first = result.current.update(); });
    act(() => { void result.current.update(); result.current.dismiss(); });
    expect(mocks.download).toHaveBeenCalledTimes(1);
    expect(result.current.visible).toBe(true);
    await act(async () => { finish(); await first; });
  });

  it('handles install permission return and retries without downloading again', async () => {
    mocks.install.mockResolvedValueOnce('permission-required').mockResolvedValue('installer-opened');
    const { result } = await available();
    await act(async () => { await result.current.update(); });
    expect(result.current.phase).toBe('permission-required');
    act(() => mocks.listeners.get('installStatus')?.({ status: 'permission-denied' }));
    expect(result.current.error).toMatch(/Kurulum izni/);
    await act(async () => { await result.current.update(); });
    expect(mocks.download).toHaveBeenCalledTimes(1);
    expect(mocks.install).toHaveBeenCalledTimes(2);
  });

  it('shows errors and retries a failed download rather than installing it', async () => {
    mocks.download.mockRejectedValueOnce(new Error('Checksum mismatch'));
    const { result } = await available();
    await act(async () => { await result.current.update(); });
    expect(result.current.error).toBe('Checksum mismatch');
    expect(mocks.install).not.toHaveBeenCalled();
    await act(async () => { await result.current.update(); });
    expect(mocks.download).toHaveBeenCalledTimes(2);
    expect(result.current.error).toBeNull();
  });

  it('does not disrupt startup when offline or already up to date', async () => {
    mocks.fetch.mockRejectedValueOnce(new Error('offline'));
    const hook = renderHook(() => useAppUpdates());
    await act(async () => { await Promise.resolve(); });
    expect(hook.result.current.visible).toBe(false);
    expect(hook.result.current.error).toBeNull();
    hook.unmount();
    mocks.fetch.mockResolvedValueOnce(null);
    const current = renderHook(() => useAppUpdates());
    await act(async () => { await Promise.resolve(); });
    expect(current.result.current.release).toBeNull();
  });

  it('removes native listeners when unmounted', async () => {
    const { unmount } = await available();
    unmount();
    expect(mocks.listeners.size).toBe(0);
  });

  it('throttles foreground checks and never repeats the same deferred prompt in a session', async () => {
    let now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const { result } = await available();
    act(() => result.current.dismiss());
    const onState = mocks.appState.mock.calls[0][1];
    await act(async () => { onState('active'); });
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    now += 31 * 60_000;
    await act(async () => { onState('active'); });
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
    expect(result.current.visible).toBe(false);
    expect(result.current.release).toEqual(release);
  });

  it('resumes installation automatically when the native permission screen returns', async () => {
    mocks.install.mockResolvedValue('permission-required');
    const { result } = await available();
    await act(async () => { await result.current.update(); });
    act(() => mocks.listeners.get('installStatus')?.({ status: 'installer-opened' }));
    expect(result.current.phase).toBe('installer-opened');
    expect(result.current.error).toBeNull();
    expect(mocks.download).toHaveBeenCalledTimes(1);
  });
});
