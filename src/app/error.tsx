'use client';
import { useTranslations } from 'next-intl';
import { ErrorScreen } from '@/components/app/error-screen';

/** Any page (and the app layout) that fails to load: "connection problem, retry" instead of a blank screen or the login page. */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const t = useTranslations('errorPage');
  return <ErrorScreen error={error} reset={reset} texts={{ title: t('title'), body: t('body'), retry: t('retry') }} />;
}
