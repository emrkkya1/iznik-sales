import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ platform: { OS: 'android' }, requireModule: vi.fn() }));
vi.mock('react-native', () => ({ Platform: mocks.platform }));
vi.mock('expo', () => ({ requireOptionalNativeModule: mocks.requireModule }));

beforeEach(() => { vi.resetModules(); vi.clearAllMocks(); });

describe('Android updater availability', () => {
  it('loads the local module on Android', async () => {
    mocks.platform.OS = 'android';
    const native = { installedVersion: vi.fn() };
    mocks.requireModule.mockReturnValue(native);
    expect((await import('@/services/appUpdater')).appUpdater).toBe(native);
    expect(mocks.requireModule).toHaveBeenCalledWith('IznikAppUpdater');
  });

  it('does not crash in Expo Go without the native module', async () => {
    mocks.platform.OS = 'android';
    mocks.requireModule.mockReturnValue(null);
    expect((await import('@/services/appUpdater')).appUpdater).toBeNull();
  });

  it.each(['ios', 'web'])('does not request an APK installer on %s', async (platform) => {
    mocks.platform.OS = platform;
    expect((await import('@/services/appUpdater')).appUpdater).toBeNull();
    expect(mocks.requireModule).not.toHaveBeenCalled();
  });
});
