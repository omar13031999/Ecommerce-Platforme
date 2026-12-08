'use client';
import { ErrorScreen } from '@/components/app/error-screen';
import './globals.css';

/** Last resort when even the root layout fails (no translations available here). */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="ar" dir="rtl">
      <body>
        <ErrorScreen error={error} reset={reset} texts={{
          title: 'مشكل مؤقت في الاتصال · Problème de connexion',
          body: 'لم تُسجَّل خروجك. أعد المحاولة بعد لحظات. · Vous êtes toujours connecté(e), réessayez dans un instant.',
          retry: 'إعادة المحاولة · Réessayer',
        }} />
      </body>
    </html>
  );
}
