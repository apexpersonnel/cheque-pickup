// Supabase connection for the worker portal. Workers sign in with their email and a 6-digit code.
// The session is kept on the phone (localStorage) so workers stay signed in; the database ends it
// 30 days after the code was entered (see _worker_auth in 0004_workers.sql).
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_KEY } from '../config.js';

export const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'jib.worker.auth' },
});

export class ApiError extends Error {
  constructor(msg, code) { super(msg); this.code = code; }
}

// Plain-language messages for what Supabase Auth can answer.
export function authMessage(e) {
  const m = String(e?.message || e || '');
  const status = e?.status;
  if (/fetch|network|Failed to fetch|Load failed/i.test(m)) return 'No internet connection. Check your connection and try again.';
  if (status === 429 || /rate limit|too many|security purposes|after \d+ seconds/i.test(m)) return 'Please wait a minute before asking for another code.';
  if (/expired|invalid|otp|token/i.test(m)) return 'That code is wrong or has expired. Check the latest email, or send a new code.';
  if (/signups? not allowed|not allowed for otp/i.test(m)) return 'Sign-up is closed right now. Please contact the office.';
  if (/email.*invalid|valid email/i.test(m)) return 'Please check the email address.';
  return 'Something went wrong. Please try again.';
}

export async function sendCode(email) {
  const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: true } });
  if (error) throw new ApiError(authMessage(error), 'auth');
}

export async function verifyCode(email, token) {
  const { data, error } = await sb.auth.verifyOtp({ email, token, type: 'email' });
  if (error) throw new ApiError(authMessage(error), 'auth');
  return data.session;
}

export async function call(fn, args = {}) {
  let res;
  try { res = await sb.rpc(fn, args); } catch (e) { throw new ApiError('No internet connection. Check your connection and try again.', 'offline'); }
  const { data, error } = res;
  if (error) {
    const m = error.message || '';
    if (m === 'session_expired' || error.code === '28000' || /JWT|not authenticated/i.test(m)) throw new ApiError('session_expired', 'expired');
    if (/fetch/i.test(m)) throw new ApiError('No internet connection. Check your connection and try again.', 'offline');
    throw new ApiError(m || 'Something went wrong.', error.code);
  }
  return data;
}
