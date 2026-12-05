// JobsInBrantford /admin — staff counter (Phase 1).
// Ported from the approved prototype (v11); data now lives in Supabase.
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/inter/800.css';
import '@fontsource/jetbrains-mono/500.css';
import '@fontsource/jetbrains-mono/700.css';
import './app.css';
import { sb, device, deviceName, authCall, openSession, call, rows } from './api.js';

const FREE_TRIES = 10;
const NORMAL_IDLE = 5 * 60 * 1000;

/* ---------- small helpers ---------- */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = s => document.querySelector(s);
const initials = n => n.trim().split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();
const PALS = [['#E6F5EF', '#0B6B4E'], ['#EAF1FE', '#1F56C9'], ['#FFF1E6', '#B45309'], ['#F1EDFF', '#5B3CD6'], ['#FDECF3', '#B4236B'], ['#EEF1F4', '#46566A']];
function pal(id) { let h = 0; for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0; return PALS[h % PALS.length]; }
function when(t) {
  if (!t) return 'Never';
  const d = new Date(t), n = new Date();
  const tm = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === n.toDateString()) return 'Today, ' + tm;
  const y = new Date(n); y.setDate(n.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return 'Yesterday, ' + tm;
  return d.toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: d.getFullYear() === n.getFullYear() ? undefined : 'numeric' }) + ', ' + tm;
}
function weakPin(p) {
  if (/^(\d)\1{3}$/.test(p)) return 'All four digits are the same.';
  const d = [...p].map(Number);
  const up = d.every((x, i) => !i || x === d[i - 1] + 1), dn = d.every((x, i) => !i || x === d[i - 1] - 1);
  if (up || dn) return 'Straight runs like 1234 are too easy to guess.';
  return '';
}
const LOGO = `<div class="logo"><i style="color:#fff">JiB</i><div>JobsInBrantford<small>Admin · Brantford office</small></div></div>`;

/* ---------- state ---------- */
let me = null;              // {id,name,role}
let D = { ok: false, id: null, label: '', fails: 0, lockUntil: 0, setupNeeded: false, loaded: false };
let STAFF = [], DEVICES = [], RECOVERY_MADE = null;
let route = 'dashboard', lockReason = '', view = 'pin', entry = '', idleMs = NORMAL_IDLE, lastAct = Date.now(), warnShown = false;
let shownCode = null, codeKind = 'setup';

/* ---------- icons ---------- */
const I = {
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  scan: '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M4 12h16"/>',
  up: '<path d="M12 16V4M7 9l5-5 5 5M4 20h16"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  doc: '<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5"/>',
  id: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 10h4M7 14h7"/>',
  rec: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  ret: '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
  note: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  shield: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M17 6l3 3"/>',
  bld: '<path d="M4 21V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v16M15 9h4a1 1 0 0 1 1 1v11M2 21h20M8 8h3M8 12h3M8 16h3"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  back: '<path d="M20 12H8M13 6l-6 6 6 6"/>',
  phone: '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>',
};
const ic = (n, s = 18) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${I[n]}</svg>`;

/* ---------- pages ---------- */
// The number is the build sub-step that brings the page; P2 = worker portal; later = not planned yet.
const NAV = [
  { g: null, items: [['dashboard', 'Dashboard', 'grid'], ['counter', 'Counter', 'scan', 3], ['payroll', 'Payroll uploads', 'up', 2]] },
  { g: 'People', items: [['workers', 'Workers', 'user', 'P2'], ['notready', 'Not ready yet', 'clock', 'P2'], ['docs', 'Document review', 'doc', 'P2'], ['jig', 'JIG ID queue', 'id', 'P2']] },
  { g: 'Cheques', items: [['receipts', 'Receipts', 'rec', 4], ['reports', 'Reports', 'chart', 6], ['returns', 'Returns & recalls', 'ret', 5], ['notes', 'Week notes', 'note', 'later'], ['missing', 'Missing hours', 'clock', 'later']] },
  { g: 'Admin', items: [['audit', 'Audit log', 'shield', 6], ['staff', 'Staff & PINs', 'key', 'super'], ['clients', 'Clients', 'bld', 6]] },
];
const STEPS = [
  [1, 'Sign-in and Staff & PINs', 'PINs checked on the server, approved devices, lockout, 5-minute idle lock, recovery code.'],
  [2, 'Payroll Excel upload', 'Preview with blocks and warnings, save, re-upload diff, delete a whole week.'],
  [3, 'Search and worker cards', 'All weeks by default, week filter, every agreed filter, grouped by worker.'],
  [4, 'Shared cart, hand-over and receipts', 'Cart shared between admins, ID photos, R-/V- receipts and PDFs.'],
  [5, 'Void, undo, holds, returns, recalls', 'VOID photo, Add anyway confirmation, 5- and 6-month stale rules.'],
  [6, 'Audit log, client hours, Clients', 'Reports, Clients settings, then the go-live checklist.'],
];
const DONE = 1;

function render() {
  hideToast();
  if (shownCode) return renderCodeShow(codeKind);
  if (!D.loaded) return renderLoading();
  if (D.setupNeeded) return renderSetup();
  if (!D.ok && !me) return view === 'recover' ? renderRecover() : renderEnroll();
  if (!me) return renderLock();
  renderApp();
}

function renderLoading(msg) {
  $('#root').innerHTML = `<div class="lock"><div class="lockbox">${LOGO}<h1>${msg ? 'Cannot reach the server' : 'Opening…'}</h1>${msg ? `<p class="sub">${esc(msg)}</p><button class="b pri" id="rt" style="width:100%;height:46px;margin-top:16px">Try again</button>` : ''}</div></div>`;
  if (msg) $('#rt').onclick = boot;
}

async function refreshDevice() {
  const r = await authCall('state');
  if (r.error) return r;
  D = { loaded: true, ok: r.device_ok, id: r.device_id, label: r.label || '', fails: r.fails || 0, lockUntil: r.lock_until ? Date.parse(r.lock_until) : 0, setupNeeded: r.setup_needed };
  if (!r.device_ok && device.token) device.token = '';
  return r;
}
async function boot() {
  renderLoading();
  const r = await refreshDevice();
  if (r.error) return renderLoading(r.message || 'Try again in a moment.');
  render();
}

/* ---------- sign-in plumbing ---------- */
async function signedIn(token_hash) {
  const session = await openSession(token_hash);
  const id = session.user.app_metadata?.jib_admin;
  const [a] = await rows(sb.from('admins').select('id,name,role').eq('id', id));
  if (!a) throw new Error('Signed in, but the admin record was not found.');
  me = a; lockReason = ''; view = 'pin'; touch();
  try { await loadStaff(); } catch (e) {}
}
async function loadStaff() {
  STAFF = await rows(sb.from('admins').select('id,name,role,added_at,last_sign_in,removed_at').order('added_at'));
  if (me && me.role === 'super') {
    DEVICES = await rows(sb.from('devices').select('id,label,approved_by,approved_how,approved_at,last_seen_at,last_admin,fails,lock_until,removed_at').order('approved_at'));
    RECOVERY_MADE = await call('recovery_made_at');
  }
  const mine = STAFF.find(s => s.id === me?.id);
  if (mine) me = { id: mine.id, name: mine.name, role: mine.role };
}

/* ---------- first-run setup (needs the install code) ---------- */
function renderSetup() {
  $('#root').innerHTML = `<div class="lock"><form class="lockbox" id="sf" autocomplete="off">${LOGO}
   <h1>Set up the staff counter</h1><p class="sub" style="margin-bottom:18px">This first account is the Superadmin. Only the Superadmin can add admins, rename them, set their PINs and approve devices.</p>
   <div class="field"><label for="ic">Install code (from your build thread)</label><input class="inp mono" id="ic" placeholder="XXXX-XXXX" style="text-transform:uppercase;letter-spacing:.06em" autocapitalize="characters"></div>
   <div class="field"><label for="sn">Your name (shown on receipts and the audit log)</label><input class="inp" id="sn" value="Zaid" maxlength="40"></div>
   <div class="field"><label for="dl">Name this device</label><input class="inp" id="dl" value="${esc(deviceName())}" maxlength="60"></div>
   <div class="field"><label for="sp1">Choose a 4-digit PIN</label><input class="inp pin" id="sp1" type="password" inputmode="numeric" maxlength="4"></div>
   <div class="field"><label for="sp2">Type it again</label><input class="inp pin" id="sp2" type="password" inputmode="numeric" maxlength="4"></div>
   <div class="msg" id="sm"></div>
   <button class="b pri" id="sb" style="width:100%;height:46px">Create Superadmin</button>
  </form></div>`;
  const live = () => pinCheckLocal('#sp1', '#sp2', '#sm');
  $('#sp1').oninput = live; $('#sp2').oninput = live;
  $('#sf').onsubmit = async e => {
    e.preventDefault();
    const n = $('#sn').value.trim(), p = $('#sp1').value, p2 = $('#sp2').value;
    if (!$('#ic').value.trim()) return setMsg('#sm', 'Enter the install code.');
    if (!n) return setMsg('#sm', 'Enter your name.');
    const err = pinErr(p, p2); if (err) return setMsg('#sm', err);
    busyBtn('#sb', true);
    const r = await authCall('setup', { code: $('#ic').value, name: n, pin: p, label: $('#dl').value });
    if (r.error) { busyBtn('#sb', false); return setMsg('#sm', r.message || r.error); }
    device.token = r.device_token;
    try { await signedIn(r.token_hash); } catch (x) { busyBtn('#sb', false); return setMsg('#sm', x.message); }
    await refreshDevice();
    shownCode = r.recovery_code; render();
  };
}

function renderCodeShow(kind) {
  const isDev = kind === 'device';
  $('#root').innerHTML = `<div class="lock"><div class="lockbox">${LOGO}
   <h1>${isDev ? 'Device setup code' : 'Write down your recovery code'}</h1>
   <p class="sub">${isDev ? 'Type this code on the new phone or PC when it asks for a setup code. It works once and stops working after 24 hours.' : 'If you ever forget the Superadmin PIN, this code lets you set a new one from any device. It is shown only this once and works only once. Keep it somewhere safe, away from the counter.'}</p>
   <div class="code" id="cd">${esc(shownCode)}</div>
   <div style="display:flex;justify-content:center;margin:-4px 0 12px"><button class="b sec sm" id="cp">Copy code</button></div>
   ${isDev ? '' : '<label class="chk"><input type="checkbox" id="ok"> I have written it down somewhere safe.</label>'}
   <button class="b pri" id="go" style="width:100%;height:46px" ${isDev ? '' : 'disabled'}>${kind === 'setup' ? 'Open the staff counter' : 'Done'}</button>
  </div></div>`;
  codeKind = kind;
  $('#cp').onclick = async () => { try { await navigator.clipboard.writeText(shownCode); $('#cp').textContent = 'Copied'; } catch (e) { $('#cp').textContent = 'Copy not allowed here, write it down'; } };
  if (!isDev) $('#ok').onchange = e => $('#go').disabled = !e.target.checked;
  $('#go').onclick = () => { shownCode = null; touch(); if (kind !== 'setup') route = 'staff'; render(); };
}

/* ---------- device not approved yet ---------- */
function renderEnroll() {
  $('#root').innerHTML = `<div class="lock"><form class="lockbox" id="ef" autocomplete="off">${LOGO}
   <h1>Set up this device</h1>
   <p class="sub" style="margin-bottom:18px">PINs only work on phones and PCs the Superadmin has approved. Ask the Superadmin for a setup code (Staff &amp; PINs › Approve a device) and type it here once.</p>
   <div class="field"><label for="ec">Setup code</label><input class="inp mono" id="ec" placeholder="XXXX-XXXX" style="text-transform:uppercase;letter-spacing:.06em" autocapitalize="characters"></div>
   <div class="field"><label for="el">Name this device (for example "Counter PC" or "Priya's phone")</label><input class="inp" id="el" value="${esc(deviceName())}" maxlength="60"></div>
   <div class="msg" id="em"></div>
   <button class="b pri" id="eb" style="width:100%;height:46px">Approve this device</button>
   <div class="foot"><button type="button" id="fg">Superadmin: use the recovery code</button></div>
  </form></div>`;
  $('#fg').onclick = () => { view = 'recover'; render(); };
  $('#ef').onsubmit = async e => {
    e.preventDefault();
    if (!$('#ec').value.trim()) return setMsg('#em', 'Enter the setup code.');
    busyBtn('#eb', true);
    const r = await authCall('enroll', { code: $('#ec').value, label: $('#el').value });
    if (r.error) { busyBtn('#eb', false); return setMsg('#em', r.message || r.error); }
    device.token = r.device_token;
    await refreshDevice(); view = 'pin'; render(); flash('Device approved. Sign in with your PIN.');
  };
}

/* ---------- lock / PIN screen ---------- */
let lockTimer = null;
const locked = () => D.lockUntil > Date.now();
function renderLock() {
  clearInterval(lockTimer);
  if (view === 'recover') return renderRecover();
  const L = locked();
  $('#root').innerHTML = `<div class="lock"><div class="lockbox">${LOGO}
   ${lockReason ? `<div class="alert a" style="margin-bottom:16px">${ic('lock', 16)}<div><b>${lockReason === 'idle' ? 'Locked after 5 minutes with no activity' : 'Signed out'}</b>Your page is kept. Any admin can unlock with their PIN.</div></div>` : ''}
   <h1>Enter your PIN</h1><p class="sub">Your PIN tells us who is at the counter.</p>
   ${L ? `<div class="wait">Too many wrong PINs on this device<b id="cd">--:--</b><span style="font-size:12.5px">The Superadmin can clear the wait from Staff &amp; PINs on another device.</span></div>`
      : `<div class="dots" id="dots">${'<i></i>'.repeat(4)}</div><div class="status" id="st">${statusText()}</div>`}
   <div class="pad" id="pad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button data-k="${n}" ${L ? 'disabled' : ''}>${n}</button>`).join('')}<button class="k" data-k="clr" ${L ? 'disabled' : ''}>Clear</button><button data-k="0" ${L ? 'disabled' : ''}>0</button><button class="k" data-k="del" ${L ? 'disabled' : ''} aria-label="Delete">${ic('back', 22).replace('<svg', '<svg style="margin:auto"')}</button></div>
   <div class="foot"><button id="fg">Forgot the Superadmin PIN?</button></div>
  </div></div>`;
  entry = '';
  $('#pad').onclick = e => { const b = e.target.closest('button'); if (b && !b.disabled) key(b.dataset.k); };
  $('#fg').onclick = () => { view = 'recover'; render(); };
  if (L) {
    const tick = () => {
      const ms = D.lockUntil - Date.now();
      if (ms <= 0) { clearInterval(lockTimer); render(); return; }
      const m = Math.floor(ms / 60000), s = Math.floor(ms / 1000) % 60;
      const el = $('#cd'); if (el) el.textContent = m + ':' + String(s).padStart(2, '0');
    };
    tick(); lockTimer = setInterval(tick, 1000);
  }
}
function statusText() {
  const left = FREE_TRIES - D.fails;
  if (D.fails === 0) return '';
  if (left > 0) return `${D.fails} wrong ${D.fails === 1 ? 'try' : 'tries'} on this device. ${left} more before a 15-minute wait starts.`;
  return 'No free tries left. Each wrong PIN now means a 15-minute wait.';
}
function paint() { const d = $('#dots'); if (!d) return; [...d.children].forEach((x, i) => x.classList.toggle('f', i < entry.length)); }
let busy = false;
async function key(k) {
  if (busy || locked() || view !== 'pin' || me || !D.ok) return;
  if (k === 'del') entry = entry.slice(0, -1); else if (k === 'clr') entry = ''; else if (entry.length < 4) entry += k;
  paint();
  if (entry.length !== 4) return;
  busy = true;
  const r = await authCall('login', { pin: entry });
  if (!r.error && r.token_hash) {
    try { await signedIn(r.token_hash); D.fails = 0; D.lockUntil = 0; busy = false; render(); return; }
    catch (e) { busy = false; entry = ''; paint(); const st = $('#st'); if (st) { st.textContent = e.message; st.classList.add('bad'); } return; }
  }
  if (r.error === 'device') { busy = false; await refreshDevice(); render(); return; }
  if (r.error === 'wrong' || r.error === 'locked') { D.fails = r.fails || D.fails; D.lockUntil = r.lock_until ? Date.parse(r.lock_until) : 0; }
  const d = $('#dots'); d.classList.add('bad', 'shake');
  setTimeout(() => {
    busy = false; entry = '';
    if (locked()) { render(); return; }
    d.classList.remove('bad', 'shake'); paint();
    const st = $('#st');
    st.textContent = r.error === 'wrong' ? 'Wrong PIN. ' + statusText() : (r.message || r.error || 'Something went wrong.');
    st.classList.add('bad');
  }, 420);
}
document.addEventListener('keydown', e => {
  if (me || !D.ok || view !== 'pin' || $('#scrim').hidden === false || shownCode) return;
  if (/^\d$/.test(e.key)) key(e.key); else if (e.key === 'Backspace') key('del'); else if (e.key === 'Escape') key('clr');
});

/* ---------- recovery ---------- */
let recStage = 0, recCode = '', recName = '';
function renderRecover() {
  $('#root').innerHTML = `<div class="lock"><form class="lockbox" id="rf" autocomplete="off">${LOGO}
   <h1>${recStage ? 'Choose a new Superadmin PIN' : 'Use your recovery code'}</h1>
   <p class="sub" style="margin-bottom:18px">${recStage ? `Code accepted for ${esc(recName)}. You will get a new recovery code next, because each one works only once.${D.ok ? '' : ' This device will also be approved.'}` : 'Type the 16-character code you wrote down when the counter was set up. Dashes and spaces are optional.'}</p>
   ${recStage ? `<div class="field"><label for="r1">New 4-digit PIN</label><input class="inp pin" id="r1" type="password" inputmode="numeric" maxlength="4"></div>
   <div class="field"><label for="r2">Type it again</label><input class="inp pin" id="r2" type="password" inputmode="numeric" maxlength="4"></div>
   ${D.ok ? '' : `<div class="field"><label for="rl">Name this device</label><input class="inp" id="rl" value="${esc(deviceName())}" maxlength="60"></div>`}`
    : `<div class="field"><label for="rc">Recovery code</label><input class="inp mono" id="rc" placeholder="XXXX-XXXX-XXXX-XXXX" style="text-transform:uppercase;letter-spacing:.06em" autocapitalize="characters"></div>`}
   <div class="msg" id="rm"></div>
   <button class="b pri" id="rb" style="width:100%;height:46px">${recStage ? 'Save new PIN' : 'Check code'}</button>
   <div class="foot"><button type="button" id="bk">${D.ok ? 'Back to PIN' : 'Back'}</button></div>
  </form></div>`;
  $('#bk').onclick = () => { view = 'pin'; recStage = 0; recCode = ''; render(); };
  if (recStage) { const live = () => pinCheckLocal('#r1', '#r2', '#rm'); $('#r1').oninput = live; $('#r2').oninput = live; }
  $('#rf').onsubmit = async e => {
    e.preventDefault();
    busyBtn('#rb', true);
    if (!recStage) {
      const c = $('#rc').value;
      const r = await authCall('recover', { code: c });
      busyBtn('#rb', false);
      if (r.error) return setMsg('#rm', r.message || r.error);
      recCode = c; recName = r.name; recStage = 1; render(); return;
    }
    const p = $('#r1').value, p2 = $('#r2').value; const err = pinErr(p, p2);
    if (err) { busyBtn('#rb', false); return setMsg('#rm', err); }
    const r = await authCall('recover', { code: recCode, pin: p, label: $('#rl')?.value });
    if (r.error) { busyBtn('#rb', false); return setMsg('#rm', r.message || r.error); }
    if (r.device_token) device.token = r.device_token;
    try { await signedIn(r.token_hash); } catch (x) { busyBtn('#rb', false); return setMsg('#rm', x.message); }
    await refreshDevice();
    recStage = 0; recCode = ''; view = 'pin';
    shownCode = r.recovery_code; renderCodeShow('setup');
  };
}

/* ---------- PIN form helpers ---------- */
function pinErr(p, p2) {
  if (!/^\d{4}$/.test(p)) return 'The PIN must be exactly 4 digits.';
  const w = weakPin(p); if (w) return w + ' Pick another PIN.';
  if (p !== p2) return 'The two PINs do not match.';
  return '';
}
function setMsg(sel, t, ok) { const m = $(sel); if (!m) return; m.textContent = t; m.className = 'msg ' + (ok ? 'ok' : 'bad'); }
function busyBtn(sel, on) { const b = $(sel); if (!b) return; b.disabled = on; b.classList.toggle('busy', on); }
function pinCheckLocal(a, b, m) {
  const p = $(a).value, p2 = $(b).value; const el = $(m); el.className = 'msg'; el.textContent = '';
  if (p.length < 4) return; const w = weakPin(p); if (w) return setMsg(m, w);
  if (p2.length === 4) p === p2 ? setMsg(m, '✓ PINs match', true) : setMsg(m, 'The two PINs do not match.');
}
// Same as above, plus the server's "already used by another admin" check (Superadmin only).
let pcSeq = 0;
async function pinCheck(a, b, m, except) {
  const p = $(a).value, p2 = $(b).value; const el = $(m); el.className = 'msg'; el.textContent = '';
  if (p.length < 4) return; const w = weakPin(p); if (w) return setMsg(m, w);
  const seq = ++pcSeq;
  let prob = null; try { prob = await call('pin_problem', { p_pin: p, p_except: except || null }); } catch (e) {}
  if (seq !== pcSeq) return;
  if (prob) return setMsg(m, prob);
  if (p2.length === 4) p === p2 ? setMsg(m, '✓ PINs match and are not used by another admin', true) : setMsg(m, 'The two PINs do not match.');
}

/* ---------- app shell ---------- */
function renderApp() {
  const sup = me.role === 'super';
  if (route === 'staff' && !sup) route = 'dashboard';
  const navOn = route;
  const nav = NAV.map(g => (g.g ? `<div class="grp">${g.g}</div>` : '') + g.items.filter(([, , , x]) => x !== 'super' || sup).map(([r, l, i, x]) =>
    `<a class="nav ${navOn === r ? 'on' : ''}" href="#${r}" data-r="${r}">${ic(i)}<span>${l}</span>${x === 'P2' ? '<span class="n">Phase 2</span>' : typeof x === 'number' && x > DONE ? `<span class="n">Step ${x}</span>` : ''}</a>`).join('')).join('');
  $('#root').innerHTML = `<div class="app nocart" id="app">
   <aside class="side">${LOGO.replace('<i style="color:#fff">', '<i>')}${nav}
    <div class="me"><div class="a" style="background:${sup ? '#7A5AF8' : '#2B4058'}">${esc(initials(me.name))}</div><div>${esc(me.name)}<small>${sup ? 'Superadmin' : 'Admin'}</small></div><button id="lk" title="Lock the screen">Lock</button></div></aside>
   <div><div class="top"><button id="mn" aria-label="Menu">${ic('menu', 20)}</button><div><b>${esc(pageTitle())}</b><small>${esc(me.name)} · ${sup ? 'Superadmin' : 'Admin'}</small></div><button class="lockb" id="lk2">Lock</button></div>
   <main id="main"></main></div></div>`;
  $('#lk').onclick = $('#lk2').onclick = () => lockNow('');
  $('#mn').onclick = () => $('#app').classList.toggle('open');
  $('.side').onclick = e => { const a = e.target.closest('[data-r]'); if (a) $('#app').classList.remove('open'); };
  const P = { dashboard: pDash, staff: pStaff };
  (P[route] || pPlaceholder)();
}
function pageTitle() { for (const g of NAV) for (const [r, l] of g.items) if (r === route) return l; return 'Dashboard'; }
async function lockNow(reason) {
  me = null; lockReason = reason; view = 'pin'; closeModal(); STAFF = []; DEVICES = [];
  try { await sb.auth.signOut({ scope: 'local' }); } catch (e) {}
  await refreshDevice();
  render();
}

function partOfDay() { const h = new Date().getHours(); return h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening'; }
function pDash() {
  const sup = me.role === 'super';
  $('#main').innerHTML = `<div class="bar"><h1>Good ${partOfDay()}, ${esc(me.name.split(' ')[0])}</h1><span class="t ${sup ? 'v' : 'g'}">${sup ? 'Superadmin' : 'Admin'}</span></div>
  <p class="lede">This is the real staff counter, connected to the JobsInBrantford database. It is in testing until the first week of January 2027. Pages arrive one build step at a time.</p>
  <div class="dgrid"><div class="card"><h2>Build steps</h2><div class="steps" style="margin-top:6px">${STEPS.map(([n, t, d]) => `<div class="st ${n <= DONE ? 'done' : ''}"><div class="num">${n <= DONE ? '✓' : n}</div><div><b>${t}</b><small>${d}</small></div>${n === DONE ? '<span class="t g">Ready to test</span>' : n === DONE + 1 ? '<span class="t gr">Next</span>' : ''}</div>`).join('')}</div></div>
  <div class="card"><h2>What to try in step 1</h2><ol class="tests" style="margin-top:10px">
   <li><b>Approve a device:</b> in Staff &amp; PINs make a setup code, then open /admin on your phone and type it. Other devices see "Set up this device" and cannot try PINs.</li>
   <li><b>Add an admin:</b> give them a PIN, then lock and sign in with it. Their name shows at the bottom left.</li>
   <li><b>Wrong PINs:</b> 10 are free on each device, then each wrong PIN means a 15-minute wait. Clear it from Staff &amp; PINs on another device.</li>
   <li><b>Idle lock:</b> leave the page for 5 minutes. It locks and keeps your page; any admin can unlock.</li>
   <li><b>Reload:</b> reloading or closing the tab always asks for a PIN again.</li>
   <li><b>Recovery code:</b> "Forgot the Superadmin PIN?" sets a new PIN with your code and gives you a new code.</li></ol></div></div>`;
}

function pPlaceholder() {
  let item; for (const g of NAV) for (const it of g.items) if (it[0] === route) item = it;
  if (!item) { route = 'dashboard'; return pDash(); }
  const [, l, i, x] = item;
  const body = x === 'P2' ? ['Coming with the worker portal', 'This page fills in during Phase 2, once workers sign up on jobsinbrantford.netlify.app.']
    : x === 'later' ? ['Not in Phase 1', 'This page is not part of the six build steps yet. Tell me if you want it added.']
      : [`Arrives in build step ${x}`, STEPS[x - 1][2]];
  $('#main').innerHTML = `<div class="bar"><h1>${l}</h1></div><div class="card ph"><div class="ic">${ic(i, 28)}</div><h2>${body[0]}</h2><p>${body[1]}</p></div>`;
}

/* ---------- Staff & PINs ---------- */
let showRemoved = false, showRemovedDev = false;
const active = () => STAFF.filter(s => !s.removed_at);
function nameOf(id) { const s = STAFF.find(x => x.id === id); return s ? s.name : '—'; }
async function pStaffReload() { try { await loadStaff(); } catch (e) { flash(e.message); } if (me && route === 'staff') renderApp(); }
function pStaff() {
  const act = active(), rem = STAFF.filter(s => s.removed_at);
  const devs = DEVICES.filter(d => !d.removed_at), devRem = DEVICES.filter(d => d.removed_at);
  $('#main').innerHTML = `<div class="bar"><h1>Staff &amp; PINs</h1><span class="t v">Superadmin only</span></div>
  <p class="lede">Only you can add or remove admins, rename them, set their PINs, approve devices and clear a device's wrong tries. Every change goes in the audit log.</p>
  <div class="grid2"><div class="stack">
   <div class="card"><div style="display:flex;align-items:center;gap:10px"><h2>Admins · ${act.length}</h2>${rem.length ? `<button class="lnk" id="sr" style="margin-left:auto">${showRemoved ? 'Hide' : 'Show'} removed (${rem.length})</button>` : ''}</div>
    <div style="margin-top:8px">${[...act].sort((a, b) => (a.role === 'super' ? -1 : 0) - (b.role === 'super' ? -1 : 0)).map(rowHtml).join('')}</div>
    ${showRemoved && rem.length ? `<div style="margin-top:14px;padding-top:6px;border-top:2px solid var(--line)"><div class="note" style="margin:8px 0 2px">Removed admins cannot sign in. Their names stay on past receipts and the audit log.</div>${rem.map(rowHtml).join('')}</div>` : ''}
   </div>
   <div class="card"><div style="display:flex;align-items:center;gap:10px"><h2>Approved devices · ${devs.length}</h2>${devRem.length ? `<button class="lnk" id="srd" style="margin-left:auto">${showRemovedDev ? 'Hide' : 'Show'} removed (${devRem.length})</button>` : ''}</div>
    <p class="note" style="margin-top:4px">PINs only work on these. Wrong tries count per device: 10 are free, then each wrong PIN means a 15-minute wait.</p>
    <div style="margin-top:8px">${devs.map(devRow).join('')}</div>
    ${showRemovedDev && devRem.length ? `<div style="margin-top:14px;padding-top:6px;border-top:2px solid var(--line)">${devRem.map(devRow).join('')}</div>` : ''}
    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:12px"><button class="b pri sm" id="dc">${ic('phone', 16)} Approve a device</button><span class="note">Makes a one-time setup code for a new phone or PC.</span></div>
   </div>
  </div>
  <div class="stack">
   <form class="card" id="af" autocomplete="off"><h2>Add admin</h2><div style="margin-top:12px">
    <div class="field"><label for="an">Name (shown on receipts and the audit log)</label><input class="inp" id="an" maxlength="40" placeholder="e.g. Priya R."></div>
    <div class="field"><label for="ap1">4-digit PIN</label><input class="inp pin" id="ap1" type="password" inputmode="numeric" maxlength="4"></div>
    <div class="field"><label for="ap2">Type it again</label><input class="inp pin" id="ap2" type="password" inputmode="numeric" maxlength="4"></div>
    <div class="msg" id="am"></div>
    <button class="b pri" style="width:100%;height:44px" id="ab">Add admin</button>
    <p class="note" style="margin-top:10px">Tell them their PIN in person. PINs are stored scrambled, so nobody can look one up later. If they forget it, reset it here.</p></div></form>
   <div class="card"><h2>Recovery code</h2><p class="note" style="margin:6px 0 12px">Made ${when(RECOVERY_MADE)}. Making a new one stops the old one from working.</p><button class="b sec sm" id="nr">Make a new recovery code</button></div>
  </div></div>`;
  const sr = $('#sr'); if (sr) sr.onclick = () => { showRemoved = !showRemoved; pStaff(); };
  const srd = $('#srd'); if (srd) srd.onclick = () => { showRemovedDev = !showRemovedDev; pStaff(); };
  const live = () => pinCheck('#ap1', '#ap2', '#am'); $('#ap1').oninput = live; $('#ap2').oninput = live;
  $('#an').oninput = e => { $('#ab').textContent = e.target.value.trim() ? `Add ${e.target.value.trim()} as admin` : 'Add admin'; };
  $('#af').onsubmit = async e => {
    e.preventDefault();
    const n = $('#an').value.trim(), p = $('#ap1').value, p2 = $('#ap2').value;
    if (!n) return setMsg('#am', 'Enter a name.');
    const err = pinErr(p, p2); if (err) return setMsg('#am', err);
    busyBtn('#ab', true);
    try { await call('admin_add', { p_name: n, p_pin: p }); } catch (x) { busyBtn('#ab', false); return setMsg('#am', x.message); }
    flash(`${n} added. Tell them their PIN in person.`); pStaffReload();
  };
  $('#dc').onclick = () => modal(`<h3>Approve a new device?</h3><p>You get a one-time setup code. Open jobsinbrantford.netlify.app/admin on the new phone or PC and type the code there. It stops working after 24 hours.</p><div class="mact"><button class="b sec" data-x>Cancel</button><button class="b pri" id="ok">Make setup code</button></div>`, () => {
    $('#ok').onclick = async () => {
      try { const r = await call('device_code_new'); closeModal(); shownCode = r.code; renderCodeShow('device'); loadStaff().catch(() => {}); }
      catch (x) { closeModal(); flash(x.message); }
    };
  });
  $('#nr').onclick = () => modal(`<h3>Make a new recovery code?</h3><p>The code you wrote down before will stop working. You will see the new one once.</p><div class="mact"><button class="b sec" data-x>Cancel</button><button class="b pri" id="ok">Make new code</button></div>`, () => {
    $('#ok').onclick = async () => {
      try { const c = await call('recovery_new'); closeModal(); shownCode = c; RECOVERY_MADE = new Date().toISOString(); renderCodeShow('staff'); }
      catch (x) { closeModal(); flash(x.message); }
    };
  });
  $('#main').querySelectorAll('[data-act]').forEach(b => b.onclick = () => staffAct(b.dataset.act, b.dataset.id));
  $('#main').querySelectorAll('[data-dact]').forEach(b => b.onclick = () => devAct(b.dataset.dact, b.dataset.id));
}
function rowHtml(s) {
  const [bg, fg] = pal(s.id), isMe = s.id === me.id, sup = s.role === 'super';
  const added = Date.parse(s.added_at);
  const badge = s.removed_at ? `<span class="t gr">Removed ${when(s.removed_at).replace(/,.*/, '')}</span>` : sup ? '' : s.last_sign_in ? '<span class="t g">Active</span>' : (Date.now() - added < 864e5 ? '<span class="t b">New · added today</span>' : '<span class="t gr">Not signed in yet</span>');
  const acts = s.removed_at ? `<button class="b sec sm" data-act="restore" data-id="${s.id}">Add back</button>`
    : sup ? `<button class="b sec sm" data-act="pin" data-id="${s.id}">Change my PIN</button><button class="b sec sm" data-act="rename" data-id="${s.id}">Rename</button>`
      : `<button class="b sec sm" data-act="pin" data-id="${s.id}">Reset PIN</button><button class="b sec sm" data-act="rename" data-id="${s.id}">Rename</button><button class="b dan sm" data-act="remove" data-id="${s.id}">Remove</button>`;
  return `<div class="row" style="${s.removed_at ? 'opacity:.75' : ''}"><div class="av" style="background:${sup ? 'var(--violetsoft)' : bg};color:${sup ? 'var(--violetink)' : fg}">${esc(initials(s.name))}</div>
   <div class="who"><b>${esc(s.name)}</b><span class="t ${sup ? 'v' : 'g'}">${sup ? 'Superadmin' : 'Admin'}</span><small>Last sign-in ${isMe ? 'now (you)' : when(s.last_sign_in)}</small></div>
   ${badge}<div class="acts">${acts}</div></div>`;
}
function devRow(d) {
  const isThis = d.id === D.id, L = d.lock_until && Date.parse(d.lock_until) > Date.now();
  const how = d.approved_how === 'setup' ? 'First device' : d.approved_how === 'recovery' ? 'Approved with the recovery code' : `Approved by ${esc(nameOf(d.approved_by))}`;
  const badge = d.removed_at ? '<span class="t gr">Removed</span>' : L ? '<span class="t r">Waiting</span>' : d.fails >= FREE_TRIES ? '<span class="t a">No free tries left</span>' : d.fails ? `<span class="t a">${d.fails} wrong</span>` : '';
  const acts = d.removed_at ? '' : `${d.fails ? `<button class="b sec sm" data-dact="clear" data-id="${d.id}">Clear wrong tries</button>` : ''}<button class="b sec sm" data-dact="rename" data-id="${d.id}">Rename</button>${isThis ? '' : `<button class="b dan sm" data-dact="remove" data-id="${d.id}">Remove</button>`}`;
  return `<div class="row" style="${d.removed_at ? 'opacity:.75' : ''}"><div class="av" style="background:var(--soft);color:var(--ink2)">${ic('phone', 18)}</div>
   <div class="who"><b>${esc(d.label)}</b>${isThis ? '<span class="t b">This device</span>' : ''}<small>${how} · ${when(d.approved_at).replace(/,.*/, '')} · last used ${d.last_seen_at ? when(d.last_seen_at) + (d.last_admin ? ' by ' + esc(nameOf(d.last_admin)) : '') : 'never'}</small></div>
   ${badge}<div class="acts">${acts}</div></div>`;
}
function devAct(a, id) {
  const d = DEVICES.find(x => x.id === id); if (!d) return;
  if (a === 'clear') return call('device_clear', { p_id: id }).then(() => { flash('Wrong tries cleared.'); pStaffReload(); }, x => flash(x.message));
  if (a === 'rename') return modal(`<h3>Rename device</h3><form id="mf"><div class="field"><label for="mn1">Name</label><input class="inp" id="mn1" value="${esc(d.label)}" maxlength="60"></div><div class="msg" id="mm"></div><div class="mact"><button type="button" class="b sec" data-x>Cancel</button><button class="b pri">Save name</button></div></form>`, () => {
    $('#mn1').select();
    $('#mf').onsubmit = async e => { e.preventDefault(); try { await call('device_rename', { p_id: id, p_label: $('#mn1').value }); closeModal(); pStaffReload(); } catch (x) { setMsg('#mm', x.message); } };
  });
  if (a === 'remove') return modal(`<h3>Remove ${esc(d.label)}?</h3><p>PINs stop working on it straight away. To use it again you need a new setup code.</p><div class="mact"><button class="b sec" data-x>Cancel</button><button class="b red" id="ok">Remove device</button></div>`, () => {
    $('#ok').onclick = async () => { try { await call('device_remove', { p_id: id }); closeModal(); flash('Device removed.'); pStaffReload(); } catch (x) { closeModal(); flash(x.message); } };
  });
}
function staffAct(a, id) {
  const s = STAFF.find(x => x.id === id); if (!s) return;
  if (a === 'rename') return modal(`<h3>Rename ${esc(s.name)}</h3><p>The new name shows on future receipts and the audit log. Past entries keep the old name.</p><form id="mf"><div class="field"><label for="mn1">Name</label><input class="inp" id="mn1" value="${esc(s.name)}" maxlength="40"></div><div class="msg" id="mm"></div><div class="mact"><button type="button" class="b sec" data-x>Cancel</button><button class="b pri">Save name</button></div></form>`, () => {
    $('#mn1').select();
    $('#mf').onsubmit = async e => {
      e.preventDefault(); const n = $('#mn1').value.trim(); if (!n) return setMsg('#mm', 'Enter a name.');
      try { await call('admin_rename', { p_id: id, p_name: n }); closeModal(); pStaffReload(); } catch (x) { setMsg('#mm', x.message); }
    };
  });
  if (a === 'pin' || a === 'restore') {
    const self = id === me.id;
    return modal(`<h3>${a === 'restore' ? `Add back ${esc(s.name)}` : self ? 'Change your PIN' : `Reset ${esc(s.name)}'s PIN`}</h3><p>${a === 'restore' ? 'Choose a new PIN for them. Their old PIN no longer works.' : self ? 'Your old PIN stops working straight away.' : 'Their old PIN stops working straight away. Tell them the new one in person.'}</p><form id="mf" autocomplete="off"><div class="field"><label for="m1">New 4-digit PIN</label><input class="inp pin" id="m1" type="password" inputmode="numeric" maxlength="4"></div><div class="field"><label for="m2">Type it again</label><input class="inp pin" id="m2" type="password" inputmode="numeric" maxlength="4"></div><div class="msg" id="mm"></div><div class="mact"><button type="button" class="b sec" data-x>Cancel</button><button class="b pri" id="mb">${a === 'restore' ? 'Add back' : 'Save PIN'}</button></div></form>`, () => {
      $('#m1').focus();
      const live = () => pinCheck('#m1', '#m2', '#mm', id); $('#m1').oninput = live; $('#m2').oninput = live;
      $('#mf').onsubmit = async e => {
        e.preventDefault(); const p = $('#m1').value, p2 = $('#m2').value; const err = pinErr(p, p2); if (err) return setMsg('#mm', err);
        busyBtn('#mb', true);
        try { await call('admin_set_pin', { p_id: id, p_pin: p, p_restore: a === 'restore' }); }
        catch (x) { busyBtn('#mb', false); return setMsg('#mm', x.message); }
        closeModal(); flash(a === 'restore' ? `${s.name} added back.` : 'PIN saved.'); pStaffReload();
      };
    });
  }
  if (a === 'remove') return modal(`<h3>Remove ${esc(s.name)}?</h3><p>They can no longer sign in. Their name stays on past receipts and the audit log, and you can add them back later with a new PIN.</p><div class="mact"><button class="b sec" data-x>Cancel</button><button class="b red" id="ok">Remove ${esc(s.name)}</button></div>`, () => {
    $('#ok').onclick = async () => { try { await call('admin_remove', { p_id: id }); closeModal(); pStaffReload(); } catch (x) { closeModal(); flash(x.message); } };
  });
}

/* ---------- modal & toast ---------- */
function modal(html, mount) { $('#modal').innerHTML = html; $('#scrim').hidden = false; $('#modal').querySelectorAll('[data-x]').forEach(b => b.onclick = closeModal); mount && mount(); }
function closeModal() { $('#scrim').hidden = true; $('#modal').innerHTML = ''; }
$('#scrim').onclick = e => { if (e.target.id === 'scrim') closeModal(); };
let flashT; function flash(t) { const el = $('#toast'); el.innerHTML = esc(t); el.hidden = false; clearTimeout(flashT); flashT = setTimeout(hideToast, 3200); }
function hideToast() { const el = $('#toast'); el.hidden = true; warnShown = false; }

/* ---------- idle lock ---------- */
function touch() { lastAct = Date.now(); if (warnShown) hideToast(); }
['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll'].forEach(ev => addEventListener(ev, () => { if (me) touch(); }, { passive: true, capture: true }));
setInterval(() => {
  if (!me) return;
  const left = idleMs - (Date.now() - lastAct);
  if (left <= 0) { lockNow('idle'); return; }
  const warnAt = Math.min(30000, idleMs / 2);
  if (left <= warnAt) { warnShown = true; const el = $('#toast'); el.innerHTML = `${ic('lock', 16)}<span>No activity. Locking in <b>${Math.ceil(left / 1000)}s</b>. Move the mouse or tap to stay signed in.</span>`; el.hidden = false; }
}, 500);
// If the server ends the session (for example the admin was removed), go back to the PIN screen.
sb.auth.onAuthStateChange((ev) => { if (ev === 'SIGNED_OUT' && me) { me = null; lockReason = 'out'; render(); } });

/* ---------- routing ---------- */
function fromHash() { const h = location.hash.slice(1); if (h) route = h; }
addEventListener('hashchange', () => { fromHash(); if (me) { window.scrollTo(0, 0); if (route === 'staff') pStaffReload(); else renderApp(); } });
fromHash();
boot();
