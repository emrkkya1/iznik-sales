import { NativeModule, requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

import type { AppRelease } from '@/utils/appUpdates';

export type InstallResult = 'permission-required' | 'installer-opened';
type UpdateEvents = {
  downloadProgress: (event: { progress: number }) => void;
  installStatus: (event: { status: InstallResult | 'permission-denied' | 'error'; message?: string }) => void;
};

declare class AppUpdaterModule extends NativeModule<UpdateEvents> {
  installedVersion(): string;
  download(release: AppRelease): Promise<void>;
  install(): Promise<InstallResult>;
}

// Expo Go, iOS and the web do not have an Android package installer.
export const appUpdater = Platform.OS === 'android'
  ? requireOptionalNativeModule<AppUpdaterModule>('IznikAppUpdater')
  : null;
