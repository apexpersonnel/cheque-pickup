// Supabase connection for /admin. The publishable key is public by design; RLS and the
// security-definer functions decide what a signed-in admin may read or change.
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_KEY } from '../config.js';

// persistSession:false keeps the session in memory only, so a reload always asks for a PIN again.
export const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: false, autoRefreshToken: true, detectSessionInUrl: false },
});

const DEV_KEY = 'jib.device.v1';
export const device = {
  get token() { try { return localStorage.getItem(DEV_KEY) || ''; } catch (e) { return ''; } },
  set token(t) { try { t ? localStorage.setItem(DEV_KEY, t) : localStorage.removeItem(DEV_KEY); } catch (e) {} },
};

export function deviceName() {
  const u = navigator.userAgent;
  return /iPhone/.test(u) ? 'iPhone' : /iPad/.test(u) ? 'iPad' : /Android/.test(u) ? 'Android phone'
    : /Mac/.test(u) ? 'Mac' : /Windows/.test(u) ? 'Windows PC' : 'This computer';
}

// Calls the admin-auth Edge Function (PIN, device and recovery checks happen on the server).
export async function authCall(action, body = {}) {
  let res;
  try {
    res = await fetch(`${SUPABASE_URL}/functions/v1/admin-auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY },
      body: JSON.stringify({ action, device: device.token, ...body }),
    });
  } catch (e) {
    return { error: 'offline', message: 'No connection to the server. Check the internet and try again.' };
  }
  try { return await res.json(); } catch (e) { return { error: 'server', message: 'The server did not answer properly. Try again.' }; }
}

// Exchange the one-time token hash for a real session.
export async function openSession(token_hash) {
  const { data, error } = await sb.auth.verifyOtp({ token_hash, type: 'magiclink' });
  if (error) throw error;
  return data.session;
}

// Call a database function; throws an Error with a readable message.
export async function call(fn, args = {}) {
  const { data, error } = await sb.rpc(fn, args);
  if (error) throw new Error(error.message || 'Something went wrong.');
  return data;
}

export async function rows(q) {
  const { data, error } = await q;
  if (error) throw new Error(error.message || 'Could not load data.');
  return data;
}
