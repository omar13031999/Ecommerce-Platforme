import { describe, expect, it } from 'vitest';
import { isTransientAuthError, isTransientDbError } from '@/lib/auth/transient';
import { isStaleBuildError } from '@/components/app/error-screen';

describe('signed out vs connection problem', () => {
  it('a missing or invalid session is a real sign-out', () => {
    expect(isTransientAuthError(null)).toBe(false);
    expect(isTransientAuthError({ name: 'AuthSessionMissingError', status: 400, message: 'Auth session missing!' })).toBe(false);
    expect(isTransientAuthError({ name: 'AuthApiError', status: 400, message: 'Invalid Refresh Token: Refresh Token Not Found' })).toBe(false);
    expect(isTransientAuthError({ name: 'AuthApiError', status: 403, message: 'User from sub claim in JWT does not exist' })).toBe(false);
  });
  it('auth slow or down is a connection problem', () => {
    expect(isTransientAuthError({ name: 'AuthRetryableFetchError', status: 0, message: 'fetch failed' })).toBe(true);
    expect(isTransientAuthError({ name: 'AuthApiError', status: 504, message: 'Gateway Timeout' })).toBe(true);
    expect(isTransientAuthError({ name: 'AuthUnknownError', message: 'The operation was aborted due to timeout' })).toBe(true);
  });
  it('database timeouts are connection problems, missing rows are not', () => {
    expect(isTransientDbError({ code: 'PGRST002', message: 'Could not query the database for the schema cache. Retrying.' })).toBe(true);
    expect(isTransientDbError({ code: 'PGRST003', message: 'Timed out acquiring connection from connection pool.' })).toBe(true);
    expect(isTransientDbError({ code: '57014', message: 'canceling statement due to statement timeout' })).toBe(true);
    expect(isTransientDbError({ message: 'upstream request timeout' })).toBe(true);
    expect(isTransientDbError({ code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' })).toBe(false);
    expect(isTransientDbError(null)).toBe(false);
  });
  it('stale code after a deploy is recognised (page reloads itself once)', () => {
    expect(isStaleBuildError({ name: 'ChunkLoadError', message: 'Loading chunk 123 failed.' })).toBe(true);
    expect(isStaleBuildError({ name: 'Error', message: 'Failed to find Server Action "abc"' })).toBe(true);
    expect(isStaleBuildError({ name: 'TypeError', message: "Cannot read properties of undefined (reading 'x')" })).toBe(false);
  });
});
