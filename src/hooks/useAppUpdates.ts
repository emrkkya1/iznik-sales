import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { appUpdater } from '@/services/appUpdater';
import { appUpdateErrorMessage, fetchAppRelease, type AppRelease } from '@/utils/appUpdates';
import { instrumentQuery, logMutation } from '@/utils/logger';

type Phase = 'available' | 'downloading' | 'ready' | 'permission-required' | 'installer-opened';
const checkRelease = instrumentQuery('github_app_release', fetchAppRelease, (release) => ({ version: release?.version ?? null }));

export function useAppUpdates() {
  const [release, setRelease] = useState<AppRelease | null>(null);
  const [visible, setVisible] = useState(false);
  const [phase, setPhase] = useState<Phase>('available');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const downloaded = useRef(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    const nativeUpdater = appUpdater;
    if (!nativeUpdater) return;
    let checking = false;
    let disposed = false;
    let lastCheck = 0;
    let notifiedVersion: string | null = null;
    const check = async () => {
      if (checking || busy.current || Date.now() - lastCheck < 30 * 60_000) return;
      checking = true;
      lastCheck = Date.now();
      try {
        const next = await checkRelease(nativeUpdater.installedVersion());
        if (!disposed && !busy.current && next && next.version !== notifiedVersion) {
          notifiedVersion = next.version;
          downloaded.current = false;
          setRelease(next);
          setPhase('available');
          setError(null);
          setVisible(true);
        }
      } catch {
        // Offline/rate-limited startup must not interrupt deliveries or login.
      } finally {
        checking = false;
      }
    };
    void check();
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') void check();
    });
    const downloadEvents = nativeUpdater.addListener('downloadProgress', ({ progress: value }) => {
      if (alive.current) setProgress(Math.min(100, Math.max(0, value)));
    });
    const installEvents = nativeUpdater.addListener('installStatus', ({ status, message }) => {
      if (!alive.current) return;
      if (status === 'permission-denied' || status === 'error') {
        setPhase('ready');
        setError(message ?? 'Kurulum izni verilmedi. Yeniden deneyebilirsiniz.');
      } else {
        setPhase(status);
        setError(null);
      }
    });
    return () => {
      disposed = true;
      alive.current = false;
      appState.remove();
      downloadEvents.remove();
      installEvents.remove();
    };
  }, []);

  const update = useCallback(async () => {
    if (!appUpdater || !release || busy.current) return;
    busy.current = true;
    setError(null);
    logMutation('install_app_update', 'start', { version: release.version });
    try {
      if (!downloaded.current) {
        setPhase('downloading');
        setProgress(0);
        await appUpdater.download(release);
        downloaded.current = true;
      }
      if (!alive.current) return;
      setPhase('ready');
      const status = await appUpdater.install();
      if (alive.current) setPhase(status);
      logMutation('install_app_update', 'success', { version: release.version, status });
    } catch (failure) {
      logMutation('install_app_update', 'error', failure);
      downloaded.current = false;
      if (alive.current) {
        setPhase('available');
        setError(appUpdateErrorMessage(failure));
      }
    } finally {
      busy.current = false;
    }
  }, [release]);

  return {
    release, visible, phase, progress, error, update,
    show: () => setVisible(true),
    dismiss: () => { if (!busy.current) setVisible(false); },
  };
}
