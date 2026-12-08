/**
 * Tells a real "signed out" apart from a temporary connection problem (auth or database slow/down).
 * On a connection problem the user must NOT be sent to the login page: their session is still valid,
 * they only need to retry.
 */
type ErrLike = { name?: string; status?: number; code?: string; message?: string } | null | undefined;

const NETWORK_MESSAGE = /fetch failed|network|timeout|timed out|ECONN|ETIMEDOUT|EAI_AGAIN|socket|upstream|schema cache|aborted/i;

/** Supabase Auth error that is a connection/server failure, not an invalid or missing session. */
export function isTransientAuthError(e: ErrLike): boolean {
  if (!e) return false;
  if (e.name === 'AuthRetryableFetchError') return true;
  if (typeof e.status === 'number' && (e.status === 0 || e.status >= 500)) return true;
  return NETWORK_MESSAGE.test(e.message ?? '');
}

/** PostgREST/database error caused by the connection or load (timeouts, pool, schema cache), not by the data. */
export function isTransientDbError(e: ErrLike): boolean {
  if (!e) return false;
  const code = e.code ?? '';
  if (/^PGRST00\d$/.test(code)) return true; // PGRST000-003: database unreachable, pool timeout, schema cache
  if (code === '57014' || code === '57P01' || code === '57P03' || code === '53300') return true; // timeout, shutdown, too many connections
  return NETWORK_MESSAGE.test(e.message ?? '');
}

/** Thrown (instead of signing the user out) when the session can't be checked right now. */
export class ConnectionProblemError extends Error {
  constructor(detail?: string) {
    super(`connection_problem${detail ? `: ${detail}` : ''}`);
    this.name = 'ConnectionProblemError';
  }
}
