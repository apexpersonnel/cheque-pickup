// JobsInBrantford /admin sign-in.
// Checks device tokens, PINs, setup/recovery codes in the database (with the service key),
// then opens a normal Supabase session for the admin by issuing a one-time magic-link token hash.
// No email is ever sent. verify_jwt is off because callers are not signed in yet.
import { createClient } from "npm:@supabase/supabase-js@2";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(URL_, KEY, { auth: { persistSession: false, autoRefreshToken: false } });

const ORIGINS = [
  "https://jobsinbrantford.netlify.app",
  /^https:\/\/[a-z0-9-]+--jobsinbrantford\.netlify\.app$/,
  /^http:\/\/localhost:\d+$/,
  /^http:\/\/127\.0\.0\.1:\d+$/,
];
function cors(origin: string | null): Record<string, string> {
  const ok = origin && ORIGINS.some((o) => (typeof o === "string" ? o === origin : o.test(origin)));
  return {
    "Access-Control-Allow-Origin": ok ? origin! : ORIGINS[0] as string,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

async function rpc(fn: string, args: Record<string, unknown>) {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as Record<string, unknown>;
}

// Make sure the admin has an auth user, then return a one-time token hash the browser exchanges for a session.
async function sessionFor(adminId: string, authUserId: string | null) {
  let uid = authUserId;
  const email = `admin-${adminId}@admins.jobsinbrantford.app`;
  if (!uid) {
    const { data, error } = await db.auth.admin.createUser({
      email,
      email_confirm: true,
      password: crypto.randomUUID() + crypto.randomUUID(),
      app_metadata: { jib_admin: adminId },
    });
    if (error) throw new Error("Could not create the sign-in account: " + error.message);
    uid = data.user.id;
    await rpc("auth_link_user", { p_admin: adminId, p_user: uid });
  }
  const { data: u } = await db.auth.admin.getUserById(uid);
  const { data, error } = await db.auth.admin.generateLink({ type: "magiclink", email: u?.user?.email ?? email });
  if (error) throw new Error("Could not open a session: " + error.message);
  return data.properties.hashed_token;
}

Deno.serve(async (req) => {
  const h = { ...cors(req.headers.get("origin")), "Content-Type": "application/json" };
  if (req.method === "OPTIONS") return new Response("ok", { headers: h });
  if (req.method !== "POST") return new Response(JSON.stringify({ error: "POST only" }), { status: 405, headers: h });
  const out = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: h });
  try {
    const b = await req.json().catch(() => ({}));
    const s = (v: unknown, max = 200) => (typeof v === "string" ? v.slice(0, max) : null);
    switch (b.action) {
      case "state":
        return out(await rpc("auth_device_state", { p_token: s(b.device) }));

      case "setup": {
        const r = await rpc("auth_setup", { p_install: s(b.code), p_name: s(b.name, 40), p_pin: s(b.pin, 8), p_label: s(b.label, 60) });
        if (r.error) return out(r);
        const token_hash = await sessionFor(r.admin_id as string, null);
        return out({ device_token: r.device_token, recovery_code: r.recovery_code, token_hash });
      }

      case "enroll":
        return out(await rpc("auth_enroll", { p_code: s(b.code), p_label: s(b.label, 60) }));

      case "login": {
        const r = await rpc("auth_login", { p_token: s(b.device), p_pin: s(b.pin, 8) });
        if (r.error) return out(r);
        const token_hash = await sessionFor(r.admin_id as string, r.auth_user_id as string | null);
        return out({ token_hash });
      }

      case "recover": {
        const r = await rpc("auth_recover", { p_code: s(b.code), p_pin: b.pin ? s(b.pin, 8) : null, p_token: s(b.device), p_label: s(b.label, 60) });
        if (r.error || !b.pin) return out(r);
        const { data: sup } = await db.from("admins").select("id,auth_user_id").eq("role", "super").is("removed_at", null).single();
        const token_hash = await sessionFor(sup!.id, sup!.auth_user_id);
        return out({ ...r, token_hash });
      }

      default:
        return out({ error: "Unknown action" }, 400);
    }
  } catch (e) {
    console.error(e);
    return out({ error: "Something went wrong on the server. Try again in a moment." }, 500);
  }
});
