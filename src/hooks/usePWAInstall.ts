import { useEffect, useState } from 'react';
import {
  detectClientRuntime,
  isInstalledAppRuntime,
  type ClientRuntimeMode,
} from '../lib/appRuntime.ts';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [runtimeMode, setRuntimeMode] = useState<ClientRuntimeMode>(() => detectClientRuntime());
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const refreshRuntime = () => setRuntimeMode(detectClientRuntime());
    refreshRuntime();

    const ua = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(ua));

    const standaloneMedia = window.matchMedia?.('(display-mode: standalone)');
    const handleMediaChange = () => refreshRuntime();
    standaloneMedia?.addEventListener?.('change', handleMediaChange);

    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setRuntimeMode((prev) => (prev === 'web-browser' ? 'installed-pwa' : prev));
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleAppInstalled);
    return () => {
      standaloneMedia?.removeEventListener?.('change', handleMediaChange);
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setRuntimeMode((prev) => (prev === 'web-browser' ? 'installed-pwa' : prev));
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled: isInstalledAppRuntime(runtimeMode),
    runtimeMode,
    isIOS,
    install,
  };
}

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  return isOnline;
}
