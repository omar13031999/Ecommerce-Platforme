'use client';
import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';

type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };
type Platform = 'ios' | 'ios-other' | 'android' | 'in-app' | 'other';

function detectPlatform(): Platform {
  const ua = navigator.userAgent;
  // Facebook / Instagram / Messenger / TikTok in-app browsers cannot install anything.
  if (/FBAN|FBAV|Instagram|Messenger|musical_ly|TikTok|Line\//i.test(ua)) return 'in-app';
  const ios = /iPhone|iPad|iPod/i.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1);
  if (ios) return /CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua) ? 'ios-other' : 'ios';
  if (/Android/i.test(ua)) return 'android';
  return 'other';
}

function isInstalled() {
  return window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/**
 * Registers the service worker and shows "Install the app".
 * - Where the browser offers it (Android Chrome, desktop): the native install prompt.
 * - On phones where it does not (iPhone Safari, other browsers, in-app browsers): the steps to follow.
 * Hidden once the app runs installed.
 */
export function InstallAppButton() {
  const t = useTranslations('app');
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null);
  const [platform, setPlatform] = useState<Platform | null>(null);
  const [installed, setInstalled] = useState(true);
  const [help, setHelp] = useState(false);
  useEffect(() => {
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
    setPlatform(detectPlatform());
    setInstalled(isInstalled());
    const onPrompt = (e: Event) => { e.preventDefault(); setPrompt(e as InstallPrompt); };
    const onInstalled = () => { setPrompt(null); setInstalled(true); };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => { window.removeEventListener('beforeinstallprompt', onPrompt); window.removeEventListener('appinstalled', onInstalled); };
  }, []);
  if (installed || !platform) return null;
  // On a computer, only when the browser can install it; on a phone, always (with the steps as fallback).
  if (!prompt && platform === 'other') return null;
  const steps = {
    ios: t('installIos'), 'ios-other': t('installIosOther'), android: t('installAndroid'), 'in-app': t('installInApp'), other: t('installAndroid'),
  }[platform];
  return (
    <>
      <Button
        variant="outline" size="sm" className="gap-1.5" aria-label={t('install')}
        onClick={async () => {
          if (prompt) { await prompt.prompt(); await prompt.userChoice; setPrompt(null); } else setHelp(true);
        }}
      >
        <Download /><span className="hidden sm:inline">{t('install')}</span>
      </Button>
      <Dialog open={help} onOpenChange={setHelp}>
        <DialogContent>
          <DialogHeader><DialogTitle>{t('install')}</DialogTitle></DialogHeader>
          <p className="whitespace-pre-line text-sm leading-7">{steps}</p>
        </DialogContent>
      </Dialog>
    </>
  );
}
