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
import * as XLSX from 'xlsx';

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
const DONE = 2;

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
  if (DONE >= 2) loadWeeks().then(() => { if (me && (route === 'payroll' || route.startsWith('week-'))) renderApp(); }, e => flash('Could not load payroll: ' + e.message));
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
  const navOn = route.startsWith('week-') ? 'payroll' : route;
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
  const P = { dashboard: pDash, staff: pStaff, ...(DONE >= 2 ? { payroll: pPayroll } : {}) };
  if (DONE >= 2 && route.startsWith('week-')) pWeek(); else (P[route] || pPlaceholder)();
}
function pageTitle() { if (route.startsWith('week-')) return 'Payroll week'; for (const g of NAV) for (const [r, l] of g.items) if (r === route) return l; return 'Dashboard'; }
async function lockNow(reason) {
  me = null; lockReason = reason; view = 'pin'; closeModal(); STAFF = []; DEVICES = []; S.weeks = []; S.loaded = false;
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


/* ---------- data from Supabase (kept in memory in the prototype's shape) ---------- */
const S = { loaded: false, weeks: [] };
async function allRows(table, cols, order) {
  const out = []; const page = 1000;
  for (let from = 0; ; from += page) {
    const part = await rows(sb.from(table).select(cols).order(order).range(from, from + page - 1));
    out.push(...part); if (part.length < page) break;
  }
  return out;
}
const n0 = v => v == null ? 0 : +v;
function lineFromDb(x) {
  return { id: x.id, r: x.row_no, co: x.co, cl: x.client, ln: x.last_name, fn: x.first_name, emp: x.emp_no, jig: x.jig, nm: x.name, info: x.info,
    prd: x.pay_prd, start: x.start_week, rec: x.recruiter, ts: n0(x.ts_hours), hrs: n0(x.hours), rate: n0(x.rate), ot: n0(x.ot), miss: n0(x.missing),
    stat: n0(x.stat), gross: n0(x.gross), net: n0(x.net), mode: x.mode, chq: x.chq, cmt: x.comments,
    ...(x.status ? { st: x.status } : {}), ...(x.void_reason ? { vr: x.void_reason, vt: Date.parse(x.void_at), vby: x.void_by } : {}) };
}
async function loadWeeks() {
  const [W, U, L] = await Promise.all([
    rows(sb.from('payroll_weeks').select('*').order('week_ending')),
    rows(sb.from('payroll_uploads').select('week_id,at,admin_name,file_name,file_path,cheques,total').order('at')),
    allRows('payroll_lines', '*', 'id'),
  ]);
  const byId = new Map();
  S.weeks = W.map(w => { const o = { id: 'wk-' + w.week_ending, dbId: w.id, code: w.code, weekEnding: w.week_ending, payDate: w.pay_date || '', office: 'Brantford',
    sheetOffice: w.sheet_office, freq: w.freq, period: w.period_text, lines: [], uploads: [] }; byId.set(w.id, o); return o; });
  for (const u of U) { const w = byId.get(u.week_id); if (w) w.uploads.push({ at: Date.parse(u.at), by: u.admin_name, file: u.file_name, path: u.file_path, cheques: u.cheques, total: +u.total }); }
  for (const x of L) { const w = byId.get(x.week_id); if (w) w.lines.push(lineFromDb(x)); }
  for (const w of S.weeks) { w.lines.sort((a, b) => a.r - b.r); if (!w.uploads.length) w.uploads.push({ at: 0, by: '—', file: '' }); }
  S.loaded = true;
}

/* ---------- step 2: payroll upload ---------- */

/* ---------- step 2: payroll upload ---------- */
const money=n=>(n<0?'-':'')+'$'+Math.abs(n).toLocaleString('en-CA',{minimumFractionDigits:2,maximumFractionDigits:2});
const sum=(a,f)=>a.reduce((t,x)=>t+f(x),0);
const r2=n=>Math.round(n*100)/100;
function isoOf(y,m,d){return `${y}-${String(m).padStart(2,'0')}-${String(d).padStart(2,'0')}`}
function niceDate(iso,opt){if(!iso)return '—';const [y,m,d]=iso.split('-').map(Number);return new Date(y,m-1,d).toLocaleDateString('en-CA',opt||{weekday:'short',month:'short',day:'numeric',year:'numeric'})}
const MONTHS=['JANUARY','FEBRUARY','MARCH','APRIL','MAY','JUNE','JULY','AUGUST','SEPTEMBER','OCTOBER','NOVEMBER','DECEMBER'];
const str=v=>v==null?'':String(typeof v==='number'?(Number.isInteger(v)?v:v):v).trim();
const num=v=>typeof v==='number'?v:(parseFloat(String(v??'').replace(/[$,\s]/g,''))||0);
const normH=s=>String(s??'').toLowerCase().replace(/[^a-z0-9]/g,'');
const normName=s=>String(s||'').toUpperCase().replace(/\s+/g,' ').trim();
const jigKey=j=>String(j||'').replace(/^0+/,'');
function lev(a,b){const d=[...Array(b.length+1).keys()];for(let i=1;i<=a.length;i++){let p=d[0];d[0]=i;for(let j=1;j<=b.length;j++){const t=d[j];d[j]=Math.min(d[j]+1,d[j-1]+1,p+(a[i-1]===b[j-1]?0:1));p=t}}return d[b.length]}
const isCheque=l=>l.mode==='CHQ'&&l.net>0;
const isPaid=l=>l.net>0&&['CHQ','DD','TP'].includes(l.mode);
const MODE_L={CHQ:'Cheque',DD:'Direct deposit',TP:'Telepay'};
const COLS={co:['co'],cl:['client'],ln:['lastname'],fn:['firstname'],emp:['empno','employeeno'],jig:['jigid','jig'],nm:['nameforcheques','nameoncheque'],info:['info'],prd:['payprd','payperiod'],ts:['hourspertts','hourspertimesheet'],hrs:['hoursworked'],rate:['hourlyrate'],ot:['othours'],miss:['missinghrs','missinghours'],stat:['stathrs'],gross:['grosspay'],net:['netpay'],mode:['mode'],chq:['chqno','chequeno','chequenumber'],cmt:['comments','comment']};
const REQ=[['jig','JIG ID'],['name','Name for Cheques'],['chq','Chq No.'],['net','Net Pay'],['mode','Mode']];

function serialToIso(n){const d=new Date(Date.UTC(1899,11,30)+Math.round(n)*864e5);return isoOf(d.getUTCFullYear(),d.getUTCMonth()+1,d.getUTCDate())}
function parseBook(wb,file){
  const P={file,blocks:[],warns:[],passed:[],lines:[],skip:{zero:0,sub:0,other:0},ok:new Set()};
  let aoa=null,hi=-1;
  for(const n of wb.SheetNames){const a=XLSX.utils.sheet_to_json(wb.Sheets[n],{header:1,raw:true,defval:null,blankrows:true});
    for(let i=0;i<Math.min(30,a.length);i++){const h=(a[i]||[]).map(normH);if(h.includes('netpay')&&(h.includes('mode')||h.includes('chqno'))){aoa=a;hi=i;break}}if(aoa)break}
  if(!aoa){P.blocks.push({k:'nohead',t:'This does not look like a weekly payroll sheet',d:'No header row with Net Pay and Mode was found in the first 30 rows.'});return P}
  P.rowsRead=aoa.length;
  const cell=(r,c)=>(aoa[r]||[])[c];
  const topText=aoa.slice(0,hi).map(r=>(r||[]).map(str).join(' ')).join(' ');
  let code=str(cell(0,13)).toUpperCase();if(!/^WE\d{4}$/.test(code)){const m=topText.toUpperCase().match(/\bWE\d{4}\b/);code=m?m[0]:''}
  P.code=code;
  const pd=cell(1,13);P.payDate=typeof pd==='number'?serialToIso(pd):'';
  P.sheetOffice=str(cell(2,13)).toUpperCase();
  const line2=str(cell(1,0));
  const m=line2.match(/to\s+([A-Z]+)\s+(\d{1,2})\s*,\s*(\d{4})/i);
  if(m&&MONTHS.indexOf(m[1].toUpperCase())>=0)P.weekEnding=isoOf(+m[3],MONTHS.indexOf(m[1].toUpperCase())+1,+m[2]);
  else if(code){const y=P.payDate?+P.payDate.slice(0,4):new Date().getFullYear();P.weekEnding=isoOf(y,+code.slice(2,4),+code.slice(4,6))}
  P.periodText=line2.replace(/\s+/g,' ');
  P.freq=/biweekly|bi-weekly/i.test(line2)?'Biweekly':/weekly/i.test(line2)?'Weekly':'';
  const head=(aoa[hi]||[]).map(normH),idx={};
  for(const [k,al] of Object.entries(COLS)){const i=head.findIndex(h=>al.includes(h));if(i>=0)idx[k]=i}
  const missing=REQ.filter(([k])=>k==='name'?(idx.nm==null&&idx.ln==null):idx[k]==null).map(x=>x[1]);
  if(missing.length)P.blocks.push({k:'cols',t:`Required column${missing.length>1?'s':''} missing: ${missing.join(', ')}`,d:'Saving needs JIG ID, name, cheque number, net pay and mode. Check that the header row was not renamed.'});
  else P.passed.push(['All required columns found','JIG ID, name, cheque no., net pay, mode']);
  if(!code)P.blocks.push({k:'code',t:'Week code not found',d:'Cell N1 should hold the week code, like WE1121.'});
  if(!P.payDate)P.warns.push({t:'Pay date not found in N2',d:'The week is still saved by its week-ending date.'});
  if(P.sheetOffice&&!/CAMBRIDGE|BRANTFORD/.test(P.sheetOffice))P.warns.push({t:`Office on the sheet is "${P.sheetOffice}"`,d:'This system is for the Brantford office only. Check you picked the right file.'});
  if(missing.length)return P;
  for(let i=hi+1;i<aoa.length;i++){
    const row=aoa[i]||[];const g=k=>idx[k]!=null?row[idx[k]]:null;
    if(!row.some(v=>v!=null&&String(v).trim()!==''))continue;
    const co=str(g('co'));
    if(co.toUpperCase()==='00T'){P.skip.sub++;continue}
    const nm=str(g('nm'))||[str(g('ln')),str(g('fn'))].filter(Boolean).join(' ');
    const mr=g('mode');
    if(!nm||mr==null||str(mr)===''||typeof mr==='number'){P.skip.other++;continue}
    const mu=str(mr).toUpperCase();
    const mode=mu==='CHQ'?'CHQ':mu==='DD'?'DD':['EFT','TP','TELPY','TELEPAY'].includes(mu)?'TP':'?'+mu;
    const info=str(g('info'));const parts=info.split(/\s*\|\s*|\s+[lI]\s+/).map(s=>s.trim()).filter(Boolean);
    const start=(parts.find(p=>/^WE\d{4}$/i.test(p))||'').toUpperCase();
    const rec=parts.filter(p=>!/^WE\d{4}$/i.test(p)).join(' ');
    const jv=g('jig');const jig=jv==null?'':typeof jv==='number'?String(Math.round(jv)):str(jv);
    const l={r:i+1,co,cl:str(g('cl')),ln:str(g('ln')),fn:str(g('fn')),emp:str(g('emp')),jig,nm,info,prd:str(g('prd')).toUpperCase(),start,rec,
      ts:num(g('ts')),hrs:num(g('hrs')),rate:num(g('rate')),ot:num(g('ot')),miss:num(g('miss')),stat:num(g('stat')),gross:r2(num(g('gross'))),net:r2(num(g('net'))),mode,chq:str(g('chq')),cmt:str(g('cmt'))};
    P.lines.push(l);if(l.net===0)P.skip.zero++;
  }
  checks(P);return P;
}
function checks(P){
  const L=P.lines,paid=L.filter(isPaid),chqs=L.filter(isCheque);
  P.paid=paid;P.cheques=chqs;
  // duplicates
  const by=new Map();chqs.forEach(l=>{if(!/^\d+$/.test(l.chq))return;by.set(l.chq,[...(by.get(l.chq)||[]),l])});
  const dups=[...by].filter(([,a])=>a.length>1);
  if(dups.length)P.blocks.push({k:'dup',t:`${dups.length} cheque number${dups.length>1?'s':''} used twice in this sheet`,d:dups.slice(0,6).map(([c,a])=>`#${c} on rows ${a.map(x=>x.r).join(' and ')} (${a.map(x=>x.nm).join(', ')})`).join('; ')+'. Fix the sheet and upload it again.'});
  else P.passed.push(['No repeated cheque numbers',`Checked on ${chqs.length} paid cheques; repeats on $0 rows ignored`]);
  const nonum=chqs.filter(l=>!/^\d+$/.test(l.chq));
  if(nonum.length)P.blocks.push({k:'nonum',t:`${nonum.length} paid cheque${nonum.length>1?'s have':' has'} no cheque number`,d:nonum.slice(0,6).map(l=>`Row ${l.r} ${l.nm} ${money(l.net)}${l.chq?` says "${l.chq}"`:''}`).join('; ')+'. A cheque cannot be handed out without its number.'});
  // one JIG on two names
  const jn=new Map();paid.forEach(l=>{if(!l.jig)return;const k=jigKey(l.jig);const m=jn.get(k)||new Map();m.set(normName(l.nm),[...(m.get(normName(l.nm))||[]),l]);jn.set(k,m)});
  for(const [k,m] of jn)if(m.size>1){const rows=[...m.values()].map(a=>a[0]);const alike=rows.every(x=>lev(normName(x.nm),normName(rows[0].nm))<=2);P.blocks.push({k:'jig2:'+k,ov:true,t:'One JIG ID on two different names',d:`JIG ${k} is on ${rows.map(x=>`row ${x.r} (${x.nm}, ${x.cl.trim()})`).join(' and ')}. `+(alike?'The names differ only slightly, so this is probably a spelling difference. Confirm if it is the same person.':'Saving would show one person the other\'s pay.')})}
  // warnings
  const unk=L.filter(l=>l.mode.startsWith('?'));
  if(unk.length)P.warns.push({t:`${unk.length} pay mode${unk.length>1?'s':''} not recognised`,d:unk.slice(0,4).map(l=>`Row ${l.r} says "${l.mode.slice(1)}"`).join('; ')+'. These rows are saved but are not cheques.'});
  const neg=L.filter(l=>l.net<0);
  if(neg.length)P.warns.push({t:`${neg.length} row${neg.length>1?'s':''} with negative net pay`,d:neg.slice(0,4).map(l=>`Row ${l.r} ${l.nm} ${money(l.net)}`).join('; ')});
  const big=chqs.filter(l=>l.net>2500);
  if(big.length)P.warns.push({t:`${big.length} unusually large cheque${big.length>1?'s':''} (over $2,500)`,d:big.slice(0,4).map(l=>`#${l.chq} ${l.nm} ${money(l.net)}`).join('; ')});
  const noj=paid.filter(l=>!l.jig);
  if(noj.length)P.warns.push({t:`${noj.length} paid row${noj.length>1?'s':''} with no JIG ID`,d:'They are saved and can be found by name at the counter. Workers will not see them in the portal.'});
  // earlier weeks
  const id='wk-'+P.weekEnding,others=S.weeks.filter(w=>w.id!==id);
  const known=new Map(),usedChq=new Map();
  others.forEach(w=>w.lines.forEach(l=>{if(l.jig&&isPaid(l))known.set(jigKey(l.jig),l.nm);if(isCheque(l))usedChq.set(l.chq,w.code)}));
  P.match={seen:[],first:[],nojig:noj,differs:[]};
  paid.forEach(l=>{if(!l.jig)return;const k=jigKey(l.jig);if(!known.has(k))P.match.first.push(l);else if(normName(known.get(k))!==normName(l.nm)){l._was=known.get(k);P.match.differs.push(l)}else P.match.seen.push(l)});
  if(others.length&&P.match.first.length){const n=new Set(P.match.first.map(l=>jigKey(l.jig))).size;P.warns.push({t:`${n} JIG ID${n>1?'s':''} not seen in earlier weeks`,d:'Usually new workers. Check any that look wrong.'})}
  if(P.match.differs.length)P.warns.push({t:`${P.match.differs.length} name${P.match.differs.length>1?'s differ':' differs'} from earlier weeks`,d:P.match.differs.slice(0,3).map(l=>`JIG ${l.jig}: ${l.nm} (was ${l._was})`).join('; ')+'. Possible wrong JIG ID.'});
  const reused=chqs.filter(l=>usedChq.has(l.chq));
  if(reused.length)P.warns.push({t:`${reused.length} cheque number${reused.length>1?'s were':' was'} used in an earlier week`,d:reused.slice(0,4).map(l=>`#${l.chq} (also in ${usedChq.get(l.chq)})`).join('; ')+'. Allowed: a cheque is identified by week and number.'});
  P.passed.push(['Week, pay date and office read',`${P.code||'?'} · ${P.payDate?niceDate(P.payDate):'no pay date'} · ${P.sheetOffice||'no office'}`]);
  // re-upload diff
  P.prev=S.weeks.find(w=>w.id===id)||null;
  if(P.prev)P.diff=diffWeek(P.prev,P);
}
function diffWeek(prev,P){
  const old=new Map(prev.lines.filter(l=>l.st).map(l=>[l.chq,l]));
  const nu=new Map(P.cheques.map(l=>[l.chq,l]));
  const D={changed:[],added:[],removed:[],locked:[],lockedChanged:[]};
  for(const [c,l] of nu){const o=old.get(c);if(!o){D.added.push(l);continue}
    const f=[['net','Net pay',money],['nm','Name',x=>x],['jig','JIG ID',x=>x||'none'],['cl','Client',x=>x]].filter(([k])=>String(o[k])!==String(l[k])).map(([k,lab,fm])=>({lab,b:fm(o[k]),a:fm(l[k])}));
    if(o.st!=='uncollected'){D.locked.push(o);if(f.length)D.lockedChanged.push({l,o,f})}
    else if(f.length)D.changed.push({l,o,f})}
  for(const [c,o] of old)if(!nu.has(c)&&o.st==='uncollected')D.removed.push(o);
  return D;
}

let savingWeek=false,payShow=50,pending=null,payTab='first',wkTab='CHQ',wkQ='',wkShow=50;
function pPayroll(){
  if(!S.loaded){$('#main').innerHTML='<div class="bar"><h1>Payroll uploads</h1></div><div class="card ph"><h2>Loading weeks…</h2></div>';return}
  if(pending)return pPreview();
  const weeks=[...S.weeks].sort((a,b)=>b.weekEnding.localeCompare(a.weekEnding));
  $('#main').innerHTML=`<div class="bar"><h1>Payroll uploads</h1>
   <label class="b pri up1" id="dz"><input type="file" id="fx" accept=".xlsx,.xls,.xlsm" hidden>${ic('up')} Upload payroll Excel</label></div>
  <p class="lede">You check a preview before anything is saved. Upload a week again to fix it, and the preview shows what changed. You can also drop the file anywhere on this page.</p>
  ${weeks.length?`<div class="wlist">${weeks.map(w=>{const c=w.lines.filter(l=>l.st&&l.st!=='void'),u=c.filter(l=>l.st==='uncollected'),last=w.uploads[w.uploads.length-1];
    return `<a class="wrow" href="#week-${w.id.slice(3)}"><div class="wc"><b class="mono">${esc(w.code)}</b><small>${niceDate(w.weekEnding,{month:'short',day:'numeric'})}</small></div>
     <div class="wm"><span><b>${c.length}</b> cheques · ${money(sum(c,l=>l.net))}</span><span class="${u.length?'':'muted'}"><b>${u.length}</b> uncollected</span></div>
     <div class="wb">${esc(last.by)} · ${when(last.at)}${w.uploads.length>1?` · ${w.uploads.length} uploads`:''}</div><span class="chev">›</span></a>`}).join('')}</div>`
   :`<div class="card hint"><b>No weeks yet</b><p>Upload the sample sheet CAMBRIDGE WE1121.xlsx to try it.</p></div>`}`;
  const fx=$('#fx'),dz=$('#main');
  fx.onchange=()=>fx.files[0]&&readFile(fx.files[0]);
  dz.ondragover=e=>{e.preventDefault();dz.classList.add('over')};dz.ondragleave=e=>{if(e.target===dz)dz.classList.remove('over')};
  dz.ondrop=e=>{e.preventDefault();dz.classList.remove('over');const f=e.dataTransfer.files[0];f&&readFile(f)};
}
async function readFile(f){
    {const d=$('#dz');if(d)d.innerHTML=`Reading ${esc(f.name)}…`};
  try{const wb=XLSX.read(new Uint8Array(await f.arrayBuffer()),{type:'array'});pending=parseBook(wb,f.name);pending.fileObj=f;payTab=pending.match&&pending.match.differs.length?'differs':'';payShow=10;}
  catch(e){pending=null;flash('Could not read that file. Is it an Excel .xlsx file?');}
  pPayroll();window.scrollTo(0,0);
}
function pPreview(){
  const P=pending,blocks=P.blocks.filter(b=>!(b.ov&&P.ok.has(b.k))),paid=P.paid||[],chq=P.cheques||[];
  const dd=paid.filter(l=>l.mode==='DD'),tp=paid.filter(l=>l.mode==='TP');
  const M=P.match||{seen:[],first:[],nojig:[],differs:[]},withJig=paid.length-M.nojig.length;
  const tabs=[['seen','Seen before',M.seen],['first','First time seen',M.first],['nojig','No JIG ID',M.nojig],['differs','Name differs',M.differs]];
  const cur=(tabs.find(t=>t[0]===payTab)||tabs[1])[2];
  const D=P.diff;
  const can=!blocks.length;
  const pct=paid.length?Math.round(withJig/paid.length*100):0;
  $('#main').innerHTML=`<div class="crumb"><a href="#payroll" id="cx0">Payroll uploads</a> / Check before saving</div>
  <div class="bar"><h1>Check before saving</h1>
   <div class="barr"><button class="b sec" id="cx">Cancel</button><button class="b pri" id="sv1" ${can?'':'disabled'}>Save upload</button></div></div>
  <div class="facts"><span>${ic('doc',15)}<b>${esc(P.file)}</b></span><span>Week <b class="mono">${esc(P.code||'—')}</b></span><span>Ending <b>${P.weekEnding?niceDate(P.weekEnding,{month:'short',day:'numeric',year:'numeric'}):'—'}</b></span><span>Paid <b>${P.payDate?niceDate(P.payDate,{weekday:'short',month:'short',day:'numeric'}):'—'}</b></span><span>Office <b>${esc(P.sheetOffice||'—')}</b>${/CAMBRIDGE/.test(P.sheetOffice||'')?' (Brantford)':''}</span></div>
  <div class="grid2 wide">
  <div class="stack">
   ${P.lines.length?`<div class="card"><div class="tiles"><div><span><i style="background:var(--amber)"></i>Cheques</span><b>${chq.length}</b><small>${money(sum(chq,l=>l.net))}</small></div><div><span><i style="background:var(--blue)"></i>Direct deposit</span><b>${dd.length}</b><small>${money(sum(dd,l=>l.net))}</small></div><div><span><i style="background:var(--violet)"></i>Telepay</span><b>${tp.length}</b><small>${money(sum(tp,l=>l.net))}</small></div><div><span>Have a JIG ID</span><b>${pct}%</b><small>${withJig} of ${paid.length} paid</small></div></div>
    <p class="note" style="margin-top:10px">${P.rowsRead||0} rows read. Not shown to workers: ${P.skip.zero} rows with $0 net pay (kept for the record), ${P.skip.sub} client subtotals, ${P.skip.other} total and legend rows.</p>
    <div class="jrow"><span class="jl">JIG ID matching</span>${tabs.map(([k,l,a])=>`<button class="fchip ${k===payTab?'on':''}" data-tab="${k}" ${a.length?'':'disabled'}>${l} · ${a.length}</button>`).join('')}</div>
    ${payTab&&cur.length?`<div class="mini">${cur.slice(0,payShow).map(l=>`<div><span class="mono r">${l.r}</span><b>${esc(l.nm)}</b><span class="c">${esc(l.cl.trim())}${l.jig?` · JIG ${esc(l.jig)}`:''}${l._was?` · earlier: ${esc(l._was)}`:''}</span><span class="mono a">${money(l.net)}</span></div>`).join('')}</div>${cur.length>payShow?`<button class="lnk" id="pmore" style="margin-top:8px">Show all ${cur.length}</button>`:''}`:''}
    ${payTab==='seen'&&!cur.length?'<p class="note" style="margin-top:8px">This fills once earlier weeks are uploaded.</p>':''}
   </div>`:''}
   ${D?diffCard(P):''}
  </div>
  <div class="stack sticky">
   <div class="card"><div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><h2>Checks</h2>${blocks.length?`<span class="t r" style="margin-left:auto">${blocks.length} issue${blocks.length>1?'s block':' blocks'} saving</span>`:'<span class="t g" style="margin-left:auto">Ready to save</span>'}</div>
    ${P.blocks.map(b=>{const okd=b.ov&&P.ok.has(b.k);return `<div class="blk ${okd?'okd':''}"><div class="x">${okd?'✓':'✕'}</div><div><b>${esc(b.t)}</b><p>${esc(b.d)}</p>${b.ov?`<button class="b sm ${okd?'sec':'dark'}" data-ov="${esc(b.k)}">${okd?'Undo: not the same person':'Same person, confirm'}</button>`:''}</div></div>`}).join('')}
    ${P.warns.length?`<div class="sub">Warnings · you can still save</div>${P.warns.map(w=>`<div class="chk2"><i class="w">!</i><div><b>${esc(w.t)}</b><small>${esc(w.d)}</small></div></div>`).join('')}`:''}
    ${P.passed.length?`<div class="sub">Passed</div>${P.passed.map(([t,d])=>`<div class="chk2"><i>✓</i><div><b>${esc(t)}</b><small>${esc(d)}</small></div></div>`).join('')}`:''}
   </div>
   <div class="card"><h2>Saving will</h2><ul class="will">${willList(P).map(x=>`<li>${x}</li>`).join('')}</ul>
    <button class="b pri" id="sv2" style="width:100%;height:46px;margin-top:14px" ${can?'':'disabled'}>Save upload</button>
    ${can?'':`<p class="note" style="color:var(--redink);text-align:center;margin-top:8px">Fix the blocking issue${blocks.length>1?'s':''} to save</p>`}</div>
  </div></div>`;
  $('#cx').onclick=$('#cx0').onclick=e=>{e.preventDefault();pending=null;pPayroll()};
  $('#main').querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{payTab=payTab===b.dataset.tab?'':b.dataset.tab;payShow=10;pPreview()});
  const pm=$('#pmore');if(pm)pm.onclick=()=>{payShow=1e9;pPreview()};
  $('#main').querySelectorAll('[data-dt]').forEach(b=>b.onclick=()=>{diffTab=b.dataset.dt;pPreview()});
  $('#main').querySelectorAll('[data-ov]').forEach(b=>b.onclick=()=>{const k=b.dataset.ov;P.ok.has(k)?P.ok.delete(k):P.ok.add(k);pPreview()});
  $('#sv1').onclick=$('#sv2').onclick=()=>{if(can)saveWeek()};
}
function modeTag(l){return l.mode==='CHQ'?`<span class="t a">Cheque${l.chq?` <span class="mono">#${esc(l.chq)}</span>`:''}</span>`:l.mode==='DD'?'<span class="t b">DD</span>':l.mode==='TP'?'<span class="t v">Telepay</span>':`<span class="t r">${esc(l.mode.slice(1))}</span>`}
let diffTab='changed';
function diffCard(P){
  const D=P.diff,last=P.prev.uploads[P.prev.uploads.length-1];
  const tabs=[['changed','Changed',D.changed.length],['added','New',D.added.length],['removed','Removed',D.removed.length],['locked','Collected, locked',D.locked.length]];
  if(!tabs.find(t=>t[0]===diffTab&&t[2]))diffTab=(tabs.find(t=>t[2])||tabs[0])[0];
  let rows='';
  if(diffTab==='changed')rows=D.changed.map(({l,f})=>f.map((x,i)=>`<tr><td class="mono">${i?'':'#'+esc(l.chq)}</td><td>${i?'':esc(l.nm)}</td><td>${x.lab}</td><td class="n"><s>${esc(x.b)}</s></td><td class="n"><b>${esc(x.a)}</b></td></tr>`).join('')).join('');
  if(diffTab==='added')rows=D.added.map(l=>`<tr><td class="mono">#${esc(l.chq)}</td><td>${esc(l.nm)}</td><td>New cheque</td><td class="n">—</td><td class="n"><b>${money(l.net)}</b></td></tr>`).join('');
  if(diffTab==='removed')rows=D.removed.map(o=>`<tr><td class="mono">#${esc(o.chq)}</td><td>${esc(o.nm)}</td><td><span class="t r">Will be voided · removed in re-upload</span></td><td class="n">${money(o.net)}</td><td class="n">—</td></tr>`).join('');
  if(diffTab==='locked')rows=D.locked.map(o=>{const ch=D.lockedChanged.find(x=>x.o===o);return `<tr><td class="mono">#${esc(o.chq)}</td><td>${esc(o.nm)}</td><td><span class="t r">${o.st==='void'?'Voided':'Collected'} · won't change</span></td><td class="n">${money(o.net)}</td><td class="n" style="color:var(--mute)">${ch?esc(ch.f.map(x=>x.a).join(', ')):'same'}</td></tr>`}).join('');
  return `<div class="card"><div style="display:flex;gap:10px;flex-wrap:wrap;align-items:baseline"><h2>Changes since the last upload of ${esc(P.code)}</h2><span class="note" style="margin-left:auto">Uploaded ${when(last.at)} by ${esc(last.by)}</span></div>
   <div class="pills">${tabs.map(([k,l,n])=>`<button class="${k===diffTab?'on':''}" data-dt="${k}">${l} ${n}</button>`).join('')}</div>
   ${rows?`<div class="scroll"><table class="tbl"><thead><tr><th>Cheque</th><th>Worker</th><th>What changed</th><th class="n">Before</th><th class="n">After</th></tr></thead><tbody>${rows}</tbody></table></div>`:'<p class="note" style="padding:10px 0">Nothing here.</p>'}</div>`;
}
function willList(P){
  const c=P.cheques||[];
  if(!P.lines.length)return ['Nothing. No payroll rows were read.'];
  if(P.diff){const D=P.diff;return [`Replace the ${when(P.prev.uploads[P.prev.uploads.length-1].at)} upload of ${esc(P.code)}`,`Add ${D.added.length} cheque${D.added.length===1?'':'s'}, update ${D.changed.length}, void ${D.removed.length} removed from the sheet`,`Leave the ${D.locked.length} collected or voided cheque${D.locked.length===1?'':'s'} as they are`,'Keep pay period, start week and recruiter on each row','Record the upload in the audit log']}
  return [`Add week ${esc(P.code)} ending ${niceDate(P.weekEnding)}`,`Create ${c.length} uncollected cheques worth ${money(sum(c,l=>l.net))}`,`Keep all ${P.lines.length} rows, including $0 rows, for the record`,'Keep pay period, start week and recruiter on each row','Record the upload in the audit log'];
}
async function saveWeek(){
  const P=pending;if(savingWeek)return;savingWeek=true;
  ['#sv1','#sv2'].forEach(x=>busyBtn(x,true));
  let path=null;
  if(P.fileObj){try{path=`${P.code}/${new Date().toISOString().replace(/[:.]/g,'-')}-${P.file.replace(/[^\w.-]+/g,'_')}`;const {error}=await sb.storage.from('payroll-files').upload(path,P.fileObj,{upsert:false});if(error)path=null}catch(e){path=null}}
  const lines=P.lines.map(l=>{const n={...l};delete n._was;return n});
  let r;
  try{r=await call('payroll_save',{p_week:{code:P.code,week_ending:P.weekEnding,pay_date:P.payDate||'',sheet_office:P.sheetOffice||'',freq:P.freq||'',period_text:P.periodText||''},p_lines:lines,p_file:P.file,p_file_path:path})}
  catch(e){savingWeek=false;['#sv1','#sv2'].forEach(x=>busyBtn(x,false));flash('Not saved: '+e.message);return}
  savingWeek=false;pending=null;
  await loadWeeks();
  flash(r.existed?`${P.code} updated.`:`${P.code} saved. ${r.cheques} cheques are now uncollected.`);
  location.hash='week-'+P.weekEnding;
}
function pWeek(){
  const id='wk-'+route.slice(5),w=S.weeks.find(x=>x.id===id);
  if(!S.loaded){$('#main').innerHTML='<div class="card ph"><h2>Loading…</h2></div>';return}
  if(!w){$('#main').innerHTML=`<div class="card ph"><h2>That week is not here</h2><p>It may have been deleted. <a class="lnk" href="#payroll">Back to payroll uploads</a></p></div>`;return}
  const sup=me.role==='super',c=w.lines.filter(l=>l.st),live=c.filter(l=>l.st!=='void'),u=c.filter(l=>l.st==='uncollected'),v=c.filter(l=>l.st==='void');
  const paid=w.lines.filter(isPaid),dd=paid.filter(l=>l.mode==='DD'),tp=paid.filter(l=>l.mode==='TP'),wj=paid.filter(l=>l.jig).length;
  const last=w.uploads[w.uploads.length-1];
  $('#main').innerHTML=`<div class="crumb"><a href="#payroll">Payroll uploads</a> / ${esc(w.code)}</div>
  <div class="bar"><h1>${esc(w.code)}</h1><span class="t g">Saved</span><div class="barr">${DONE>=3?`<button class="b pri" id="find">${ic('scan')} Find cheques from this week</button>`:''}${sup?`<button class="b dan" id="del">Delete week</button>`:''}</div></div>
  <div class="facts"><span>Ending <b>${niceDate(w.weekEnding,{month:'short',day:'numeric',year:'numeric'})}</b></span><span>Paid <b>${niceDate(w.payDate,{weekday:'short',month:'short',day:'numeric'})}</b></span><span>Office <b>${esc(w.sheetOffice||'—')}</b>${/CAMBRIDGE/.test(w.sheetOffice)?' (Brantford)':''}</span><span>Last upload <b>${esc(last.by)}</b> · ${when(last.at)}</span></div>
  <div class="card"><div class="tiles five"><div><span><i style="background:var(--amber)"></i>Cheques</span><b>${live.length}</b><small>${money(sum(live,l=>l.net))}</small></div><div><span>Uncollected</span><b>${u.length}</b><small>${money(sum(u,l=>l.net))}</small></div><div><span><i style="background:var(--blue)"></i>Direct deposit</span><b>${dd.length}</b><small>${money(sum(dd,l=>l.net))}</small></div><div><span><i style="background:var(--violet)"></i>Telepay</span><b>${tp.length}</b><small>${money(sum(tp,l=>l.net))}</small></div><div><span>Have a JIG ID</span><b>${paid.length?Math.round(wj/paid.length*100):0}%</b><small>${wj} of ${paid.length} paid</small></div></div>
   ${w.uploads.length>1||v.length?`<div class="wfoot">${w.uploads.length>1?`<span>${w.uploads.length} uploads: ${[...w.uploads].reverse().map(x=>`${esc(x.by)} ${when(x.at)}`).join(', ')}</span>`:''}${v.length?`<span>${v.length} voided: ${v.map(l=>`#${esc(l.chq)} ${esc(l.nm)} (${esc(l.vr||'void')})`).join(', ')}</span>`:''}</div>`:''}
  </div>
  <p class="note" style="margin-top:12px">To fix a mistake, upload the corrected sheet for the same week. Collected cheques never change.</p>`;
  const fb=$('#find');if(fb)fb.onclick=()=>{location.hash='counter'};
  const del=$('#del');if(del)del.onclick=()=>{const word='DELETE '+w.code;modal(`<h3>Delete week ${esc(w.code)}?</h3><p>This removes all ${w.lines.length} rows of this week: ${live.length} cheques worth ${money(sum(live,l=>l.net))}. It cannot be undone. The deletion is kept in the audit log.</p><p>Type <b class="mono">${esc(word)}</b> to confirm.</p><input class="inp" id="ty" autocomplete="off" style="margin-bottom:14px"><div class="mact"><button class="b sec" data-x>Cancel</button><button class="b red" id="ok" disabled>Delete week</button></div>`,()=>{$('#ty').focus();$('#ty').oninput=e=>$('#ok').disabled=e.target.value.trim().toUpperCase()!==word;$('#ok').onclick=async()=>{busyBtn('#ok',true);try{await call('payroll_delete_week',{p_week:w.dbId})}catch(e){closeModal();flash(e.message);return}await loadWeeks();closeModal();flash(`${w.code} deleted.`);location.hash='payroll'}})};
}
function stTag(l){return l.st==='uncollected'?'<span class="t a">Uncollected</span>':l.st==='void'?'<span class="t r">Void</span>':l.st==='collected'?'<span class="t g">Collected</span>':''}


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
