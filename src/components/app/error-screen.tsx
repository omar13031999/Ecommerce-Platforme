'use client';
import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { RefreshCw, WifiOff } from 'lucide-react';

export type ErrorTexts = { title: string; body: string; retry: string };

/** A new deploy replaced the page's code files: reloading once fetches the new ones. */
export function isStaleBuildError(error: { name?: string; message?: string }): boolean {
  return error.name === 'ChunkLoadError' || /Loading (CSS )?chunk|Failed to find Server Action|dynamically imported module/i.test(error.message ?? '');
}

const RELOAD_KEY = 'gc-error-reload-at';

/**
 * Shown instead of the white "Application error" screen: the session is kept, the user just retries.
 * After a deploy (stale code files) the page reloads itself once.
 */
export function ErrorScreen({ error, reset, texts }: { error: Error & { digest?: string }; reset: () => void; texts: ErrorTexts }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [reloading, setReloading] = useState(false);

  useEffect(() => {
    console.error(error);
    if (!isStaleBuildError(error)) return;
    const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0);
    if (Date.now() - last > 60_000) {
      sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
      setReloading(true);
      window.location.reload();
    }
  }, [error]);

  const retry = () => start(() => { router.refresh(); reset(); });

  return (
    <div className="flex min-h-[60vh] items-center justify-center p-6">
      <div className="grid max-w-sm justify-items-center gap-3 rounded-xl border bg-card p-6 text-center shadow-sm">
        <span className="flex size-12 items-center justify-center rounded-full bg-amber-100 text-amber-700"><WifiOff className="size-6" /></span>
        <h2 className="text-lg font-semibold">{texts.title}</h2>
        <p className="text-sm text-muted-foreground">{texts.body}</p>
        <div className="flex gap-2">
          <button type="button" onClick={retry} disabled={pending || reloading}
            className="inline-flex h-10 items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-60">
            <RefreshCw className={pending || reloading ? 'size-4 animate-spin' : 'size-4'} />{texts.retry}
          </button>
        </div>
        {error.digest ? <span className="text-[10px] text-muted-foreground" dir="ltr">ref {error.digest}</span> : null}
      </div>
    </div>
  );
}
