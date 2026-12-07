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
import { jsPDF } from 'jspdf';
import qrcode from 'qrcode-generator';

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
  dots: '<circle cx="5" cy="12" r="1.7" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.7" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.7" fill="currentColor" stroke="none"/>',
  pause: '<rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/>',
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
const DONE = 6;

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
  subscribeLive();
  Promise.all([reloadData(), loadCart()]).then(() => { if (me) { if (pendingCart) { const r = pendingCart; pendingCart = null; openSharedCart(r); } renderApp(); } }, e => flash('Could not load data: ' + e.message));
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
  const navOn = route.startsWith('week-') ? 'payroll' : route.startsWith('receipt-') ? 'receipts' : route;
  const nav = NAV.map(g => (g.g ? `<div class="grp">${g.g}</div>` : '') + g.items.filter(([, , , x]) => x !== 'super' || sup).map(([r, l, i, x]) =>
    `<a class="nav ${navOn === r ? 'on' : ''}" href="#${r}" data-r="${r}">${ic(i)}<span>${l}</span>${x === 'P2' ? '<span class="n">Phase 2</span>' : typeof x === 'number' && x > DONE ? `<span class="n">Step ${x}</span>` : ''}</a>`).join('')).join('');
  $('#root').innerHTML = `<div class="app" id="app">
   <aside class="side">${LOGO.replace('<i style="color:#fff">', '<i>')}${nav}
    <div class="me"><div class="a" style="background:${sup ? '#7A5AF8' : '#2B4058'}">${esc(initials(me.name))}</div><div>${esc(me.name)}<small>${sup ? 'Superadmin' : 'Admin'}</small></div><button id="lk" title="Lock the screen">Lock</button></div></aside>
   <div><div class="top"><button id="mn" aria-label="Menu">${ic('menu', 20)}</button><div><b>${esc(pageTitle())}</b><small>${esc(me.name)} · ${sup ? 'Superadmin' : 'Admin'}</small></div><button class="lockb" id="lk2">Lock</button></div>
   <main id="main"></main></div>
   <aside class="cartp" id="cart"></aside></div>
   <button class="cbar" id="cbar" hidden></button>
   <div class="csheet" id="csheet" hidden><div class="sheet"></div></div>`;
  $('#cbar').onclick = () => { sheetOpen = true; refreshCart(); };
  $('#csheet').onclick = e => { if (e.target.id === 'csheet') { sheetOpen = false; refreshCart(); } };
  $('#lk').onclick = $('#lk2').onclick = () => lockNow('');
  $('#mn').onclick = () => $('#app').classList.toggle('open');
  $('.side').onclick = e => { const a = e.target.closest('[data-r]'); if (a) $('#app').classList.remove('open'); };
  const P = { dashboard: pDash, staff: pStaff, payroll: pPayroll, counter: pCounter, receipts: pReceipts, returns: pReturns, reports: pReports, audit: pAudit, clients: pClients };
  if (!S.loaded && route !== 'staff' && route !== 'dashboard' && P[route] || (!S.loaded && /^(week|receipt)-/.test(route))) $('#main').innerHTML = '<div class="card ph"><h2>Loading…</h2></div>';
  else if (route.startsWith('week-')) pWeek(); else if (route.startsWith('receipt-')) pReceipt(); else (P[route] || pPlaceholder)();
  refreshCart();
}
function pageTitle() { if (route.startsWith('week-')) return 'Payroll week'; if (route.startsWith('receipt-')) return 'Receipt'; for (const g of NAV) for (const [r, l] of g.items) if (r === route) return l; return 'Dashboard'; }
async function lockNow(reason) {
  if (cartDirty) { clearTimeout(cartT); try { await pushCart(); } catch (e) {} }
  me = null; lockReason = reason; view = 'pin'; closeModal(); STAFF = []; DEVICES = []; S.weeks = []; S.loaded = false;
  unsubscribeLive(); stopCam(); HO = null; CART = []; sheetOpen = false; S.receipts = []; S.returns = []; S.recalls = []; S.audit = []; S.clients = { alias: {}, info: {} };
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
  <div class="card"><h2>What to try now</h2><ol class="tests" style="margin-top:10px">
   <li><b>Counter:</b> upload a week, then search a name, cheque no. or JIG ID. Tap a worker to put all their uncollected cheques in the cart.</li>
   <li><b>Shared cart:</b> "Share this cart" gives a link. Open it on your phone while signed in, and both screens show the same cart.</li>
   <li><b>Hand-over:</b> take the ID photo, tick "I checked the photo ID" and confirm. You get an R- receipt and PDF.</li>
   <li><b>Void, holds, returns, recalls, undo:</b> from the ⋯ on a worker card or the cart's Pickup/Void switch.</li>
   <li><b>Reports, Clients, Audit log:</b> client hours, merging spellings, and every money event.</li></ol></div></div>
  ${attentionHtml()}`;
  wireAttention();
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
const S = { loaded: false, weeks: [], receipts: [], returns: [], recalls: [], audit: [], clients: { alias: {}, info: {} } };
let pendingCart = null;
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
    ...(x.status ? { st: x.status } : {}), ...(x.void_reason ? { vr: x.void_reason, vt: Date.parse(x.void_at), vby: x.void_by } : {}),
    ...(x.rc ? { rc: x.rc } : {}), ...(x.col_by ? { by: x.col_by, byId: x.col_by_id, at: Date.parse(x.col_at) } : {}), ...(x.collector ? { col: x.collector } : {}),
    ...(x.hold ? { hold: fixAt(x.hold) } : {}), ...(x.hold_log && x.hold_log.length ? { holdLog: x.hold_log.map(fixAt) } : {}),
    ...(x.returned ? { returned: fixAt(x.returned) } : {}), ...(x.recalled ? { recalled: x.recalled, rcl: x.rcl } : {}) };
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
  await reloadData();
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
  const del=$('#del');if(del)del.onclick=()=>{const word='DELETE '+w.code;modal(`<h3>Delete week ${esc(w.code)}?</h3><p>This removes all ${w.lines.length} rows of this week: ${live.length} cheques worth ${money(sum(live,l=>l.net))}. It cannot be undone. The deletion is kept in the audit log.</p><p>Type <b class="mono">${esc(word)}</b> to confirm.</p><input class="inp" id="ty" autocomplete="off" style="margin-bottom:14px"><div class="mact"><button class="b sec" data-x>Cancel</button><button class="b red" id="ok" disabled>Delete week</button></div>`,()=>{$('#ty').focus();$('#ty').oninput=e=>$('#ok').disabled=e.target.value.trim().toUpperCase()!==word;$('#ok').onclick=async()=>{busyBtn('#ok',true);try{await call('payroll_delete_week',{p_week:w.dbId})}catch(e){closeModal();flash(e.message);return}await reloadData();closeModal();flash(`${w.code} deleted.`);location.hash='payroll'}})};
}
function stTag(l){return l.st==='uncollected'?'<span class="t a">Uncollected</span>':l.st==='void'?'<span class="t r">Void</span>':l.st==='collected'?'<span class="t g">Collected</span>':''}



/* ---------- steps 3-6: load everything else, live updates ---------- */
const ms = v => v == null ? v : (typeof v === 'number' ? v : Date.parse(v));
const fixAt = o => o && typeof o === 'object' ? { ...o, at: ms(o.at) } : o;
function download(name, blob) { const u = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000); }
async function reloadClients() {
  const [A, Ci] = await Promise.all([rows(sb.from('client_alias').select('raw,key')), rows(sb.from('client_info').select('key,name,freq'))]);
  const alias = {}, info = {}; for (const a of A) alias[a.raw] = a.key; for (const c of Ci) { info[c.key] = {}; if (c.name) info[c.key].name = c.name; if (c.freq) info[c.key].freq = c.freq; }
  S.clients = { alias, info };
}
let loadSeq = 0;
async function reloadData() {
  const seq = ++loadSeq;
  const [R, RT2, RC] = await Promise.all([
    allRows('receipts', '*', 'at'), rows(sb.from('returns').select('*').order('at')), rows(sb.from('recalls').select('*').order('at')),
    loadWeeks(), reloadClients(),
    rows(sb.from('audit_log').select('at,admin_id,admin_name,category,action,detail').order('at', { ascending: false }).limit(5000)).then(a => { S.audit = a.map(x => ({ t: ms(x.at), by: x.admin_name, byId: x.admin_id, cat: x.category, action: x.action, detail: x.detail })); }),
  ]);
  if (seq !== loadSeq) return;
  S.receipts = R.map(x => ({ code: x.code, kind: x.kind, at: ms(x.at), by: x.by_name, byId: x.by_id, cart: x.cart_ref, col: x.col, reason: x.reason, photos: x.photos || [], items: x.items || [], total: +x.total, skipped: x.skipped || [], device: x.device }));
  S.returns = RT2.map(x => ({ ...x, at: ms(x.at), by: x.by_name }));
  S.recalls = RC.map(x => ({ ...x, at: ms(x.at), by: x.by_name }));
}
// Live updates: another admin's change reloads data here (debounced) and keeps a shared cart in step.
let rtChan = null, rtT = null;
function subscribeLive() {
  if (rtChan) return;
  rtChan = sb.channel('jib-admin');
  for (const t of ['payroll_lines', 'payroll_weeks', 'receipts', 'returns', 'recalls', 'client_alias', 'client_info'])
    rtChan.on('postgres_changes', { event: '*', schema: 'public', table: t }, () => { clearTimeout(rtT); rtT = setTimeout(liveReload, 600); });
  rtChan.on('postgres_changes', { event: '*', schema: 'public', table: 'carts' }, p => { const r = (p.new && p.new.ref) || (p.old && p.old.ref); if (r === cartRef() && !cartDirty) loadCart().then(() => { if (me) refreshCart(); }); });
  rtChan.subscribe();
}
function unsubscribeLive() { if (rtChan) { sb.removeChannel(rtChan); rtChan = null; } }
async function liveReload() {
  if (!me) return;
  try { await reloadData(); } catch (e) { return; }
  if (!me) return;
  // Repaint only pages that show data, and never while a box is being typed in or a modal/hand-over is open.
  const busy = !$('#scrim').hidden || (HO && !HO.done) || (document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && route !== 'counter');
  if (busy) { refreshCart(); return; }
  if (route === 'counter' && typeof paintResults === 'function' && $('#q')) { paintResults(); refreshCart(); return; }
  if (['dashboard', 'payroll', 'receipts', 'returns', 'reports', 'audit', 'clients'].includes(route) || /^(week|receipt)-/.test(route)) renderApp(); else refreshCart();
}


/* ---------- step 3: search ---------- */
const F0={q:'',week:'',client:'',status:'uncollected',pay:'CHQ',old:false,ret:false,nojig:false,receipt:'',by:'',from:'',to:'',emp:''};
let F={...F0},moreOpen=false,grpShow=25,openGrp=new Set();
function nowD(){return new Date()}
function ageDays(w){const iso=w.payDate||w.weekEnding;if(!iso)return 0;const [y,m,d]=iso.split('-').map(Number);return Math.floor((nowD()-new Date(y,m-1,d))/864e5)}
function monthsOld(w){const iso=w.payDate||w.weekEnding;if(!iso)return 0;const [y,m,d]=iso.split('-').map(Number);const n=nowD();let mo=(n.getFullYear()-y)*12+(n.getMonth()+1-m);if(n.getDate()<d)mo--;return mo}
function allLines(){const out=[];for(const w of S.weeks)for(const l of w.lines)if(isPaid(l)||l.st)out.push({l,w});return out}
function grpKey(l){return l.jig?'J'+jigKey(l.jig):'N'+normName(l.nm)+'|'+normName(l.cl)+'|'+normName(l.emp)}
function phoneLike(q){const d=q.replace(/\D/g,'');return d.length>=7&&/^[\d\s()+.-]+$/.test(q)}
function statusOf(l){if(!l.st)return 'paid';if(l.hold&&l.st==='uncollected')return 'hold';return l.st}
function runSearch(){
  const q=F.q.trim().toLowerCase(),qd=q.replace(/\D/g,''),toks=q.split(/\s+/).filter(Boolean);
  let rows=allLines();
  rows=rows.filter(({l,w})=>{
    if(F.week&&w.id!==F.week)return false;
    if(F.client&&normName(l.cl)!==F.client)return false;
    if(F.pay&&F.pay!=='ALL'&&l.mode!==F.pay)return false;
    if(F.pay==='CHQ'||l.st){const s=statusOf(l);if(F.status&&F.status!=='any'){if(F.status==='returned'){if(!l.returned)return false}else if(F.status==='recalled'){if(!l.recalled)return false}else if(s!==F.status&&!(F.status==='uncollected'&&s==='hold'))return false}}
    if(F.old&&monthsOld(w)<5)return false;
    if(F.ret&&!l.returned)return false;
    if(F.nojig&&l.jig)return false;
    if(F.emp&&!String(l.emp).toLowerCase().includes(F.emp.trim().toLowerCase()))return false;
    if(F.receipt&&!String(l.rc||'').toLowerCase().includes(F.receipt.trim().toLowerCase()))return false;
    if(F.by&&l.by!==F.by)return false;
    if(F.from&&!(l.at&&isoDay(l.at)>=F.from))return false;
    if(F.to&&!(l.at&&isoDay(l.at)<=F.to))return false;
    if(!q)return true;
    const hay=[l.nm,l.ln,l.fn,l.cl].join(' ').toLowerCase();
    if(toks.every(t=>hay.includes(t)))return true;
    if(qd&&qd===q.replace(/[#\s]/g,'')&&(l.chq===qd||jigKey(l.jig)===qd.replace(/^0+/,'')))return true;
    if(String(l.emp).toLowerCase()===q)return true;
    return false;
  });
  const g=new Map();
  for(const x of rows){const k=grpKey(x.l);if(!g.has(k))g.set(k,{k,rows:[]});g.get(k).rows.push(x)}
  const score=G=>{if(!q)return 0;const l=G.rows[0].l;if(G.rows.some(r=>r.l.chq===qd))return 0;if(l.jig&&jigKey(l.jig)===qd.replace(/^0+/,''))return 1;if(normName(l.nm).toLowerCase().startsWith(q))return 2;return 3};
  const groups=[...g.values()].map(G=>{G.rows.sort(newestFirst);const last=G.rows[0];G.name=last.l.nm;G.jig=G.rows.map(r=>r.l.jig).find(Boolean)||'';G.emp=[...new Set(G.rows.map(r=>r.l.emp).filter(Boolean))].join(', ');G.clients=[...new Set(G.rows.map(r=>r.l.cl.trim()))];G.addable=G.rows.filter(r=>r.l.st==='uncollected'&&r.l.mode==='CHQ'&&!STALE(r.w)&&!needsOk(r.l));G.check=G.rows.filter(r=>r.l.st==='uncollected'&&r.l.mode==='CHQ'&&!STALE(r.w)&&needsOk(r.l));G.stale=G.rows.filter(r=>r.l.st==='uncollected'&&r.l.mode==='CHQ'&&STALE(r.w));G.total=sum(G.addable,r=>r.l.net);G.s=score(G);G.latest=last.w.weekEnding;return G});
  groups.sort((a,b)=>a.s-b.s||b.latest.localeCompare(a.latest)||a.name.localeCompare(b.name));
  return {rows,groups};
}
function isoDay(t){const d=new Date(t);return isoOf(d.getFullYear(),d.getMonth()+1,d.getDate())}
function fActive(){return Object.keys(F0).some(k=>k!=='q'&&F[k]!==F0[k])}

/* ---------- cart (shared through the database; this device remembers which cart is open) ---------- */
const CREF_KEY='jib.cartref.v1';
let CART=[];
let cartNote='',sheetOpen=false,cartT=null,cartDirty=false;
function rand(n,al='ABCDEFGHJKLMNPQRSTUVWXYZ23456789'){const a=new Uint32Array(n);crypto.getRandomValues(a);return [...a].map(x=>al[x%al.length]).join('')}
function saveCart(){cartDirty=true;clearTimeout(cartT);cartT=setTimeout(pushCart,250)}
async function pushCart(){if(!me)return;cartDirty=false;try{await call('cart_save',{p_ref:cartRef(),p_items:CART,p_mode:CMODE})}catch(e){flash('The cart could not be saved: '+e.message)}}
async function loadCart(){const ref=cartRef();try{const [c]=await rows(sb.from('carts').select('items,mode,closed_at').eq('ref',ref));
  if(c&&c.closed_at){newCartRef();CART=[];return}
  if(c&&!cartDirty){CART=Array.isArray(c.items)?c.items:[];if(c.mode)CMODE=c.mode}}catch(e){}}
const cid=(w,l)=>w.id+'|'+l.chq;
function findRef(id){const [wid,chq]=id.split('|');const w=S.weeks.find(x=>x.id===wid);if(!w)return null;const l=w.lines.find(x=>x.st&&x.chq===chq);return l?{w,l}:null}
function inCart(id){return CART.some(x=>x.id===id)}
function cartItems(){const out=[],gone=[];for(const x of CART){const r=findRef(x.id);if(r&&r.l.st==='uncollected'&&!STALE(r.w))out.push({...r,id:x.id});else gone.push(x)}
  if(gone.length){CART=CART.filter(x=>!gone.includes(x));saveCart();cartNote=`${gone.length} cheque${gone.length>1?'s were':' was'} removed because ${gone.length>1?'they are':'it is'} no longer uncollected.`}return out}
function addIds(ids,label){const nu=ids.filter(id=>!inCart(id));if(!nu.length)return;CART.push(...nu.map(id=>({id,t:Date.now()})));saveCart();lastAdd={ids:nu,label};refreshCart(true)}
function removeIds(ids){CART=CART.filter(x=>!ids.includes(x.id));saveCart();refreshCart()}
let lastAdd=null;
function newestFirst(a,b){return b.w.weekEnding.localeCompare(a.w.weekEnding)||((+a.l.chq||0)-(+b.l.chq||0))}
function cartGroups(items){items=[...items].sort(newestFirst);const m=new Map();for(const it of items){const k=grpKey(it.l);if(!m.has(k))m.set(k,{k,name:it.l.nm,jig:it.l.jig,items:[]});m.get(k).items.push(it)}return [...m.values()]}
const locOf=l=>{const c=String(l.co||'').trim();return c&&c!=='0'?c.toUpperCase():'N/A'};
function cartRef(){let r;try{r=localStorage.getItem(CREF_KEY)}catch(e){}if(!r||!/^C-[A-Z0-9]{4,8}$/.test(r)){r='C-'+rand(4);try{localStorage.setItem(CREF_KEY,r)}catch(e){}}return r}
function newCartRef(){try{localStorage.removeItem(CREF_KEY)}catch(e){}}
function openSharedCart(ref){try{localStorage.setItem(CREF_KEY,ref)}catch(e){}CART=[];cartDirty=false;loadCart().then(()=>{refreshCart();flash(`Cart ${ref} is open on this device too. Changes show on both.`)})}
const cartLink=()=>`${location.origin}/admin/#cart-${cartRef()}`;
function cartHtml(){
  const items=cartItems(),G=cartGroups(items),tot=sum(items,x=>x.l.net);
  const close=sheetOpen?'<button class="cx" data-close aria-label="Close">✕</button>':'';
  if(HO&&HO.done){const d=doneHtml(close);if(d)return d}
  if(HO&&!HO.done){if(items.length)return handHtml(items,G,tot,close);HO=null}
  if(!items.length)return `<div class="ch"><div class="cico">${ic('rec',20)}</div><div class="cht"><b>Cart</b><small>Empty</small></div>${close}</div>
   <div class="cempty"><b>Nothing in the cart</b><p>Find a worker and tap their card. All their uncollected cheques come in at once.</p>${cartNote?`<p class="cnote">${esc(cartNote)}</p>`:''}</div>${lastReceiptHtml()}`;
  return `<div class="ch"><div class="cico on">${ic('rec',20)}<em>${items.length}</em></div><div class="cht"><b>Cart <span class="mono ref">${esc(cartRef())}</span></b><small>${G.length} worker${G.length>1?'s':''} · ${items.length} cheque${items.length>1?'s':''}</small></div>${close}</div>
  <div class="cmode"><button class="${CMODE==='pickup'?'on':''}" data-cm="pickup">Pickup</button><button class="${CMODE==='void'?'on v':''}" data-cm="void">Void</button></div>
  <div class="cbody">${cartNote?`<p class="cnote">${esc(cartNote)}</p>`:''}${G.map(g=>`<div class="cg"><div class="cgh"><div class="cgn"><b>${esc(g.name)}</b><small>${g.jig?'JIG '+esc(g.jig):'No JIG ID'} · ${g.items.length>1?`${g.items.length} cheques · <b class="mono">${money(sum(g.items,x=>x.l.net))}</b>`:'1 cheque'}</small></div><button class="xb" data-rmg="${esc(g.items.map(x=>x.id).join(','))}" aria-label="Remove ${esc(g.name)}">✕</button></div>
   ${g.items.map(x=>`<div class="ci"><span class="wk">${esc(x.w.code)}</span><span class="mono cn">#${esc(x.l.chq)}</span><span class="loc ${needsOk(x.l)?'w':''}" title="${esc(x.l.cl.trim())}">${esc(locOf(x.l))}${needsOk(x.l)?' · '+esc(needsOk(x.l).t):''}</span><b class="mono">${money(x.l.net)}</b><button class="xb" data-rm="${esc(x.id)}" aria-label="Remove">✕</button></div>`).join('')}</div>`).join('')}</div>
  <div class="cf"><div class="cft"><span>Total</span><b class="mono">${money(tot)}</b></div>
   ${CMODE==='void'?`<button class="b red go" id="chand">Void ${items.length} cheque${items.length>1?'s':''} · ${money(tot)}</button>`:`<button class="b pri go" id="chand">Hand over · ${money(tot)}</button>`}
   <div class="cfb4"><button class="b sec" id="cpdf" title="Export a draft PDF">${ic('doc',16)}<span>PDF</span></button><button class="b sec" id="chold" title="Hold every cheque in the cart">${ic('pause',16)}<span>Hold</span></button><button class="b sec" id="crecall" title="Recall every cheque in the cart">${ic('ret',16)}<span>Recall</span></button><button class="b sec" id="cclr" title="Empty the cart">✕<span>Clear</span></button></div><button class="lnk cshare" id="cshare">Share this cart with another admin</button></div>`;
}
function refreshCart(pulse){
  const items=cartItems(),tot=sum(items,x=>x.l.net);
  const p=$('#cart');if(p)p.innerHTML=cartHtml();
  const sh=$('#csheet');if(sh){sh.hidden=!sheetOpen;if(sheetOpen)sh.querySelector('.sheet').innerHTML=cartHtml()}
  const b=$('#cbar');if(b){b.hidden=!items.length;b.innerHTML=`<span class="cico on">${ic('rec',18)}<em>${items.length}</em></span><span><b class="mono">${money(tot)}</b><small>${cartGroups(items).length} worker${cartGroups(items).length>1?'s':''} · tap to view</small></span><span class="go2">Cart ›</span>`;if(pulse){b.classList.remove('pulse');void b.offsetWidth;b.classList.add('pulse')}}
  document.body.classList.toggle('sheet-open',sheetOpen);
  wireCart();
  if(route==='counter'&&$('#res'))paintResults();
  cartNote='';
}
function wireCart(){
  document.querySelectorAll('[data-rm]').forEach(b=>b.onclick=e=>{e.stopPropagation();removeIds([b.dataset.rm])});
  document.querySelectorAll('[data-rmg]').forEach(b=>b.onclick=e=>{e.stopPropagation();removeIds(b.dataset.rmg.split(','))});
  document.querySelectorAll('#cclr').forEach(b=>b.onclick=()=>{const n=CART.length;const old=[...CART];CART=[];saveCart();newCartRef();refreshCart();toastUndo(`Cart cleared (${n}).`,()=>{CART=old;saveCart();refreshCart()})});
  document.querySelectorAll('#cpdf').forEach(b=>b.onclick=exportCartPdf);
  document.querySelectorAll('#cshare').forEach(b=>b.onclick=async()=>{const u=cartLink();try{await navigator.clipboard.writeText(u);flash('Link copied. Signed-in admins who open it see this cart.')}catch(e){modal(`<h3>Share this cart</h3><p>Send this link to another admin. It only opens for signed-in admins.</p><input class="inp mono" value="${esc(u)}" readonly onfocus="this.select()"><div class="mact" style="margin-top:14px"><button class="b sec" data-x>Close</button></div>`)}});
  document.querySelectorAll('#chold').forEach(b=>b.onclick=()=>holdModal(cartItems().map(x=>x.id)));
  document.querySelectorAll('#crecall').forEach(b=>b.onclick=()=>recallModal(cartItems().map(x=>x.id)));
  wireHand();
  document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>{sheetOpen=false;refreshCart()});
}
function toastUndo(text,undo){const el=$('#toast');el.innerHTML=`<span>${esc(text)}</span><button id="undo" style="color:#7FE3BD;font-weight:700">Undo</button>`;el.hidden=false;clearTimeout(flashT);flashT=setTimeout(hideToast,5000);$('#undo').onclick=()=>{undo();hideToast()}}


/* ---------- photos: private storage bucket, shown through short-lived signed links ---------- */
async function putPhoto(path,blob){const {error}=await sb.storage.from('photos').upload(path,blob,{contentType:'image/jpeg',upsert:false});if(error)throw new Error('Photo upload failed: '+error.message)}
const PURL=new Map();
async function photoUrl(path){const c=PURL.get(path);if(c&&c.exp>Date.now())return c.u;const {data,error}=await sb.storage.from('photos').createSignedUrl(path,600);if(error||!data)return null;PURL.set(path,{u:data.signedUrl,exp:Date.now()+540000});return data.signedUrl}
const blobUrl=b=>new Promise((res,rej)=>{const f=new FileReader();f.onload=()=>res(f.result);f.onerror=rej;f.readAsDataURL(b)});
async function loadImg(blob){if(window.createImageBitmap)try{return await createImageBitmap(blob)}catch(e){}return new Promise(async(res,rej)=>{const im=new Image();im.onload=()=>res(im);im.onerror=rej;im.src=await blobUrl(blob)})}
function shrink(src,max=1280,stamp){const w=src.videoWidth||src.width,h=src.videoHeight||src.height,s=Math.min(1,max/Math.max(w,h));const c=document.createElement('canvas');c.width=Math.round(w*s);c.height=Math.round(h*s);const x=c.getContext('2d');x.drawImage(src,0,0,c.width,c.height);if(stamp)stampOn(x,c.width,c.height,stamp);return new Promise(r=>c.toBlob(r,'image/jpeg',.78))}
function stampOn(x,w,h,lines){const fs=Math.max(13,Math.round(w/46)),bh=Math.round(fs*3);x.fillStyle='rgba(0,0,0,.64)';x.fillRect(0,h-bh,w,bh);x.fillStyle='#fff';x.textBaseline='middle';x.font=`700 ${fs}px Inter,system-ui,sans-serif`;x.fillText(lines[0],fs*.8,h-bh+fs*1,w-fs*1.6);x.font=`500 ${Math.round(fs*.88)}px Inter,system-ui,sans-serif`;x.fillText(lines[1],fs*.8,h-bh+fs*2.1,w-fs*1.6)}

/* ---------- step 4: hand-over ---------- */
let HO=null,confirming=false,camStream=null;
const RCPT_URL=c=>'https://jobsinbrantford.netlify.app/r/'+c;
function fmtPhone(p){const d=String(p||'').replace(/\D/g,'').replace(/^1(?=\d{10}$)/,'');return d.length===10?`(${d.slice(0,3)}) ${d.slice(3,6)}-${d.slice(6)}`:String(p||'').trim()}
function phoneOk(p){const d=String(p||'').replace(/\D/g,'');return d.length===10||(d.length===11&&d[0]==='1')}
function startHand(){const G=cartGroups(cartItems());if(!G.length)return;if(CMODE==='void'){HO={kind:'void',reason:'',note:'',idok:false,ph:{}};refreshCart();return}HO={kind:'pickup',who:G.length===1?G[0].k:null,name:G.length===1?G[0].name:'',phone:'',idok:false,ph:{}};refreshCart();setTimeout(()=>{const v=[...document.querySelectorAll('[data-ho="phone"]')].find(e=>e.offsetParent);if(v&&matchMedia('(min-width:861px)').matches)v.focus()},50)}
function hoSlots(G){return HO.kind==='void'?[{k:'void',label:'Photo of the voided cheques'}]:pickSlots(G)}
function hoMissing(G){if(HO.kind!=='void')return pickMissing(G);const m=[];if(!HO.reason)m.push('reason');else if(HO.reason==='Other'&&!HO.note.trim())m.push('a note');if(!HO.ph.void)m.push('photo');if(!HO.idok)m.push('the VOID tick');return m}
function handHtml(i,G,t,c){return HO.kind==='void'?voidHtml(i,G,t,c):pickHtml(i,G,t,c)}
function pickSlots(G){const s=[],w=G.find(g=>g.k===HO.who);
  s.push({k:'col',label:w?`${w.name}'s photo ID`:"Collector's photo ID",sub:w?'Collecting their own cheques':'The person at the counter'});
  for(const g of G)if(g.k!==HO.who)s.push({k:'w:'+g.k,label:`${g.name}'s photo ID`,sub:'Collecting for them. A picture on a phone is fine.'});
  return s}
function pickMissing(G){const m=[];if(!HO.who)return ['who is collecting'];if(!HO.name.trim())m.push('name');if(!phoneOk(HO.phone))m.push('phone number');const n=hoSlots(G).filter(s=>!HO.ph[s.k]).length;if(n)m.push(n>1?n+' ID photos':'ID photo');if(!HO.idok)m.push('the ID check tick');return m}
function pickHtml(items,G,tot,close){
  const own=k=>k===HO.who,miss=hoMissing(G),forOthers=G.some(g=>!own(g.k));
  return `<div class="ch"><button class="cx bk" data-hoback aria-label="Back to cart">${ic('back',16)}</button><div class="cht"><b>Hand over</b><small>${items.length} cheque${items.length>1?'s':''} · ${money(tot)} · ${esc(cartRef())}</small></div>${close}</div>
  <div class="cbody ho">
   <div class="hos"><i>1</i>Who is collecting?</div>
   <div class="whos">${G.map(g=>`<button class="whob ${HO.who===g.k?'on':''}" data-who="${esc(g.k)}">${esc(g.name)}<small>The worker</small></button>`).join('')}<button class="whob ${HO.who==='other'?'on':''}" data-who="other">Someone else<small>Collecting for ${G.length>1?'them':'the worker'}</small></button></div>
   ${HO.who?`<div class="hf"><div><label>Collector's full name</label><input class="inp" data-ho="name" value="${esc(HO.name)}" autocomplete="off" placeholder="As on their photo ID"></div>
    <div><label>Phone number</label><input class="inp" data-ho="phone" type="tel" inputmode="tel" value="${esc(HO.phone)}" autocomplete="off" placeholder="(519) 555-0123"></div></div>
   <div class="hos"><i>2</i>Photo ID</div>
   <div class="phs">${hoSlots(G).map(s=>{const p=HO.ph[s.k];return `<div class="ph1 ${p?'ok':''}">${p?`<img src="${p.url}" alt="">`:`<span class="pi">${ic('id',18)}</span>`}<div><b>${esc(s.label)}</b><small>${p?'✓ Photo taken':esc(s.sub)}</small></div><button class="b ${p?'sec':'pri'}" data-snap="${esc(s.k)}" data-lbl="${esc(s.label)}">${p?'Retake':'Take photo'}</button></div>`}).join('')}</div>
   <label class="chk"><input type="checkbox" data-ho="idok" ${HO.idok?'checked':''}><span>I checked ${forOthers&&G.length>0&&hoSlots(G).length>1?'each photo ID':'the photo ID'} against the person at the counter</span></label>
   <div class="hos"><i>3</i>Cheques</div>
   <div class="hsum">${G.map(g=>`<div><span><b>${esc(g.name)}</b><em class="t ${own(g.k)?'g':'b'}">${own(g.k)?'Own cheques':'Collecting for'}</em></span><span class="mono">${g.items.length} · ${money(sum(g.items,x=>x.l.net))}</span></div>`).join('')}</div>`
   :`<p class="note">Tap the worker if they are collecting their own cheques. Tap Someone else for anyone collecting on their behalf.</p>`}
  </div>
  <div class="cf"><p class="hmiss" data-hmiss>${miss.length?'Still needed: '+esc(miss.join(', ')):'Ready. Each cheque is checked again when you confirm.'}</p><button class="b pri go" data-hoconfirm ${miss.length?'disabled':''}>Confirm pickup · ${money(tot)}</button></div>`;
}
function doneHtml(close){
  const r=(S.receipts||[]).find(x=>x.code===HO.done);if(!r){HO=null;return null}
  const sk=r.skipped||[];
  return `<div class="ch"><div class="cico on">${ic('rec',20)}</div><div class="cht"><b>${isVoid(r)?'Void confirmed':'Pickup confirmed'}</b><small>${esc(r.code)} · ${when(r.at)}</small></div>${close}</div>
  <div class="cbody"><div class="hdone"><div class="big ${isVoid(r)?'red':''}">✓</div><b class="mono">${esc(r.code)}</b><p>${r.items.length} cheque${r.items.length>1?'s':''} · <b class="mono">${money(r.total)}</b><br>${isVoid(r)?'voided · '+esc(r.reason):'handed to '+esc(C_(r).name)}</p>
   ${sk.length?`<p class="cnote">${sk.length} cheque${sk.length>1?'s were':' was'} not handed out (#${esc(sk.join(', #'))}): already collected or changed before you confirmed.</p>`:''}</div></div>
  <div class="cf"><button class="b pri go" data-rpdf="${esc(r.code)}">${ic('doc',16)} Receipt PDF</button><div class="cfb2"><a class="b sec" href="#receipt-${esc(r.code)}" data-rview>View receipt</a><button class="b sec" data-hodone>Next pickup</button></div></div>`;
}
function lastReceiptHtml(){const r=(S.receipts||[]).slice(-1)[0];if(!r)return '';
  return `<div class="clast"><small>Last receipt · ${when(r.at)}</small><div><b class="mono">${esc(r.code)}</b><span>${isVoid(r)?'Void · '+esc(r.reason):esc(C_(r).name)}</span><b class="mono">${money(r.total)}</b></div><div class="cfb2 two"><button class="b sec" data-rpdf="${esc(r.code)}">${ic('doc',16)} PDF again</button><a class="b sec" href="#receipt-${esc(r.code)}" data-rview>View</a></div></div>`}
function hoUpdate(){if(!HO||HO.done)return;const G=cartGroups(cartItems()),m=hoMissing(G);
  document.querySelectorAll('[data-hmiss]').forEach(e=>e.textContent=m.length?'Still needed: '+m.join(', '):HO.kind==='void'?'Ready. A V- receipt is made when you confirm.':'Ready. Each cheque is checked again when you confirm.');
  document.querySelectorAll('[data-hoconfirm]').forEach(b=>b.disabled=!!m.length)}
function wireHand(){
  document.querySelectorAll('#chand').forEach(b=>b.onclick=startHand);
  document.querySelectorAll('[data-hoback]').forEach(b=>b.onclick=()=>{HO=null;refreshCart()});
  document.querySelectorAll('[data-cm]').forEach(b=>b.onclick=()=>{setCmode(b.dataset.cm);refreshCart()});
  document.querySelectorAll('[data-vr]').forEach(b=>b.onclick=()=>{if(!HO)return;HO.reason=b.dataset.vr;refreshCart()});
  document.querySelectorAll('[data-who]').forEach(b=>b.onclick=()=>{const k=b.dataset.who;if(!HO||HO.who===k)return;const G=cartGroups(cartItems()),g=G.find(x=>x.k===k),was=G.some(x=>x.k===HO.who);
    if(g)HO.name=g.name;else if(was)HO.name='';HO.who=k;delete HO.ph.col;delete HO.ph['w:'+k];HO.idok=false;refreshCart();
    if(!g)setTimeout(()=>{const v=[...document.querySelectorAll('[data-ho="name"]')].find(e=>e.offsetParent);v&&v.focus()},30)});
  document.querySelectorAll('[data-ho]').forEach(i=>{const k=i.dataset.ho;
    if(k==='idok')i.onchange=()=>{HO.idok=i.checked;hoUpdate()};
    else{i.oninput=()=>{HO[k]=i.value;hoUpdate()};if(k==='phone')i.onblur=()=>{if(phoneOk(i.value)){i.value=fmtPhone(i.value);HO.phone=i.value}}}});
  document.querySelectorAll('[data-snap]').forEach(b=>b.onclick=()=>takePhoto(b.dataset.snap,b.dataset.lbl));
  document.querySelectorAll('[data-hoconfirm]').forEach(b=>b.onclick=confirmPickup);
  document.querySelectorAll('[data-hodone]').forEach(b=>b.onclick=()=>{HO=null;sheetOpen=false;refreshCart();if(route==='counter'){const q=$('#q');if(q){q.value='';q.oninput();if(matchMedia('(min-width:861px)').matches)q.focus()}}});
  document.querySelectorAll('[data-rview]').forEach(b=>b.onclick=()=>{if(HO&&HO.done)HO=null;sheetOpen=false});
  document.querySelectorAll('[data-rpdf]').forEach(b=>b.onclick=()=>receiptPdf(b.dataset.rpdf));
}

function stopCam(){if(camStream){camStream.getTracks().forEach(t=>t.stop());camStream=null}}
async function setPhoto(k,blob){if(!HO||!blob)return;HO.ph[k]={blob,url:await blobUrl(blob)};refreshCart()}

async function confirmPickup(){
  if(confirming||!HO||HO.done)return;
  const G=cartGroups(cartItems());if(hoMissing(G).length)return;
  confirming=true;document.querySelectorAll('[data-hoconfirm]').forEach(b=>{b.disabled=true;b.textContent='Saving…'});
  try{
    const items=cartItems();if(!items.length){HO=null;refreshCart();return}
    const isV=HO.kind==='void',why=isV?HO.reason+(HO.note.trim()?': '+HO.note.trim():''):'';const code=(isV?'V-':'R-')+rand(6);
    const tt=new Date().toLocaleString('en-CA',{dateStyle:'medium',timeStyle:'short'}),name=isV?'':HO.name.trim().replace(/\s+/g,' '),phone=isV?'':fmtPhone(HO.phone);
    const photos=[];
    for(const [i,s] of hoSlots(G).entries()){const blob=await shrink(await loadImg(HO.ph[s.k].blob),1280,[`${code} · ${tt}`,isV?`VOID by ${me.name} · ${why}`:`Distributed by ${me.name} · Collector ${name}`]);const path=`${code}/${i+1}.jpg`;await putPhoto(path,blob);photos.push({id:path,label:s.label})}
    const r=await call('handover_confirm',{p:{code,kind:isV?'void':'pickup',line_ids:items.map(x=>x.l.id),col:isV?null:{name,phone,isWorker:HO.who!=='other'},who:HO.who||'other',reason:why,photos,cart_ref:cartRef(),device:D.label||''}});
    if(!r.code){HO=null;CART=[];newCartRef();await reloadData();refreshCart();flash('None of these cheques can be handed out now. They were collected or changed first.');return}
    if(isV)setCmode('pickup');
    CART=[];newCartRef();HO={done:r.code};
    await reloadData();refreshCart();
    if(route==='counter'&&$('#res'))paintResults();
  }catch(e){console.error(e);flash('Not saved: '+e.message+' Nothing was handed out.');await reloadData().catch(()=>{});refreshCart()}
  finally{confirming=false}
}

/* ---------- receipts PDF: the old receipt layout ---------- */
function drawQr(doc,text,x,y,size){const q=qrcode(0,'M');q.addData(text);q.make();const n=q.getModuleCount(),c=size/n;doc.setFillColor(0,0,0);for(let r=0;r<n;r++)for(let k=0;k<n;k++)if(q.isDark(r,k))doc.rect(x+k*c,y+r*c,c+.15,c+.15,'F');return true}
async function exportCartPdf(){const items=cartItems();if(!items.length)return;
  const rows=[...items].sort(newestFirst).map(({w,l})=>({code:w.code,chq:l.chq,co:locOf(l),nm:l.nm,emp:l.emp,rate:l.rate,hrs:l.hrs,net:l.net}));
  await makePdf({draft:true,ref:cartRef(),rows,at:Date.now()},`JIB cart ${cartRef()} DRAFT ${isoDay(Date.now())}.pdf`,'Draft cart PDF saved.')}
async function receiptPdf(code){const r=(S.receipts||[]).find(x=>x.code===code);if(!r)return;
  await makePdf({draft:false,ref:r.code,rows:r.items.filter(x=>!x.undone),at:r.at,rec:r},`JIB receipt ${r.code} ${isoDay(r.at)}.pdf`,'Receipt PDF saved.')}
async function makePdf(o,filename,okMsg){
  const {draft,ref,rows,rec}=o,tot=sum(rows,x=>x.net),at=new Date(o.at),stamp=at.toLocaleString('en-CA',{dateStyle:'medium',timeStyle:'short'});
  const doc=new jsPDF({unit:'pt',format:'letter'});
  const W=612,M=40,R=W-M,ink=[17,17,17],mute=[130,130,130],line=[220,220,220];
  const C={n:M+4,chq:M+24,wk:M+82,loc:M+136,nm:M+196,rate:R-150,hrs:R-88,net:R-4};
  let y=0,page=1;
  const watermark=()=>{if(!draft)return;doc.saveGraphicsState();doc.setGState(new doc.GState({opacity:.08}));doc.setFont('helvetica','bold');doc.setFontSize(60);doc.setTextColor(229,72,77);doc.text('NOT YET COLLECTED',W/2,440,{align:'center',angle:30});doc.restoreGraphicsState()};
  const head=()=>{watermark();
    doc.setTextColor(...ink);doc.setFont('helvetica','bold');doc.setFontSize(17);doc.text('Cheque Distribution Receipt',M,50);
    if(draft){doc.setFillColor(253,236,236);doc.roundedRect(R-150,34,150,24,5,5,'F');doc.setTextColor(180,38,43);doc.setFontSize(9.5);doc.text('DRAFT · NOT YET COLLECTED',R-75,49,{align:'center'})}
    else if(isVoid(rec)){doc.setFillColor(253,236,236);doc.roundedRect(R-90,34,90,24,5,5,'F');doc.setTextColor(180,38,43);doc.setFontSize(9.5);doc.text('VOIDED',R-45,49,{align:'center'})}
    else{doc.setFillColor(230,245,239);doc.roundedRect(R-120,34,120,24,5,5,'F');doc.setTextColor(11,107,78);doc.setFontSize(9.5);doc.text('PICKUP CONFIRMED',R-60,49,{align:'center'})}
    doc.setFont('helvetica','normal');doc.setFontSize(9);doc.setTextColor(...mute);
    doc.text('Apex Personnel Inc. · JobsInBrantford · Brantford office',M,66);
    doc.text(draft?`Cart summary ${ref} · exported by ${me.name} · ${stamp}`:`${isVoid(rec)?'Void receipt':'Receipt'} ${ref} · ${stamp}`,M,79);
    y=96;doc.setDrawColor(...line);doc.setLineWidth(.8);doc.line(M,y,R,y);y+=16;
    doc.setFont('helvetica','bold');doc.setFontSize(7.5);doc.setTextColor(60,60,60);
    [['#',C.n],['CHQ NO.',C.chq],['WEEK',C.wk],['LOCATION',C.loc],['NAME',C.nm]].forEach(([t,x])=>doc.text(t,x,y));
    [['RATE',C.rate],['HOURS',C.hrs],['NET PAY',C.net]].forEach(([t,x])=>doc.text(t,x,y,{align:'right'}));
    y+=6;doc.setDrawColor(60,60,60);doc.setLineWidth(1);doc.line(M,y,R,y);doc.setLineWidth(.6);y+=16};
  const foot=()=>{doc.setFont('helvetica','normal');doc.setFontSize(7.5);doc.setTextColor(...mute);doc.text(`Apex Personnel · Cheque Distribution Receipt · ${draft?'DRAFT ':''}${ref} · page ${page}`,W/2,770,{align:'center'})};
  const need=h=>{if(y+h>735){foot();doc.addPage();page++;head()}};
  const fit=(t,w)=>{let s=String(t);while(doc.getTextWidth(s)>w&&s.length>1)s=s.slice(0,-2)+'…';return s};
  head();
  rows.forEach((l,i)=>{need(30);
    doc.setFont('helvetica','normal');doc.setFontSize(8.5);doc.setTextColor(...mute);doc.text(String(i+1),C.n,y);
    doc.setFont('courier','bold');doc.setFontSize(10);doc.setTextColor(...ink);doc.text(String(l.chq),C.chq,y);
    doc.setFont('helvetica','normal');doc.setFontSize(9);doc.text(String(l.code),C.wk,y);
    doc.setFont('helvetica','bold');doc.text(String(l.co||'N/A'),C.loc,y);
    doc.setFont('helvetica','normal');doc.text(fit(l.nm,C.rate-C.nm-60),C.nm,y);
    doc.setFont('courier','normal');doc.setFontSize(8);doc.setTextColor(...mute);doc.text(l.emp?'Emp '+l.emp:'',C.nm,y+10);
    doc.setFontSize(9);doc.text(l.rate?money(l.rate):'—',C.rate,y,{align:'right'});doc.text(l.hrs?(+l.hrs).toFixed(1):'—',C.hrs,y,{align:'right'});
    doc.setFont('courier','bold');doc.setFontSize(10);doc.setTextColor(...ink);doc.text(money(l.net),C.net,y,{align:'right'});
    y+=17;doc.setDrawColor(...line);doc.line(M,y,R,y);y+=14});
  need(draft?150:200);y-=8;doc.setDrawColor(40,40,40);doc.setLineWidth(1.4);doc.line(M,y,R,y);doc.setLineWidth(.6);y+=18;
  doc.setFont('helvetica','bold');doc.setFontSize(10.5);doc.setTextColor(...ink);doc.text(`Total: ${rows.length} cheque${rows.length>1?'s':''}`,M+4,y);
  doc.setFont('courier','bold');doc.setFontSize(12);doc.text(money(tot),C.net,y,{align:'right'});y+=40;
  const sR=draft?R:R-120;
  const sig=(k,v,muted,extra)=>{doc.setFont('helvetica','normal');doc.setFontSize(8.5);doc.setTextColor(...mute);doc.text(k,M,y);doc.setFont('helvetica',muted?'normal':'bold');doc.setFontSize(12);doc.setTextColor(...(muted?mute:ink));const vv=fit(v,sR-M-96-(extra?doc.getTextWidth(extra)+8:0));doc.text(vv,M+90,y);if(extra){const x2=M+90+doc.getTextWidth(vv)+10;doc.setFont('helvetica','normal');doc.setFontSize(10);doc.setTextColor(...mute);doc.text(extra,x2,y)}y+=6;doc.setDrawColor(...line);doc.line(M+90,y,sR,y);y+=26};
  if(draft){
    sig('Distributed by:','Not handed out yet',true);sig('Received by:','',true);sig('Date / Time:','Draft only. Pickup not confirmed.',true);
    doc.setFont('helvetica','normal');doc.setFontSize(8);doc.setTextColor(...mute);doc.text(`Ref: ${ref} (draft cart). The real receipt gets an R- number and a QR code when the pickup is confirmed.`,M,y);
  }else{
    const y0=y-14,others=[...new Set(rows.filter(x=>!x.own).map(x=>x.nm))];
    if(isVoid(rec)){sig('Voided by:',rec.by);sig('Reason:',rec.reason);sig('Photo:','Cheques with VOID written across, on file')}
    else{sig('Distributed by:',rec.by);
    sig('Received by:',C_(rec).name,false,C_(rec).phone);
    if(others.length)sig('Collecting for:',others.join(', '));
    sig('Photo ID:',`Checked · ${rec.photos.length} photo${rec.photos.length>1?'s':''} on file`)}
    sig('Date / Time:',stamp);
    if(drawQr(doc,RCPT_URL(ref),R-100,y0,96)){doc.setFont('helvetica','normal');doc.setFontSize(7.5);doc.setTextColor(...mute);doc.text('Scan for a digital copy',R-52,y0+108,{align:'center'})}
    doc.setFont('helvetica','normal');doc.setFontSize(8.5);doc.setTextColor(...ink);doc.text(`Ref: ${ref}`,M,y);doc.setTextColor(...mute);doc.text(`  ·  cart ${rec.cart}${rec.items.some(x=>x.undone)?'  ·  undone cheques are left off':''}${rec.skipped&&rec.skipped.length?`  ·  ${rec.skipped.length} cheque${rec.skipped.length>1?'s':''} in the cart were not handed out and are not listed`:''}`,M+doc.getTextWidth(`Ref: ${ref}`),y);
  }
  foot();
  download(filename,doc.output('blob'));flash(okMsg)
}

/* ---------- Receipts page ---------- */
let RQ='',RD='all';
function rcptMatch(r,q){if(!q)return true;const qq=q.toLowerCase(),qd=q.replace(/\D/g,'');
  if(r.code.toLowerCase().includes(qq.replace(/^r-?/,'r-'))||r.code.replace('-','').toLowerCase().includes(qq.replace('-','')))return true;
  if(qd.length>=4&&String(C_(r).phone).replace(/\D/g,'').includes(qd))return true;
  const toks=qq.split(/\s+/).filter(Boolean),hay=[C_(r).name,r.reason||'',r.by,...r.items.map(x=>x.nm+' '+x.cl)].join(' ').toLowerCase();
  if(toks.every(t=>hay.includes(t)))return true;
  if(qd&&r.items.some(x=>x.chq===qd||jigKey(x.jig)===qd.replace(/^0+/,'')))return true;
  return false}
function pReceipts(){
  $('#main').innerHTML=`<div class="bar"><h1>Receipts</h1></div>
  <div class="srow"><div class="sbox big"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg><input id="rq" placeholder="R- number, collector, phone, worker or cheque #" value="${esc(RQ)}" autocomplete="off" spellcheck="false"></div></div>
  <div class="frow" style="margin:0 0 12px">${[['today','Today'],['7','Last 7 days'],['all','All']].map(([v,l])=>`<button class="fchip ${RD===v?'on':''}" data-rd="${v}">${l}</button>`).join('')}</div>
  <div id="rres"></div>`;
  const paint=()=>{
    const all=S.receipts||[],now=Date.now(),today=isoDay(now),wk=isoDay(now-6*864e5);
    const L=all.filter(r=>(RD==='all'||isoDay(r.at)>=(RD==='today'?today:wk))&&rcptMatch(r,RQ.trim())).sort((a,b)=>b.at-a.at);
    if(!all.length){$('#rres').innerHTML=`<div class="card ph"><div class="ic">${ic('rec',28)}</div><h2>No receipts yet</h2><p>Every confirmed pickup gets an R- receipt here. Put cheques in the cart, tap Hand over, then Confirm pickup.</p></div>`;return}
    if(!L.length){$('#rres').innerHTML=`<div class="ready"><b>No receipts match</b><p>Try another search${RD!=='all'?', or pick All':''}.</p></div>`;return}
    const days=new Map();for(const r of L){const d=isoDay(r.at);if(!days.has(d))days.set(d,[]);days.get(d).push(r)}
    $('#rres').innerHTML=[...days].map(([d,rs])=>`<div class="rday"><span>${d===today?'Today':niceDate(d,{weekday:'short',month:'short',day:'numeric'})}</span><span>${rs.length} receipt${rs.length>1?'s':''} · ${sum(rs,r=>r.items.length)} cheques · <b class="mono">${money(sum(rs,r=>r.total))}</b></span></div><div class="card rlist">${rs.map(rcptRow).join('')}</div>`).join('');
  };
  paint();
  const q=$('#rq');q.oninput=()=>{RQ=q.value;paint()};if(matchMedia('(min-width:861px)').matches)q.focus();
  $('#main').querySelectorAll('[data-rd]').forEach(b=>b.onclick=()=>{RD=b.dataset.rd;pReceipts()});
}
/* ---------- step 5: cheque rules ---------- */
const STALE=w=>monthsOld(w)>=6;
function needsOk(l){if(l.st!=='uncollected')return null;if(l.hold)return {t:'On hold',r:l.hold.reason,by:l.hold.by,at:l.hold.at};if(l.returned)return {t:'Returned',r:l.returned.reason+(l.returned.note?': '+l.returned.note:''),by:l.returned.by,at:l.returned.at};return null}
const C_=r=>r.col||{name:'',phone:'',isWorker:false};
const isVoid=r=>r.kind==='void';
let CMODE='pickup';try{CMODE=localStorage.getItem('jib.proto.cmode')||'pickup'}catch(e){}
function setCmode(m){CMODE=m;try{localStorage.setItem('jib.proto.cmode',m)}catch(e){}}
function chequeState(w,l){
  if(l.st==='uncollected'){if(STALE(w))return '<span class="t r">6+ months</span> Ask payroll to reissue';const n=needsOk(l);if(n)return `<span class="t a">${esc(n.t)}</span> ${esc(n.r)} · ${esc(n.by)}`;return `<span class="t a">Uncollected</span>${monthsOld(w)>=5?' <span class="t a">5+ months</span>':''}`}
  if(l.st==='collected'){const r=(S.receipts||[]).find(x=>x.code===l.rc);return `<span class="t g">Collected</span> ${esc(l.rc||'')} · ${when(l.at)}${r?' · to '+esc(C_(r).name):''}${l.recalled?` <span class="t r">${l.rcl==='received'?'Recalled, received':'Recalled, waiting'}</span>`:''}`}
  if(l.st==='void')return `<span class="t r">Void</span> ${esc(l.vr||'')}${l.vby?' · '+esc(l.vby):''}`;
  return '';
}
function afterChange(msg){if(me)renderApp();if(msg)flash(msg)}
function eventPhotoStamp(code,line2){return [`${code} · ${new Date().toLocaleString('en-CA',{dateStyle:'medium',timeStyle:'short'})}`,line2]}

/* camera on its own layer, so it can open over a form */
function closeCam(){stopCam();const o=$('#camov');if(o)o.remove()}
function takePhoto(k,label,cb){
  cb=cb||(blob=>setPhoto(k,blob));
  const coarse=matchMedia('(pointer:coarse)').matches;
  if(coarse||!(navigator.mediaDevices&&navigator.mediaDevices.getUserMedia))return pickFile(cb);
  closeCam();const o=document.createElement('div');o.id='camov';o.className='scrim camov';
  o.innerHTML=`<div class="modal"><h3>${esc(label)}</h3><p>Hold it flat and close to the camera, so the writing is clear.</p><div class="cam"><video id="cv" playsinline autoplay muted></video><span id="cmsg">Starting the camera…</span></div><div class="mact"><button class="b sec" id="cx">Cancel</button><button class="b sec" id="cfile">Choose a file</button><button class="b pri" id="csnap" disabled>Take photo</button></div></div>`;
  document.body.appendChild(o);
  o.onclick=e=>{if(e.target===o)closeCam()};o.querySelector('#cx').onclick=closeCam;
  o.querySelector('#cfile').onclick=()=>{closeCam();pickFile(cb)};
  (async()=>{try{const s=await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment',width:{ideal:1280},height:{ideal:960}},audio:false});
    const v=o.querySelector('#cv');if(!document.body.contains(o)){s.getTracks().forEach(t=>t.stop());return}camStream=s;v.srcObject=s;const b=o.querySelector('#csnap');const ready=()=>{if(!v.videoWidth)return;o.querySelector('#cmsg').hidden=true;b.disabled=false};v.onloadedmetadata=v.onplaying=ready;ready();
    b.onclick=async()=>{if(!v.videoWidth)return;const blob=await shrink(v);closeCam();cb(blob)}}
  catch(e){const m=o.querySelector('#cmsg');if(m)m.textContent='The camera is not available in this view. Use "Choose a file" to take or pick a photo instead.'}})();
}
function pickFile(cb){let i=$('#camin');if(!i){i=document.createElement('input');i.type='file';i.accept='image/*';i.setAttribute('capture','environment');i.id='camin';i.hidden=true;document.body.appendChild(i)}
  i.value='';i.onchange=async()=>{const f=i.files[0];if(!f)return;try{cb(await shrink(await loadImg(f)))}catch(e){flash('That photo could not be read. Try again.')}};i.click()}

/* a small form with one photo slot, used by holds, returns and recalls */
function photoSlot(id,label,sub){return `<div class="ph1" id="${id}"><span class="pi">${ic('id',18)}</span><div><b>${esc(label)}</b><small>${esc(sub)}</small></div><button class="b pri" type="button">Take photo</button></div>`}
function wireSlot(id,label,onBlob){const el=$('#'+id);if(!el)return;el.querySelector('button').onclick=()=>takePhoto(id,label,async blob=>{onBlob(blob);const u=await blobUrl(blob);const s=$('#'+id);if(!s)return;s.classList.add('ok');s.querySelector('.pi,img').outerHTML=`<img src="${u}" alt="">`;s.querySelector('small').textContent='✓ Photo taken';const b=s.querySelector('button');b.textContent='Retake';b.className='b sec'})}
function chips(name,opts,cur){return `<div class="rchips">${opts.map(o=>`<button type="button" class="fchip ${cur===o?'on':''}" data-${name}="${esc(o)}">${esc(o)}</button>`).join('')}</div>`}
function wireChips(name,set){document.querySelectorAll(`#modal [data-${name}]`).forEach(b=>b.onclick=()=>{document.querySelectorAll(`#modal [data-${name}]`).forEach(x=>x.classList.toggle('on',x===b));set(b.dataset[name])})}
function chqLine(w,l){return `<span class="wk">${esc(w.code)}</span><b class="mono">#${esc(l.chq)}</b><span class="nm">${esc(l.nm)}</span><b class="mono">${money(l.net)}</b>`}

/* ---------- holds ---------- */
function holdModal(ids,lift){ids=[].concat(ids);const R=ids.map(findRef).filter(r=>r&&r.l.st==='uncollected'&&(lift?r.l.hold:!r.l.hold));if(!R.length){flash(lift?'None of these are on hold.':'Nothing here can be put on hold.');return}
  const one=R.length===1,{w,l}=R[0];
  modal(`<h3>${lift?'Lift the hold on':'Hold'} ${one?'#'+esc(l.chq):R.length+' cheques'}</h3>${one?`<div class="mline">${chqLine(w,l)}</div>`:`<div class="plist slim">${R.map(r=>`<div class="mline">${chqLine(r.w,r.l)}</div>`).join('')}</div>`}
   ${lift?`<p>Held by ${esc(l.hold.by)} ${when(l.hold.at)}: <b>${esc(l.hold.reason)}</b></p>`:`<p>A held cheque stays out of "Add all" at the counter. Staff can still add it with Add anyway, after seeing your reason.${ids.some(inCart)?' Held cheques leave the cart.':''}</p>`}
   <label class="fl2" for="hr">${lift?'Why is it being lifted?':'Reason'}</label><input class="inp" id="hr" maxlength="90" autocomplete="off" placeholder="${lift?'e.g. Payroll confirmed the amount':'e.g. Waiting on payroll to confirm hours'}">
   <div class="mact" style="margin-top:14px"><button class="b sec" data-x>Cancel</button><button class="b pri" id="ok" disabled>${lift?'Lift hold':one?'Place hold':'Hold '+R.length+' cheques'}</button></div>`,()=>{
    const i=$('#hr'),ok=$('#ok');i.focus();i.oninput=()=>ok.disabled=!i.value.trim();
    ok.onclick=async()=>{const why=i.value.trim();ok.disabled=true;
      let n;try{n=await call('hold_set',{p_line_ids:R.map(r=>r.l.id),p_reason:why,p_lift:!!lift})}catch(e){closeModal();flash(e.message);return}
      if(!lift){CART=CART.filter(x=>!R.some(r=>x.id===cid(r.w,r.l)));saveCart()}
      await reloadData();closeModal();afterChange(lift?`Hold lifted on ${n>1?n+' cheques':'#'+R[0].l.chq}.`:`${n>1?n+' cheques are':'#'+R[0].l.chq+' is'} on hold.`)}})}
/* ---------- add anyway (held or returned) ---------- */
function addAnyway(id){const r=findRef(id);if(!r)return;const n=needsOk(r.l);if(!n){addIds([id]);return}
  modal(`<h3>Add #${esc(r.l.chq)} anyway?</h3><div class="mline">${chqLine(r.w,r.l)}</div>
   <div class="alert a" style="margin-bottom:12px"><div><b>${esc(n.t)}</b>${esc(n.r)}<br><small>${esc(n.by)} · ${when(n.at)}</small></div></div>
   <p>${n.t==='Returned'?'This cheque was handed back after an earlier pickup. Make sure it is not being paid twice.':'Check with whoever placed the hold before you hand it out.'}</p>
   <div class="mact"><button class="b sec" data-x>Cancel</button><button class="b pri" id="ok">Add anyway</button></div>`,()=>{$('#ok').onclick=()=>{closeModal();addIds([id]);toastUndo(`Added #${r.l.chq} (${n.t.toLowerCase()})`,()=>removeIds([id]))}})}

/* ---------- a worker's cheques and their actions ---------- */
function openActs(k){
  const rows=allLines().filter(x=>x.l.mode==='CHQ'&&x.l.st&&grpKey(x.l)===k).sort(newestFirst);if(!rows.length)return;
  const nm=rows[0].l.nm;
  modal(`<h3>${esc(nm)}</h3><p>All their cheques, newest week first. To void cheques, put them in the cart and switch the cart to Void.</p>
   <div class="alist">${rows.map(({w,l})=>{const id=cid(w,l),B=[];
     if(l.st==='uncollected'&&!STALE(w)){B.push(l.hold?['lift','Lift hold']:['hold','Hold']);B.push(['recall','Recall'])}
     if(l.st==='uncollected'&&STALE(w))B.push(['recall','Recall']);
     if(l.st==='collected'){if(l.recalled&&l.rcl==='waiting')B.push(['recv','Recalled cheque back']);else if(!l.recalled){B.push(['return','Return']);B.push(['recall','Recall'])}}
     return `<div class="arow"><div class="ainfo"><div class="mline">${chqLine(w,l)}</div><small>${chequeState(w,l)}</small></div><div class="abtn">${B.map(([a,t])=>`<button class="b sec" data-act="${a}" data-id="${esc(id)}">${t}</button>`).join('')}${l.rc?`<a class="b sec" href="#receipt-${esc(l.rc)}" data-x>${esc(l.rc)}</a>`:''}</div></div>`}).join('')}</div>
   <div class="mact"><button class="b sec" data-x>Close</button></div>`,()=>{
    document.querySelectorAll('#modal [data-act]').forEach(b=>b.onclick=()=>{const id=b.dataset.id,a=b.dataset.act;
      if(a==='hold')holdModal(id);else if(a==='lift')holdModal(id,true);else if(a==='recall')recallModal([id]);else if(a==='return')returnModal([id]);else if(a==='recv')receiveModal(id)})})}

/* ---------- returns: a worker hands back a collected cheque ---------- */
function returnModal(ids){
  const R=ids.map(findRef).filter(r=>r&&r.l.st==='collected'&&!r.l.recalled);
  if(!R.length){flash('Nothing to return. Only collected cheques can be returned.');return}
  const st={pick:new Set(R.map(r=>cid(r.w,r.l))),reason:'',note:'',blob:null};
  modal(`<h3>Return ${R.length>1?'cheques':'#'+esc(R[0].l.chq)}</h3><p>The worker is handing back a cheque they collected. It goes back to uncollected, flagged Returned with your reason. The original receipt is kept.</p>
   <div class="plist">${R.map(r=>{const id=cid(r.w,r.l);return `<label class="pk"><input type="checkbox" data-pk="${esc(id)}" checked ${R.length===1?'disabled':''}><span class="mline">${chqLine(r.w,r.l)}</span></label>`}).join('')}</div>
   <label class="fl2">Reason</label>${chips('rs',['Paid separately','Owes the company','Other'],'')}
   <label class="fl2" for="rn">Note <span class="opt" id="rno">(optional)</span></label><input class="inp" id="rn" maxlength="140" autocomplete="off">
   <div style="margin-top:12px">${photoSlot('rph','Photo of the cheque in hand','Required')}</div>
   <p class="hmiss" id="rmiss"></p>
   <div class="mact"><button class="b sec" data-x>Cancel</button><button class="b pri" id="ok" disabled>Record return</button></div>`,()=>{
    const chk=()=>{const m=[];if(!st.pick.size)m.push('a cheque');if(!st.reason)m.push('reason');if(st.reason==='Other'&&!st.note.trim())m.push('a note');if(!st.blob)m.push('photo');$('#rmiss').textContent=m.length?'Still needed: '+m.join(', '):'';$('#ok').disabled=!!m.length;$('#rno').textContent=st.reason==='Other'?'(required)':'(optional)'};
    document.querySelectorAll('#modal [data-pk]').forEach(c=>c.onchange=()=>{c.checked?st.pick.add(c.dataset.pk):st.pick.delete(c.dataset.pk);chk()});
    wireChips('rs',v=>{st.reason=v;chk()});$('#rn').oninput=e=>{st.note=e.target.value;chk()};
    wireSlot('rph','Photo of the cheque in hand',b=>{st.blob=b;chk()});chk();
    $('#ok').onclick=async()=>{const b=$('#ok');b.disabled=true;b.textContent='Saving…';
      try{const id='RT-'+rand(5),path=`${id}/1.jpg`;
        await putPhoto(path,await shrink(await loadImg(st.blob),1280,eventPhotoStamp(id,`Returned to ${me.name} · ${st.reason}`)));
        const ids=[...st.pick].map(findRef).filter(Boolean).map(r=>r.l.id);
        const n=await call('return_record',{p_id:id,p_line_ids:ids,p_reason:st.reason,p_note:st.note.trim(),p_photo:path});
        await reloadData();closeModal();afterChange(`Return ${id} recorded. ${n>1?'The cheques are':'The cheque is'} back in uncollected, flagged Returned.`)}
      catch(e){console.error(e);flash(e.message||'The return could not be saved. Try again.');b.disabled=false;b.textContent='Record return'}}})}

/* ---------- recalls: we ask for cheques back ---------- */
function recallModal(ids){
  const st={pick:new Set(),reason:'',note:'',found:[]};
  const find=txt=>{const nums=[...new Set((txt.match(/\d{3,}/g)||[]))];const out=[];
    for(const {w,l} of allLines())if(l.mode==='CHQ'&&nums.includes(l.chq)&&(l.st==='uncollected'||(l.st==='collected'&&!l.recalled)))out.push({w,l});return {nums,out:out.sort(newestFirst)}};
  const pre=ids.map(findRef).filter(Boolean);
  modal(`<h3>New recall</h3><p>Ask workers to bring back cheques that are no longer valid. Collected cheques become Recalled, waiting. Cheques nobody collected yet are voided straight away.</p>
   <label class="fl2" for="rcq">Cheque numbers</label><div class="rcin"><input class="inp" id="rcq" value="${esc(pre.map(r=>r.l.chq).join(', '))}" placeholder="e.g. 19175, 19246" autocomplete="off" inputmode="numeric"><button class="b sec" id="rcf" type="button">Find</button></div>
   <div class="plist" id="rcl"></div>
   <label class="fl2">Reason</label>${chips('rr',['Wrong amount','Issued in error','Paid twice','Stop payment','Other'],'')}
   <label class="fl2" for="rcn">Note <span class="opt" id="rcno">(optional)</span></label><input class="inp" id="rcn" maxlength="140" autocomplete="off">
   <p class="hmiss" id="rcmiss"></p>
   <div class="mact"><button class="b sec" data-x>Cancel</button><button class="b red" id="ok" disabled>Create recall</button></div>`,()=>{
    const chk=()=>{const m=[];if(!st.pick.size)m.push('a cheque');if(!st.reason)m.push('reason');if(st.reason==='Other'&&!st.note.trim())m.push('a note');$('#rcmiss').textContent=m.length?'Still needed: '+m.join(', '):'';$('#ok').disabled=!!m.length;$('#rcno').textContent=st.reason==='Other'?'(required)':'(optional)';$('#ok').textContent=st.pick.size?`Recall ${st.pick.size} cheque${st.pick.size>1?'s':''}`:'Create recall'};
    const paint=()=>{const {nums,out}=find($('#rcq').value);st.found=out;const keep=new Set([...st.pick].filter(id=>out.some(r=>cid(r.w,r.l)===id)));
      if(!st.pick.size&&!keep.size)out.forEach(r=>{if(!ids.length||ids.includes(cid(r.w,r.l)))keep.add(cid(r.w,r.l))});st.pick=keep;
      const miss=nums.filter(n=>!out.some(r=>r.l.chq===n));
      $('#rcl').innerHTML=out.map(r=>{const id=cid(r.w,r.l);return `<label class="pk"><input type="checkbox" data-pk="${esc(id)}" ${st.pick.has(id)?'checked':''}><span><span class="mline">${chqLine(r.w,r.l)}</span><small>${r.l.st==='collected'?`Collected ${esc(r.l.rc||'')}: becomes Recalled, waiting`:'Not collected: will be voided now'}</small></span></label>`}).join('')+(miss.length?`<p class="note">Not found or can't be recalled: #${esc(miss.join(', #'))}</p>`:'');
      document.querySelectorAll('#modal [data-pk]').forEach(c=>c.onchange=()=>{c.checked?st.pick.add(c.dataset.pk):st.pick.delete(c.dataset.pk);chk()});chk()};
    $('#rcf').onclick=paint;$('#rcq').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();paint()}};
    wireChips('rr',v=>{st.reason=v;chk()});$('#rcn').oninput=e=>{st.note=e.target.value;chk()};
    if(pre.length)paint();else{$('#rcq').focus();chk()}
    $('#ok').onclick=async()=>{const id='RC-'+rand(4);const b=$('#ok');b.disabled=true;
      const ids=[...st.pick].map(findRef).filter(Boolean);
      let r;try{r=await call('recall_create',{p_id:id,p_line_ids:ids.map(x=>x.l.id),p_reason:st.reason,p_note:st.note.trim()})}catch(e){closeModal();flash(e.message);return}
      CART=CART.filter(x=>!ids.some(i=>x.id===cid(i.w,i.l)));saveCart();
      await reloadData();closeModal();RT='recalls';afterChange(`Recall ${id} created. ${r.out} cheque${r.out===1?'':'s'} to bring back${r.voided?`, ${r.voided} voided`:''}.`)}})}
function receiveModal(id){const r=findRef(id);if(!r||r.l.rcl!=='waiting')return;const {w,l}=r,st={blob:null};
  const rc=(S.recalls||[]).find(x=>x.id===l.recalled);
  modal(`<h3>Recalled cheque is back</h3><div class="mline">${chqLine(w,l)}</div><p>Recall ${esc(l.recalled)}${rc?': '+esc(rc.reason):''}. Take a photo of the cheque and it becomes Recalled, received.</p>
   ${photoSlot('rvph','Photo of the returned cheque','Required')}
   <div class="mact" style="margin-top:14px"><button class="b sec" data-x>Cancel</button><button class="b pri" id="ok" disabled>Mark received</button></div>`,()=>{
    wireSlot('rvph','Photo of the returned cheque',b=>{st.blob=b;$('#ok').disabled=false});
    $('#ok').onclick=async()=>{const b=$('#ok');b.disabled=true;b.textContent='Saving…';
      try{const L=r.l,pid=`${L.recalled}/${L.chq}-${rand(3)}.jpg`;
        await putPhoto(pid,await shrink(await loadImg(st.blob),1280,eventPhotoStamp(L.recalled,`Recalled cheque #${L.chq} received by ${me.name}`)));
        await call('recall_receive',{p_line_id:L.id,p_photo:pid});
        await reloadData();closeModal();afterChange(`#${L.chq} received for ${L.recalled}.`)}
      catch(e){console.error(e);flash(e.message||'Could not save. Try again.');b.disabled=false;b.textContent='Mark received'}}})}

/* ---------- undo on a receipt (staff mistakes) ---------- */
function canUndo(r){return me.role==='super'||r.byId===me.id&&isoDay(r.at)===isoDay(Date.now())}
function liveItems(r){const want=isVoid(r)?'void':'collected';return r.items.filter(x=>{if(x.undone||x.returned)return false;const ref=findRef(x.wid+'|'+x.chq);return ref&&ref.l.st===want&&ref.l.rc===r.code&&!ref.l.recalled})}
function undoModal(r){
  const L=liveItems(r);if(!L.length){flash('Nothing on this receipt can be undone now.');return}
  if(!canUndo(r)){flash(`Only ${r.by} can undo this, on the same day. After that, only the superadmin can.`);return}
  const st={pick:new Set(L.map(x=>x.wid+'|'+x.chq)),reason:'',note:''};
  const reasons=isVoid(r)?['Voided by mistake','Wrong cheque','Other']:['Wrong person','Wrong cheque','Marked collected by mistake','Other'];
  modal(`<h3>Undo ${isVoid(r)?'void':'pickup'} ${esc(r.code)}</h3><p>For staff mistakes only. The cheques you tick go back to uncollected, and the receipt shows them as undone. This goes in the audit log. If the worker is handing a cheque back, use Return instead.</p>
   <div class="plist">${L.map(x=>`<label class="pk"><input type="checkbox" data-pk="${esc(x.wid+'|'+x.chq)}" checked ${L.length===1?'disabled':''}><span class="mline"><span class="wk">${esc(x.code)}</span><b class="mono">#${esc(x.chq)}</b><span class="nm">${esc(x.nm)}</span><b class="mono">${money(x.net)}</b></span></label>`).join('')}</div>
   <label class="fl2">Reason</label>${chips('ur',reasons,'')}
   <label class="fl2" for="un">Note <span class="opt" id="uno">(optional)</span></label><input class="inp" id="un" maxlength="140" autocomplete="off">
   <p class="hmiss" id="umiss"></p>
   <div class="mact"><button class="b sec" data-x>Cancel</button><button class="b red" id="ok" disabled>Undo</button></div>`,()=>{
    const chk=()=>{const m=[];if(!st.pick.size)m.push('a cheque');if(!st.reason)m.push('reason');if(st.reason==='Other'&&!st.note.trim())m.push('a note');$('#umiss').textContent=m.length?'Still needed: '+m.join(', '):'';$('#ok').disabled=!!m.length;$('#ok').textContent=`Undo ${st.pick.size} cheque${st.pick.size===1?'':'s'}`;$('#uno').textContent=st.reason==='Other'?'(required)':'(optional)'};
    document.querySelectorAll('#modal [data-pk]').forEach(c=>c.onchange=()=>{c.checked?st.pick.add(c.dataset.pk):st.pick.delete(c.dataset.pk);chk()});
    wireChips('ur',v=>{st.reason=v;chk()});$('#un').oninput=e=>{st.note=e.target.value;chk()};chk();
    $('#ok').onclick=async()=>{const b=$('#ok');b.disabled=true;const why=st.reason+(st.note.trim()?': '+st.note.trim():'');
      const ids=L.filter(x=>st.pick.has(x.wid+'|'+x.chq)).map(x=>x.lid);
      let n;try{n=await call('receipt_undo',{p_code:r.code,p_line_ids:ids,p_reason:why})}catch(e){closeModal();flash(e.message);return}
      await reloadData();closeModal();afterChange(`${n} cheque${n>1?'s are':' is'} back in uncollected.`)}})}

/* ---------- cart in Void mode ---------- */
const VOID_R=['Damaged','Lost','Stop payment','Wrong amount','Other'];
function voidHtml(items,G,tot,close){
  const miss=hoMissing(G),p=HO.ph.void;
  return `<div class="ch"><button class="cx bk" data-hoback aria-label="Back to cart">${ic('back',16)}</button><div class="cht"><b>Void cheques</b><small>${items.length} cheque${items.length>1?'s':''} · ${money(tot)} · ${esc(cartRef())}</small></div>${close}</div>
  <div class="cbody ho">
   <div class="hos"><i>1</i>Why are they void?</div>
   <div class="whos">${VOID_R.map(v=>`<button class="whob ${HO.reason===v?'on red':''}" data-vr="${esc(v)}">${esc(v)}</button>`).join('')}</div>
   <div class="hf"><div><label>Note ${HO.reason==='Other'?'(required)':'(optional)'}</label><input class="inp" data-ho="note" value="${esc(HO.note)}" maxlength="140" autocomplete="off"></div></div>
   <div class="hos"><i>2</i>Photo</div>
   <div class="phs"><div class="ph1 ${p?'ok':''}">${p?`<img src="${p.url}" alt="">`:`<span class="pi">${ic('doc',18)}</span>`}<div><b>Photo of the voided cheque${items.length>1?'s':''}</b><small>${p?'✓ Photo taken':'Write VOID in pen across each cheque, then take one photo.'}</small></div><button class="b ${p?'sec':'pri'}" data-snap="void" data-lbl="Photo of the voided cheques">${p?'Retake':'Take photo'}</button></div></div>
   <label class="chk"><input type="checkbox" data-ho="idok" ${HO.idok?'checked':''}><span>VOID is written across ${items.length>1?'every cheque':'the cheque'} in the photo</span></label>
   <div class="hos"><i>3</i>Cheques</div>
   <div class="hsum">${G.map(g=>`<div><span><b>${esc(g.name)}</b></span><span class="mono">${g.items.map(x=>'#'+esc(x.l.chq)).join(' ')} · ${money(sum(g.items,x=>x.l.net))}</span></div>`).join('')}</div>
  </div>
  <div class="cf"><p class="hmiss" data-hmiss>${miss.length?'Still needed: '+esc(miss.join(', ')):'Ready. A V- receipt is made when you confirm.'}</p><button class="b red go" data-hoconfirm ${miss.length?'disabled':''}>Void ${items.length} cheque${items.length>1?'s':''} · ${money(tot)}</button></div>`;
}

/* ---------- Returns & recalls page ---------- */
let RT='recalls';
function pReturns(){
  const recs=[...(S.recalls||[])].sort((a,b)=>b.at-a.at),rets=[...(S.returns||[])].sort((a,b)=>b.at-a.at);
  const out=recs.reduce((n,r)=>n+r.items.filter(x=>x.state==='waiting').length,0);
  $('#main').innerHTML=`<div class="bar"><h1>Returns &amp; recalls</h1><div class="barr"><button class="b sec" id="nret">${ic('ret')} Record a return</button><button class="b red" id="nrc">New recall</button></div></div>
  <div class="card qk"><label class="fl2" for="qb">A cheque was brought back</label><div class="rcin"><input class="inp" id="qb" placeholder="Type the cheque number" inputmode="numeric" autocomplete="off"><button class="b pri" id="qbg">Go</button></div><p class="note" id="qbm">A recalled cheque is marked received. A collected cheque starts a return.</p></div>
  <div class="frow" style="margin:14px 0 10px"><button class="fchip ${RT==='recalls'?'on':''}" data-rt="recalls">Recalls${out?` · ${out} out`:''}</button><button class="fchip ${RT==='returns'?'on':''}" data-rt="returns">Returns · ${rets.length}</button></div>
  <div id="rrl">${RT==='recalls'?(recs.length?recs.map(r=>{const w=r.items.filter(x=>x.state==='waiting').length;return `<div class="card rcbox"><div class="rch2"><div><b class="mono">${esc(r.id)}</b> <span class="t ${w?'r':'g'}">${w?`${w} of ${r.items.filter(x=>x.was==='collected').length} still out`:'All back'}</span><small>${esc(r.reason)}${r.note?': '+esc(r.note):''} · ${esc(r.by)} · ${when(r.at)}</small></div></div>
      ${r.items.map(x=>`<div class="arow"><div class="ainfo"><div class="mline"><span class="wk">${esc(x.code)}</span><b class="mono">#${esc(x.chq)}</b><span class="nm">${esc(x.nm)}</span><b class="mono">${money(x.net)}</b></div><small>${x.state==='waiting'?'<span class="t r">Recalled, waiting</span> Phone the worker to bring it back':x.state==='received'?`<span class="t g">Recalled, received</span> ${esc(x.rby)} · ${when(x.rat)}`:'<span class="t gr">Voided</span> Was never collected'}</small></div><div class="abtn">${x.state==='waiting'?`<button class="b pri" data-recv="${esc(x.wid+'|'+x.chq)}">It's back</button>`:''}${x.photo?`<button class="b sec" data-ph="${esc(x.photo)}" data-pl="Recalled cheque #${esc(x.chq)}">Photo</button>`:''}</div></div>`).join('')}</div>`}).join(''):`<div class="card ph"><div class="ic">${ic('ret',28)}</div><h2>No recalls</h2><p>Use New recall when cheques need to come back, for example after a wrong amount.</p></div>`)
   :(rets.length?`<div class="card rlist">${rets.map(r=>`<div class="arow"><div class="ainfo"><div class="mline"><b class="mono">${esc(r.id)}</b><span class="nm">${esc(r.items.map(x=>x.nm).filter((v,i,a)=>a.indexOf(v)===i).join(', '))}</span><b class="mono">${money(sum(r.items,x=>x.net))}</b></div><small><span class="t a">${esc(r.reason)}</span> ${r.note?esc(r.note)+' · ':''}${r.items.map(x=>`#${esc(x.chq)} from <a class="lnk" href="#receipt-${esc(x.from)}">${esc(x.from)}</a>`).join(', ')} · ${esc(r.by)} · ${when(r.at)}</small></div><div class="abtn"><button class="b sec" data-ph="${esc(r.photo)}" data-pl="Return ${esc(r.id)}">Photo</button></div></div>`).join('')}</div>`:`<div class="card ph"><div class="ic">${ic('ret',28)}</div><h2>No returns yet</h2><p>When a worker hands a cheque back, record it here or from its receipt.</p></div>`)}</div>`;
  $('#nret').onclick=()=>{$('#qb').focus();$('#qbm').textContent='Type the cheque number the worker is handing back.'};
  $('#nrc').onclick=()=>recallModal([]);
  $('#main').querySelectorAll('[data-rt]').forEach(b=>b.onclick=()=>{RT=b.dataset.rt;pReturns()});
  $('#main').querySelectorAll('[data-recv]').forEach(b=>b.onclick=()=>receiveModal(b.dataset.recv));
  $('#main').querySelectorAll('[data-ph]').forEach(b=>b.onclick=()=>showPhoto(b.dataset.ph,b.dataset.pl));
  const go=()=>{const n=$('#qb').value.replace(/\D/g,'');if(!n)return;const hits=allLines().filter(x=>x.l.mode==='CHQ'&&x.l.chq===n).sort(newestFirst);
    const wait=hits.find(x=>x.l.rcl==='waiting'),col=hits.filter(x=>x.l.st==='collected'&&!x.l.recalled);
    if(wait)return receiveModal(cid(wait.w,wait.l));if(col.length)return returnModal(col.map(x=>cid(x.w,x.l)));
    $('#qbm').innerHTML=hits.length?`#${esc(n)} is ${hits.map(x=>chequeState(x.w,x.l).replace(/<[^>]+>/g,'')).join('; ')}. Nothing to take back.`:`No cheque #${esc(n)} in the saved weeks.`};
  $('#qbg').onclick=go;$('#qb').onkeydown=e=>{if(e.key==='Enter')go()};
}
async function showPhoto(id,label){let u=null;try{u=await photoUrl(id)}catch(e){}
  modal(`<h3>${esc(label)}</h3>${u?`<img class="pbig" src="${u}" alt="">`:'<p>This photo could not be loaded. It may be older than 6 months.</p>'}<div class="mact"><button class="b sec" data-x>Close</button></div>`)}

/* ---------- dashboard: needs attention ---------- */
function attentionHtml(){
  const U=allLines().filter(x=>x.l.mode==='CHQ'&&x.l.st==='uncollected');
  const s5=U.filter(x=>monthsOld(x.w)>=5&&!STALE(x.w)),s6=U.filter(x=>STALE(x.w)),h=U.filter(x=>x.l.hold),rt=U.filter(x=>x.l.returned&&!x.l.hold);
  const out=(S.recalls||[]).reduce((n,r)=>n+r.items.filter(x=>x.state==='waiting').length,0);
  const tiles=[[s5,'5+ months old','Flagged. They block at 6 months.','old5'],[s6,'6+ months: blocked','Ask payroll to reissue.','old6'],[h,'On hold','Need Add anyway at the counter.','hold'],[rt,'Returned, uncollected','Need Add anyway at the counter.','ret']];
  if(!tiles.some(t=>t[0].length)&&!out)return '';
  return `<div class="card att"><h2>Needs attention</h2><div class="atiles">${tiles.filter(t=>t[0].length).map(([L,t,d,k])=>`<button class="atile ${k==='old6'?'r':''}" data-att="${k}"><b>${L.length}</b><span>${t}</span><small>${money(sum(L,x=>x.l.net))} · ${d}</small></button>`).join('')}${out?`<a class="atile r" href="#returns"><b>${out}</b><span>Recalled, still out</span><small>Phone the workers to bring them back.</small></a>`:''}</div></div>`;
}
function wireAttention(){document.querySelectorAll('[data-att]').forEach(b=>b.onclick=()=>{const k=b.dataset.att;F={...F0,status:k==='hold'?'hold':'uncollected',old:k==='old5'||k==='old6',ret:k==='ret'};moreOpen=false;location.hash='counter'})}

function rcptRow(r){const v=isVoid(r),others=[...new Set(r.items.filter(x=>!x.own).map(x=>x.nm))],u=r.items.filter(x=>x.undone).length,rt=r.items.filter(x=>x.returned).length;
  return `<a class="rrow" href="#receipt-${esc(r.code)}"><div class="rl"><b class="mono">${esc(r.code)}</b><small>${new Date(r.at).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})} · ${esc(r.by)}</small></div><div class="rm"><b>${v?'<span class="t r">Void</span> '+esc(r.reason):esc(C_(r).name)}</b><small>${v?r.items.map(x=>esc(x.nm)).filter((a,i,A)=>A.indexOf(a)===i).join(', '):esc(C_(r).phone)} · ${r.items.length} cheque${r.items.length>1?'s':''}${others.length&&!v?` · for ${esc(others.join(', '))}`:''}${u?` · ${u} undone`:''}${rt?` · ${rt} returned`:''}</small></div><b class="mono ra">${money(r.total)}</b></a>`}
function pReceipt(){
  const code=route.slice(8),r=(S.receipts||[]).find(x=>x.code===code);
  if(!r){$('#main').innerHTML=`<div class="card ph"><h2>Receipt ${esc(code)} is not here</h2><p>Its week may have been deleted. <a class="lnk" href="#receipts">Back to receipts</a></p></div>`;return}
  const v=isVoid(r),G=new Map();for(const x of r.items){if(!G.has(x.gk))G.set(x.gk,{nm:x.nm,jig:x.jig,own:x.own,items:[]});G.get(x.gk).items.push(x)}
  const sk=r.skipped||[],live=liveItems(r),retable=v?[]:live.map(x=>x.wid+'|'+x.chq),uOk=canUndo(r);
  const itag=x=>{if(x.undone)return `<span class="t gr" title="${esc(x.undone.by+': '+x.undone.reason)}">Undone</span>`;if(x.returned)return `<span class="t a">Returned ${esc(x.returned)}</span>`;const ref=findRef(x.wid+'|'+x.chq);if(ref&&ref.l.recalled&&ref.l.rc===r.code)return `<span class="t r">${ref.l.rcl==='received'?'Recalled, back':'Recalled'}</span>`;return ''};
  $('#main').innerHTML=`<div class="crumb"><a href="#receipts">Receipts</a> / ${esc(r.code)}</div>
  <div class="bar"><h1 class="mono">${esc(r.code)}</h1><span class="t ${v?'r':'g'}">${v?'Void':'Picked up'}</span><div class="barr"><button class="b pri" id="rp">${ic('doc')} Receipt PDF</button>${!v&&retable.length?`<button class="b sec" id="rret">${ic('ret')} Return</button>`:''}${live.length?`<button class="b sec ${uOk?'':'dim'}" id="rundo" title="${uOk?'':'Only '+esc(r.by)+' on the same day, or the superadmin'}">Undo</button>`:''}</div></div>
  <div class="facts"><span>When <b>${new Date(r.at).toLocaleString('en-CA',{dateStyle:'medium',timeStyle:'short'})}</b></span>${v?`<span>Voided by <b>${esc(r.by)}</b></span><span>Reason <b>${esc(r.reason)}</b></span>`:`<span>Distributed by <b>${esc(r.by)}</b></span><span>Received by <b>${esc(C_(r).name)}</b> · ${esc(C_(r).phone)}</span><span>Photo ID <b>checked</b></span>`}<span>Cart <b class="mono">${esc(r.cart)}</b></span></div>
  ${sk.length?`<div class="alert a" style="margin-bottom:12px">${sk.length} cheque${sk.length>1?'s':''} in the cart (#${esc(sk.join(', #'))}) ${sk.length>1?'were':'was'} not ${v?'voided':'handed out'}, because ${sk.length>1?'they were':'it was'} collected or changed first. ${sk.length>1?'They are':'It is'} not on this receipt.</div>`:''}
  <div class="rgrid"><div class="card rcard"><div class="rch"><b>${r.items.length} cheque${r.items.length>1?'s':''}</b><b class="mono">${money(r.total)}</b></div>
   ${[...G.values()].map(g=>`<div class="cg"><div class="cgh"><div class="cgn"><b>${esc(g.nm)}</b><small>${g.jig?'JIG '+esc(g.jig):'No JIG ID'}${g.items.length>1?` · ${g.items.length} cheques · <b class="mono">${money(sum(g.items,x=>x.net))}</b>`:''}</small></div>${v?'':`<span class="t ${g.own?'g':'b'}">${g.own?'Own cheques':'Collected for'}</span>`}</div>
    ${g.items.map(x=>`<div class="ci rci ${x.undone?'gone':''}"><span class="wk">${esc(x.code)}</span><span class="mono cn">#${esc(x.chq)}</span><span class="lc"><span class="loc" title="${esc(x.cl)}">${esc(x.co)}</span>${itag(x)}</span><b class="mono">${money(x.net)}</b></div>`).join('')}</div>`).join('')}</div>
   <div class="card"><h2>${v?'VOID photo':'Photo ID'}</h2><p class="note" style="margin:2px 0 10px">Stamped with the receipt number, time, admin and ${v?'reason':'collector'}. Kept 6 months.</p><div class="pths">${r.photos.map(p=>`<button class="pth" data-pid="${esc(p.id)}"><span class="pimg"><span>Loading…</span></span><small>${esc(p.label)}</small></button>`).join('')}</div></div></div>`;
  $('#rp').onclick=()=>receiptPdf(r.code);
  const rr=$('#rret');if(rr)rr.onclick=()=>returnModal(retable);
  const ru=$('#rundo');if(ru)ru.onclick=()=>undoModal(r);
  document.querySelectorAll('[data-pid]').forEach(async b=>{let u=null;try{u=await photoUrl(b.dataset.pid)}catch(e){}
    const s=b.querySelector('.pimg');if(!u){s.innerHTML='<span>Photo not available</span>';return}
    s.innerHTML=`<img src="${u}" alt="">`;b.onclick=()=>modal(`<h3>${esc(b.querySelector('small').textContent)}</h3><img class="pbig" src="${u}" alt=""><div class="mact"><button class="b sec" data-x>Close</button></div>`)});
}

/* ---------- step 6: clients (names, merges, pay frequency) ---------- */
function clientCfg(){if(!S.clients)S.clients={alias:{},info:{}};return S.clients}
function clientKey(raw){const n=normName(raw);return clientCfg().alias[n]||n}
function rawClients(){const m=new Map();for(const w of S.weeks)for(const l of w.lines){const raw=String(l.cl||'').replace(/\s+/g,' ').trim();if(!raw)continue;const n=normName(raw);if(!m.has(n))m.set(n,{n,raw,weeks:new Set(),rows:0,last:''});const x=m.get(n);x.weeks.add(w.id);x.rows++;if(w.weekEnding>x.last)x.last=w.weekEnding}return m}
function clientName(k){const c=clientCfg();if(c.info[k]&&c.info[k].name)return c.info[k].name;const r=rawClients().get(k);return r?r.raw:k}
function clientFreq(k){const i=clientCfg().info[k];return i&&i.freq==='biweekly'?'biweekly':'weekly'}
let CLSEL=new Set();
function pClients(){
  const raw=rawClients(),c=clientCfg(),groups=new Map();
  for(const r of raw.values()){const k=c.alias[r.n]||r.n;if(!groups.has(k))groups.set(k,{k,vars:[],weeks:new Set(),rows:0,last:''});const g=groups.get(k);g.vars.push(r);r.weeks.forEach(x=>g.weeks.add(x));g.rows+=r.rows;if(r.last>g.last)g.last=r.last}
  const G=[...groups.values()].sort((a,b)=>clientName(a.k).localeCompare(clientName(b.k)));
  CLSEL=new Set([...CLSEL].filter(k=>groups.has(k)));
  $('#main').innerHTML=`<div class="bar"><h1>Clients</h1><span class="t gr">${G.length}</span></div>
  <p class="lede">Client names come from the payroll sheets. Rename a client, merge spellings that are the same client, and set how often they are paid. The client hours report uses these names.</p>
  ${G.length?`<div class="card clist">${G.map(g=>{const multi=g.vars.length>1;return `<div class="crow">
    <label class="csel"><input type="checkbox" data-csel="${esc(g.k)}" ${CLSEL.has(g.k)?'checked':''} aria-label="Select ${esc(clientName(g.k))}"></label>
    <div class="cinfo"><b>${esc(clientName(g.k))}</b><small>${g.weeks.size} week${g.weeks.size>1?'s':''} · ${g.rows} rows · last ${niceDate(g.last,{month:'short',day:'numeric'})}${multi?` · ${g.vars.length} spellings: ${g.vars.map(v=>`<span class="sp">${esc(v.raw)}</span>`).join(' ')}`:''}</small></div>
    <div class="cctl"><select class="inp sm" data-cfreq="${esc(g.k)}" aria-label="Pay frequency"><option value="weekly" ${clientFreq(g.k)==='weekly'?'selected':''}>Weekly</option><option value="biweekly" ${clientFreq(g.k)==='biweekly'?'selected':''}>Biweekly</option></select>
     <button class="b sec sm" data-cren="${esc(g.k)}">Rename</button>${multi?`<button class="b sec sm" data-csplit="${esc(g.k)}">Split</button>`:''}</div></div>`}).join('')}</div>
   <div class="cmbar ${CLSEL.size>1?'on':''}"><span>${CLSEL.size} selected</span><button class="b pri" id="cmerge" ${CLSEL.size>1?'':'disabled'}>Merge into one client</button></div>
   <p class="note" style="margin-top:10px">Tick two or more clients that are the same company (for example "GRISSINBON" with a trailing space), then Merge.</p>`
  :`<div class="card ph"><div class="ic">${ic('bld',28)}</div><h2>No clients yet</h2><p>Clients appear after the first payroll upload.</p></div>`}`;
  $('#main').querySelectorAll('[data-csel]').forEach(b=>b.onchange=()=>{b.checked?CLSEL.add(b.dataset.csel):CLSEL.delete(b.dataset.csel);const bar=$('.cmbar');bar.classList.toggle('on',CLSEL.size>1);bar.firstElementChild.textContent=CLSEL.size+' selected';$('#cmerge').disabled=CLSEL.size<2});
  $('#main').querySelectorAll('[data-cfreq]').forEach(s=>s.onchange=async()=>{const k=s.dataset.cfreq;try{await call('client_set',{p_key:k,p_name:null,p_freq:s.value})}catch(e){flash(e.message);return}await reloadClients();flash(`${clientName(k)} is paid ${s.value}.`)});
  $('#main').querySelectorAll('[data-cren]').forEach(b=>b.onclick=()=>{const k=b.dataset.cren;
    modal(`<h3>Rename client</h3><p>Sheets will still say what they say. This name is what /admin and the reports show.</p><label class="fl2" for="cn">Name</label><input class="inp" id="cn" maxlength="60" value="${esc(clientName(k))}"><div class="mact" style="margin-top:14px"><button class="b sec" data-x>Cancel</button><button class="b pri" id="ok">Save</button></div>`,()=>{const i=$('#cn');i.focus();i.select();
      const go=async()=>{const v=i.value.replace(/\s+/g,' ').trim();if(!v)return;try{await call('client_set',{p_key:k,p_name:v,p_freq:null})}catch(e){flash(e.message);return}await reloadClients();closeModal();pClients();flash('Client renamed.')};$('#ok').onclick=go;i.onkeydown=e=>{if(e.key==='Enter')go()}})});
  $('#main').querySelectorAll('[data-csplit]').forEach(b=>b.onclick=async()=>{const k=b.dataset.csplit;try{await call('client_split',{p_key:k})}catch(e){flash(e.message);return}await reloadClients();pClients();flash('Spellings split back into separate clients.')});
  const m=$('#cmerge');if(m)m.onclick=()=>{const ks=[...CLSEL];
    modal(`<h3>Merge ${ks.length} clients</h3><p>Pick the name to keep. Every spelling below will count as this one client.</p><div class="plist">${ks.map((k,i)=>`<label class="pk"><input type="radio" name="keep" value="${esc(k)}" ${i===0?'checked':''}><span>${esc(clientName(k))}</span></label>`).join('')}</div><div class="mact" style="margin-top:14px"><button class="b sec" data-x>Cancel</button><button class="b pri" id="ok">Merge</button></div>`,()=>{
      $('#ok').onclick=async()=>{const keep=document.querySelector('#modal input[name=keep]:checked').value;
        try{await call('client_merge',{p_keys:ks,p_keep:keep,p_keep_name:clientName(keep)})}catch(e){flash(e.message);return}
        CLSEL.clear();await reloadClients();closeModal();pClients();flash('Clients merged.')}})};
}

/* ---------- step 6: client hours report (hours only, no money) ---------- */
let RP={type:'week',key:'',open:''};
const QN=m=>Math.floor((m-1)/3)+1;
function wkSorted(){return [...S.weeks].sort((a,b)=>a.weekEnding.localeCompare(b.weekEnding))}
function perKey(w,t){const [y,m]=w.weekEnding.split('-').map(Number);return t==='week'?w.id:t==='month'?`${y}-${String(m).padStart(2,'0')}`:t==='quarter'?`${y}-Q${QN(m)}`:String(y)}
function perLabel(t,k){if(t==='week'){const w=S.weeks.find(x=>x.id===k);return w?`${w.code} · week ending ${niceDate(w.weekEnding,{month:'short',day:'numeric',year:'numeric'})}`:k}
  if(t==='month'){const [y,m]=k.split('-').map(Number);return new Date(y,m-1,1).toLocaleDateString('en-CA',{month:'long',year:'numeric'})}
  if(t==='quarter')return k.replace('-',' ');return `${k} year to date`}
function perWeeks(t,k){return wkSorted().filter(w=>perKey(w,t)===k)}
function prevWeeks(t,k){const W=wkSorted();
  if(t==='week'){const i=W.findIndex(w=>w.id===k);return i>0?[W[i-1]]:[]}
  if(t==='month'){let [y,m]=k.split('-').map(Number);m--;if(!m){m=12;y--}return perWeeks(t,`${y}-${String(m).padStart(2,'0')}`)}
  if(t==='quarter'){let [y,q]=k.split('-Q').map(Number);q--;if(!q){q=4;y--}return perWeeks(t,`${y}-Q${q}`)}
  const cur=perWeeks(t,k);if(!cur.length)return [];const md=cur[cur.length-1].weekEnding.slice(5);return W.filter(w=>w.weekEnding.slice(0,4)===String(+k-1)&&w.weekEnding.slice(5)<=md)}
function hourLines(weeks){const out=[];for(const w of weeks)for(const l of w.lines){const raw=String(l.cl||'').trim();if(!raw)continue;out.push({w,l,k:clientKey(raw),h:num(l.hrs)+num(l.ot),ot:num(l.ot),st:num(l.stat),ms:num(l.miss),who:grpKey(l)})}return out}
function agg(weeks){const C=new Map(),T={h:0,ot:0,st:0,ms:0,who:new Set(),rows:0};
  for(const x of hourLines(weeks)){if(!C.has(x.k))C.set(x.k,{k:x.k,h:0,ot:0,st:0,ms:0,who:new Set()});const c=C.get(x.k);c.h+=x.h;c.ot+=x.ot;c.st+=x.st;c.ms+=x.ms;T.h+=x.h;T.ot+=x.ot;T.st+=x.st;T.ms+=x.ms;if(x.h>0){c.who.add(x.who);T.who.add(x.who);T.rows++}}
  return {C,T}}
const h1=n=>(Math.round(n*10)/10).toLocaleString('en-CA',{minimumFractionDigits:1,maximumFractionDigits:1});
function pct(a,b){if(b==null)return null;if(!b)return a?Infinity:0;return (a-b)/b*100}
function pctHtml(v){if(v===null)return '<span class="mute">—</span>';if(v===Infinity)return '<span class="up">new</span>';const s=(v>0?'+':v<0?'−':'')+Math.abs(v).toFixed(1)+'%';return `<span class="${v>0.05?'up':v<-0.05?'dn':'mute'}">${s}</span>`}
function spark(vals){if(!vals.length)return '';const W=96,H=24,mx=Math.max(...vals,1),st=vals.length>1?W/(vals.length-1):0;
  const pts=vals.map((v,i)=>`${(i*st).toFixed(1)},${(H-2-(v/mx)*(H-4)).toFixed(1)}`).join(' ');
  return `<svg class="spark" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="var(--s1)" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/></svg>`}
function reportData(){
  const W=wkSorted();if(!W.length)return null;
  const keys=[...new Set(W.map(w=>perKey(w,RP.type)))];if(!keys.includes(RP.key))RP.key=keys[keys.length-1];
  const cur=perWeeks(RP.type,RP.key),prev=prevWeeks(RP.type,RP.key),end=cur[cur.length-1],yr=end.weekEnding.slice(0,4);
  const yearW=W.filter(w=>w.weekEnding.slice(0,4)===yr&&w.weekEnding<=end.weekEnding),last13=W.filter(w=>w.weekEnding<=end.weekEnding).slice(-13);
  const A=agg(cur),P=prev.length?agg(prev):null,Y=agg(yearW);
  const per13=last13.map(w=>agg([w]).C);
  const ks=new Set([...A.C.keys(),...(P?P.C.keys():[])]);
  const rows=[...ks].map(k=>{const c=A.C.get(k)||{h:0,ot:0,st:0,ms:0,who:new Set()},p=P&&P.C.get(k),y=Y.C.get(k);
    return {k,name:clientName(k),freq:clientFreq(k),h:c.h,ot:c.ot,st:c.st,ms:c.ms,n:c.who.size,share:A.T.h?c.h/A.T.h*100:0,vs:P?pct(c.h,p?p.h:0):null,yavg:y?y.h/yearW.length:0,trend:per13.map(m=>(m.get(k)||{h:0}).h)}}).sort((a,b)=>b.h-a.h||a.name.localeCompare(b.name));
  return {keys,cur,prev,end,yr,yearW,A,P,Y,rows,last13}}
function pReports(){
  if(RP.open)return pClientHours();
  const D=reportData();
  const tabs=[['week','Week'],['month','Month'],['quarter','Quarter'],['ytd','Year to date']];
  if(!D){$('#main').innerHTML=`<div class="bar"><h1>Client hours</h1></div><div class="card ph"><div class="ic">${ic('chart',28)}</div><h2>No payroll weeks yet</h2><p>Upload a payroll sheet and its hours show here.</p></div>`;return}
  const {A,P,rows}=D,T=A.T,avgW=D.Y.T.h/D.yearW.length;
  $('#main').innerHTML=`<div class="bar rbar"><h1>Client hours</h1><div class="seg" role="tablist">${tabs.map(([v,l])=>`<button role="tab" aria-selected="${RP.type===v}" class="${RP.type===v?'on':''}" data-rt2="${v}">${l}</button>`).join('')}</div>
   <select class="inp sm rsel" id="rk" aria-label="Period">${[...D.keys].reverse().map(k=>`<option value="${esc(k)}" ${k===RP.key?'selected':''}>${esc(perLabel(RP.type,k))}</option>`).join('')}</select>
   <button class="b sec" id="rcsv">${ic('doc',16)} Export CSV</button></div>
  <p class="lede">${esc(perLabel(RP.type,RP.key))} · ${D.cur.length} payroll week${D.cur.length>1?'s':''}. Hours worked plus overtime, from each sheet. No pay amounts.</p>
  <div class="rtiles">
   <div class="card rt"><span>Total hours</span><b>${h1(T.h)}</b><small>${P?pctHtml(pct(T.h,P.T.h))+' vs previous':'No previous period'}</small></div>
   <div class="card rt"><span>Weekly average, ${D.yr}</span><b>${h1(avgW)}</b><small>${D.yearW.length} week${D.yearW.length>1?'s':''}</small></div>
   <div class="card rt"><span>Workers with hours</span><b>${T.who.size}</b><small>${P?`<span class="${T.who.size>=P.T.who.size?'up':'dn'}">${T.who.size>=P.T.who.size?'+':'−'}${Math.abs(T.who.size-P.T.who.size)}</span> vs previous · `:''}${T.rows} timesheet rows</small></div>
   <div class="card rt"><span>Avg hours per worker</span><b>${T.who.size?h1(T.h/T.who.size):'—'}</b><small>this period</small></div>
   <div class="card rt"><span>Overtime share</span><b>${T.h?(T.ot/T.h*100).toFixed(1):'0.0'}%</b><small>${h1(T.ot)} OT hours</small></div>
  </div>
  <div class="card rtab"><div class="rth"><h2>Hours by client</h2><span class="note">Sorted by hours · tap a client for weekly detail</span></div>
   <div class="tscroll"><table class="ht hm"><thead><tr><th class="l">Client</th><th>Hours</th><th class="l sh">Share</th><th>vs prev.</th><th>OT</th><th>Workers</th><th>Hrs / worker</th><th>${D.yr} wk avg</th><th class="l">Last 13 weeks</th></tr></thead>
   <tbody>${rows.map((r,i)=>`<tr data-cl="${esc(r.k)}" tabindex="0"><td class="l"><span class="rk">${i+1}</span><b>${esc(r.name)}</b>${r.freq==='biweekly'?' <span class="t gr">Biweekly</span>':''}</td><td class="mono"><b>${h1(r.h)}</b></td><td class="l sh"><span class="shb"><i style="width:${Math.max(r.share,r.h?1:0).toFixed(1)}%"></i></span><small>${r.share.toFixed(1)}%</small></td><td>${pctHtml(r.vs)}</td><td class="mono">${h1(r.ot)}</td><td class="mono">${r.n}</td><td class="mono">${r.n?h1(r.h/r.n):'—'}</td><td class="mono">${h1(r.yavg)}</td><td class="l">${spark(r.trend)}</td></tr>`).join('')}</tbody>
   <tfoot><tr><td class="l"><b>All clients</b></td><td class="mono"><b>${h1(T.h)}</b></td><td class="l sh"><small>100%</small></td><td>${P?pctHtml(pct(T.h,P.T.h)):'<span class="mute">—</span>'}</td><td class="mono">${h1(T.ot)}</td><td class="mono">${T.who.size}</td><td class="mono">${T.who.size?h1(T.h/T.who.size):'—'}</td><td class="mono">${h1(avgW)}</td><td></td></tr></tfoot></table></div>
   <div class="rcards">${rows.map((r,i)=>`<button class="rcd" data-cl="${esc(r.k)}"><div class="rcd1"><span class="rk">${i+1}</span><b>${esc(r.name)}</b><b class="mono">${h1(r.h)} h</b></div><span class="shb"><i style="width:${Math.max(r.share,r.h?1:0).toFixed(1)}%"></i></span><div class="rcd2"><span>${r.share.toFixed(1)}% · ${pctHtml(r.vs)} vs prev.</span><span>${r.n} workers · OT ${h1(r.ot)}</span></div></button>`).join('')}</div>
  </div>`;
  $('#main').querySelectorAll('[data-rt2]').forEach(b=>b.onclick=()=>{const end=reportData().end;RP.type=b.dataset.rt2;RP.key=perKey(end,RP.type);pReports()});
  $('#rk').onchange=e=>{RP.key=e.target.value;pReports()};
  $('#main').querySelectorAll('[data-cl]').forEach(r=>{const go=()=>{RP.open=r.dataset.cl;pReports();window.scrollTo(0,0)};r.onclick=go;r.onkeydown=e=>{if(e.key==='Enter')go()}});
  $('#rcsv').onclick=()=>saveCsv(`JIB client hours ${RP.type} ${RP.key}.csv`,[['Client','Pay frequency','Hours (regular + OT)','Share %','vs previous %','OT hours','Stat hours','Missing hours','Workers with hours','Hours per worker',`${D.yr} weekly average`],...rows.map(r=>[r.name,r.freq,r2(r.h),r.share.toFixed(1),r.vs===null?'':r.vs===Infinity?'new':r.vs.toFixed(1),r2(r.ot),r2(r.st),r2(r.ms),r.n,r.n?r2(r.h/r.n):'',r2(r.yavg)]),['All clients','',r2(T.h),'100','',r2(T.ot),r2(T.st),r2(T.ms),T.who.size,T.who.size?r2(T.h/T.who.size):'',r2(avgW)]]);
}
function pClientHours(){
  const k=RP.open,W=wkSorted();const D=reportData();const end=D?D.end:null;
  const weeks=W.filter(w=>!end||w.weekEnding<=end.weekEnding).slice(-26);
  const per=weeks.map(w=>{const a=agg([w]),c=a.C.get(k)||{h:0,ot:0,st:0,ms:0,who:new Set()};return {w,h:c.h,ot:c.ot,st:c.st,ms:c.ms,n:c.who.size}});
  const miss=hourLines(weeks).filter(x=>x.k===k&&x.ms>0).sort((a,b)=>b.w.weekEnding.localeCompare(a.w.weekEnding));
  const tot=sum(per,x=>x.h);
  $('#main').innerHTML=`<div class="crumb"><a href="#reports" id="back">Client hours</a> / ${esc(clientName(k))}</div>
  <div class="bar"><h1>${esc(clientName(k))}</h1><span class="t gr">${clientFreq(k)==='biweekly'?'Biweekly':'Weekly'}</span><div class="barr"><button class="b sec" id="ccsv">${ic('doc',16)} Export CSV</button></div></div>
  <p class="lede">Last ${per.length} payroll week${per.length>1?'s':''} up to ${end?esc(end.code):''} · ${h1(tot)} hours. Stat and missing hours are drawn as their own lines. Missing hours count in the week they are paid.</p>
  <div class="card"><div class="lgd"><span><i style="background:var(--s1)"></i>Hours (regular + OT)</span><span><i style="background:var(--s2)"></i>Stat hours</span><span><i style="background:var(--s3)"></i>Missing hours</span></div><div class="chart" id="chart"></div></div>
  <div class="rgrid" style="margin-top:18px"><div class="card rtab"><h2>By week</h2><div class="tscroll"><table class="ht hw"><thead><tr><th class="l">Week</th><th>Hours</th><th>OT</th><th>Stat</th><th>Missing</th><th>Workers</th></tr></thead><tbody>${[...per].reverse().map(x=>`<tr><td class="l"><span class="wk">${esc(x.w.code)}</span></td><td class="mono"><b>${h1(x.h)}</b></td><td class="mono">${h1(x.ot)}</td><td class="mono">${h1(x.st)}</td><td class="mono">${h1(x.ms)}</td><td class="mono">${x.n}</td></tr>`).join('')}</tbody></table></div></div>
   <div class="card"><h2>Missing hours</h2><p class="note" style="margin:2px 0 10px">Each row's Comments from the sheet.</p>${miss.length?miss.map(x=>`<div class="arow"><div class="ainfo"><div class="mline"><span class="wk">${esc(x.w.code)}</span><span class="nm">${esc(x.l.nm)}</span><b class="mono">${h1(x.ms)} h</b></div><small>${x.l.cmt?esc(x.l.cmt):'No comment on the sheet'}</small></div></div>`).join(''):'<p class="note">No missing hours in these weeks.</p>'}</div></div>`;
  $('#back').onclick=e=>{e.preventDefault();RP.open='';pReports()};
  $('#ccsv').onclick=()=>saveCsv(`JIB client hours ${clientName(k)}.csv`,[['Week','Week ending','Hours (regular + OT)','OT hours','Stat hours','Missing hours','Workers with hours'],...[...per].reverse().map(x=>[x.w.code,x.w.weekEnding,r2(x.h),r2(x.ot),r2(x.st),r2(x.ms),x.n])]);
  drawChart($('#chart'),per);
}
function drawChart(el,per){
  if(!el)return;const S3=[['h','var(--s1)','Hours'],['st','var(--s2)','Stat'],['ms','var(--s3)','Missing']];
  const render=()=>{const Wd=Math.max(200,el.clientWidth),H=Wd<520?200:240,L=44,R=12,T=12,B=26,iw=Wd-L-R,ih=H-T-B,n=per.length;
    const mx=Math.max(1,...per.map(x=>Math.max(x.h,x.st,x.ms)));const step=Math.pow(10,Math.floor(Math.log10(mx)));const top=Math.ceil(mx/step)*step;
    const X=i=>L+(n>1?i*iw/(n-1):iw/2),Y=v=>T+ih-(v/top)*ih;
    const ticks=[0,top/2,top];const every=Math.ceil(n/(Wd<520?5:9));
    let s=`<svg width="${Wd}" height="${H}" viewBox="0 0 ${Wd} ${H}" role="img" aria-label="Weekly hours chart">`;
    s+=ticks.map(t=>`<line x1="${L}" x2="${Wd-R}" y1="${Y(t)}" y2="${Y(t)}" stroke="var(--line)" stroke-width="1"/><text x="${L-8}" y="${Y(t)+4}" text-anchor="end" class="ax">${t>=1000?(t/1000)+'k':t}</text>`).join('');
    s+=per.map((x,i)=>i%every===0||i===n-1?`<text x="${X(i)}" y="${H-6}" text-anchor="middle" class="ax">${esc(x.w.code.replace('WE',''))}</text>`:'').join('');
    for(const [f,c] of S3){s+=`<polyline points="${per.map((x,i)=>`${X(i).toFixed(1)},${Y(x[f]).toFixed(1)}`).join(' ')}" fill="none" stroke="${c}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
      if(n)s+=`<circle cx="${X(n-1)}" cy="${Y(per[n-1][f])}" r="4" fill="${c}" stroke="var(--card)" stroke-width="2"/>`}
    s+=`<line id="xh" x1="0" x2="0" y1="${T}" y2="${T+ih}" stroke="var(--ink2)" stroke-width="1" stroke-dasharray="3 3" visibility="hidden"/>`;
    const hw=n>1?iw/(n-1)/2:iw/2;s+=per.map((x,i)=>{const a=Math.max(L,X(i)-hw),z=Math.min(Wd-R,X(i)+hw);return `<rect data-i="${i}" x="${a}" y="${T}" width="${z-a}" height="${ih}" fill="transparent"/>`}).join('');
    s+='</svg><div class="ctip" hidden></div>';el.innerHTML=s;
    const tip=el.querySelector('.ctip'),xh=el.querySelector('#xh');
    el.querySelectorAll('rect[data-i]').forEach(r=>{const show=()=>{const i=+r.dataset.i,x=per[i];xh.setAttribute('x1',X(i));xh.setAttribute('x2',X(i));xh.setAttribute('visibility','visible');
      tip.innerHTML=`<b>${esc(x.w.code)}</b>${S3.map(([f,c,l])=>`<span><i style="background:${c}"></i>${l}<b class="mono">${h1(x[f])}</b></span>`).join('')}`;tip.hidden=false;
      const px=X(i);tip.style.left=Math.min(Math.max(0,px-70),Wd-150)+'px'};r.onmouseenter=show;r.onclick=show});
    el.onmouseleave=()=>{tip.hidden=true;xh.setAttribute('visibility','hidden')}};
  render();if(window.ResizeObserver){let lw=el.clientWidth;new ResizeObserver(()=>{if(Math.abs(el.clientWidth-lw)>4){lw=el.clientWidth;render()}}).observe(el)}
}
async function saveCsv(name,rows){const q=v=>{const s=String(v??'');return /[",\n]/.test(s)?`"${s.replace(/"/g,'""')}"`:s};const csv=rows.map(r=>r.map(q).join(',')).join('\r\n');
  download(name.replace(/[\\/:*?"<>|]/g,'-'),new Blob(['﻿'+csv],{type:'text/csv'}));flash('CSV saved.')}

/* ---------- step 6: audit log ---------- */
let AQ={q:'',cat:'all',by:'',from:'',to:''},aShow=100;
const ACAT={money:/collect|void|return|recall|hold|undone/i,payroll:/payroll/i,admins:/admin|pin|superadmin|recovery|device/i};
function catOf(a){if(a.cat)return a.cat;for(const [k,r] of Object.entries(ACAT))if(r.test(a.action))return k;return 'other'}
function pAudit(){
  const all=S.audit||[];const q=AQ.q.trim().toLowerCase();
  const L=all.filter(a=>(AQ.cat==='all'||catOf(a)===AQ.cat)&&(!AQ.by||a.by===AQ.by)&&(!AQ.from||isoDay(a.t)>=AQ.from)&&(!AQ.to||isoDay(a.t)<=AQ.to)&&(!q||(a.action+' '+a.detail+' '+a.by).toLowerCase().includes(q)));
  const who=[...new Set(all.map(a=>a.by))];const cnt=k=>all.filter(a=>k==='all'||catOf(a)===k).length;
  const days=new Map();for(const a of L.slice(0,aShow)){const d=isoDay(a.t);if(!days.has(d))days.set(d,[]);days.get(d).push(a)}
  const today=isoDay(Date.now()),tag={money:'g',payroll:'b',admins:'v',other:'gr'};
  $('#main').innerHTML=`<div class="bar"><h1>Audit log</h1><div class="barr"><button class="b sec" id="acsv">${ic('doc',16)} Export CSV</button></div></div>
  <p class="lede">Money, payroll and admin events only. Logins, searches, page views and notes are not recorded. Entries can't be edited or deleted.</p>
  <div class="srow"><div class="sbox big"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg><input id="aq" placeholder="Search cheque #, R- number, name or admin" value="${esc(AQ.q)}" autocomplete="off" spellcheck="false"></div></div>
  <div class="frow" style="margin:0 0 10px">${[['all','All'],['money','Money'],['payroll','Payroll'],['admins','Admins']].map(([v,l])=>`<button class="fchip ${AQ.cat===v?'on':''}" data-ac="${v}">${l} · ${cnt(v)}</button>`).join('')}</div>
  <div class="afl"><select class="inp sm" id="aby" aria-label="Admin"><option value="">Any admin</option>${who.map(n=>`<option ${AQ.by===n?'selected':''}>${esc(n)}</option>`).join('')}</select><label>From <input class="inp sm" type="date" id="afr" value="${esc(AQ.from)}"></label><label>to <input class="inp sm" type="date" id="ato" value="${esc(AQ.to)}"></label>${AQ.by||AQ.from||AQ.to||AQ.q||AQ.cat!=='all'?'<button class="lnk" id="ars">Reset</button>':''}</div>
  ${L.length?[...days].map(([d,as])=>`<div class="rday"><span>${d===today?'Today':niceDate(d,{weekday:'short',month:'short',day:'numeric',year:'numeric'})}</span><span>${as.length} event${as.length>1?'s':''}</span></div><div class="card rlist">${as.map(a=>`<div class="arow alog"><span class="atime mono">${new Date(a.t).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})}</span><div class="ainfo"><div><b>${esc(a.action)}</b> <span class="t ${tag[catOf(a)]}">${({money:'Money',payroll:'Payroll',admins:'Admins',other:'Other'})[catOf(a)]}</span></div><small>${linkify(a.detail)}</small></div><span class="aby">${esc(a.by)}</span></div>`).join('')}</div>`).join('')+(L.length>aShow?`<button class="b sec" id="amore" style="width:100%;margin-top:12px">Show ${Math.min(100,L.length-aShow)} more of ${L.length-aShow}</button>`:'')
   :`<div class="ready"><b>No events match</b><p>Try another search or filter.</p></div>`}`;
  const q2=$('#aq');q2.oninput=()=>{AQ.q=q2.value;aShow=100;const p=q2.selectionStart;pAudit();const n=$('#aq');n.focus();n.setSelectionRange(p,p)};
  $('#main').querySelectorAll('[data-ac]').forEach(b=>b.onclick=()=>{AQ.cat=b.dataset.ac;aShow=100;pAudit()});
  $('#aby').onchange=e=>{AQ.by=e.target.value;pAudit()};$('#afr').onchange=e=>{AQ.from=e.target.value;pAudit()};$('#ato').onchange=e=>{AQ.to=e.target.value;pAudit()};
  const rs=$('#ars');if(rs)rs.onclick=()=>{AQ={q:'',cat:'all',by:'',from:'',to:''};pAudit()};
  const mo=$('#amore');if(mo)mo.onclick=()=>{aShow+=100;pAudit()};
  $('#acsv').onclick=()=>saveCsv(`JIB audit log ${isoDay(Date.now())}.csv`,[['Date','Time','Admin','Event','Details'],...L.map(a=>{const d=new Date(a.t);return [isoDay(a.t),d.toLocaleTimeString('en-CA',{hour:'2-digit',minute:'2-digit'}),a.by,a.action,a.detail]})]);
}
function linkify(t){return esc(t).replace(/\b([RV]-[A-Z0-9]{6})\b/g,'<a class="lnk" href="#receipt-$1">$1</a>')}

/* ---------- counter: type, tap, done ---------- */
let autoT=null,lastAuto='';
function pCounter(){
  const weeks=[...S.weeks].sort((a,b)=>b.weekEnding.localeCompare(a.weekEnding));
  const clients=new Map();S.weeks.forEach(w=>w.lines.forEach(l=>{if(l.cl&&isPaid(l)){const k=normName(l.cl);if(!clients.has(k))clients.set(k,l.cl.trim())}}));
  const nF=Object.keys(F0).filter(k=>k!=='q'&&F[k]!==F0[k]).length;
  const chip=(k,v,l)=>`<button class="fchip ${F[k]===v?'on':''}" data-fk="${k}" data-fv="${esc(v)}">${l}</button>`;
  const tog=(k,l)=>`<button class="fchip ${F[k]?'on':''}" data-tg="${k}">${F[k]?'✓ ':''}${l}</button>`;
  $('#main').innerHTML=`<div class="srow"><div class="sbox big"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg><input id="q" placeholder="Name, JIG ID or cheque #" value="${esc(F.q)}" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="go"><button class="qx" id="qx" ${F.q?'':'hidden'} aria-label="Clear">✕</button></div>
   <button class="ib" id="qr" title="Scan a worker's QR" aria-label="Scan QR">${ic('scan',20)}</button>
   <button class="ib ${nF?'on':''}" id="fbtn" aria-label="Filters"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 6h16M7 12h10M10 18h4"/></svg>${nF?`<em>${nF}</em>`:''}</button></div>
  ${moreOpen?`<div class="fpanel card">
   <div class="frow"><select class="sel" id="fw"><option value="">All weeks</option>${weeks.map(w=>`<option value="${w.id}" ${F.week===w.id?'selected':''}>${esc(w.code)} · ${niceDate(w.weekEnding,{month:'short',day:'numeric'})}</option>`).join('')}</select>
    <select class="sel" id="fc"><option value="">All clients</option>${[...clients].sort((a,b)=>a[1].localeCompare(b[1])).map(([k,v])=>`<option value="${esc(k)}" ${F.client===k?'selected':''}>${esc(v)}</option>`).join('')}</select></div>
   <div class="frow"><span class="fl">Status</span>${[['uncollected','Uncollected'],['hold','On hold'],['collected','Collected'],['void','Voided'],['returned','Returned'],['recalled','Recalled'],['any','Any']].map(([v,l])=>chip('status',v,l)).join('')}</div>
   <div class="frow"><span class="fl">Paid by</span>${[['CHQ','Cheque'],['DD','Direct deposit'],['TP','Telepay'],['ALL','Any']].map(([v,l])=>chip('pay',v,l)).join('')}</div>
   <div class="frow"><span class="fl">Only</span>${tog('old','5 months or older')}${tog('ret','Returned before')}${tog('nojig','No JIG ID')}</div>
   <div class="mgrid"><div><label for="fe">Emp No.</label><input class="inp" id="fe" value="${esc(F.emp)}"></div><div><label for="fr">Receipt no.</label><input class="inp" id="fr" value="${esc(F.receipt)}" placeholder="R-…"></div>
    <div><label for="fb">Handed out by</label><select class="inp" id="fb"><option value="">Any admin</option>${STAFF.map(a=>`<option ${F.by===a.name?'selected':''}>${esc(a.name)}</option>`).join('')}</select></div>
    <div><label for="ff">Picked up from</label><input class="inp" type="date" id="ff" value="${esc(F.from)}"></div><div><label for="ft">to</label><input class="inp" type="date" id="ft" value="${esc(F.to)}"></div></div>
   <div class="frow" style="justify-content:space-between"><span class="note">Receipt, admin and pickup-date filters apply to collected cheques. Pick Collected or Any status.</span><span>${nF?'<button class="lnk" id="rs">Reset</button> · ':''}<button class="lnk" id="fdone">Done</button></span></div></div>`:
   nF?`<div class="fsum">${fSummary()} <button class="lnk" id="rs">Reset</button></div>`:''}
  <div id="res"></div>`;
  paintResults();wireCounter();
}
function fSummary(){const W=S.weeks.find(w=>w.id===F.week);const p=[];if(W)p.push(W.code);if(F.client)p.push(F.client.toLowerCase());if(F.status!=='uncollected')p.push(F.status==='any'?'any status':F.status);if(F.pay!=='CHQ')p.push(({DD:'direct deposit',TP:'Telepay',ALL:'any pay method'})[F.pay]);if(F.old)p.push('5+ months');if(F.ret)p.push('returned before');if(F.nojig)p.push('no JIG ID');if(F.emp)p.push('Emp '+F.emp);if(F.receipt)p.push(F.receipt);if(F.by)p.push('by '+F.by);if(F.from||F.to)p.push('picked up '+(F.from||'…')+' to '+(F.to||'…'));return 'Showing: '+esc(p.join(' · '))}
function paintResults(){
  const el=$('#res');if(!el)return;
  if(!S.weeks.length){el.innerHTML=`<div class="card ph"><div class="ic">${ic('up',28)}</div><h2>No payroll weeks yet</h2><p>Upload a payroll sheet first. <a class="lnk" href="#payroll">Go to Payroll uploads</a></p></div>`;return}
  const q=F.q.trim(),nF=Object.keys(F0).some(k=>k!=='q'&&F[k]!==F0[k]);
  if(!q&&!nF){const u=allLines().filter(x=>statusOf(x.l)==='uncollected');
    el.innerHTML=`<div class="ready"><b>Who's picking up?</b><p>Type a few letters of their name, their JIG ID or a cheque number. <span class="kbdl">Tap a worker to put all their cheques in the cart.</span></p>
    <div class="howto"><div><i>1</i>Type a name</div><div><i>2</i>Tap the worker</div><div><i>3</i>Hand over</div></div>
    <p class="note">${u.length} uncollected cheques · ${money(sum(u,x=>x.l.net))} · ${S.weeks.length} week${S.weeks.length>1?'s':''} searched</p></div>`;return}
  const R=runSearch(),G=R.groups;let h='';
  if(q&&phoneLike(q)){const qd=q.replace(/\D/g,'').replace(/^1(?=\d{10}$)/,''),P=(S.receipts||[]).filter(r=>!isVoid(r)&&String(C_(r).phone).replace(/\D/g,'').includes(qd)).sort((a,b)=>b.at-a.at);
    h+=P.length?`<div class="rday"><span>Past pickups by this phone</span><span>${P.length}</span></div><div class="card rlist" style="margin-bottom:12px">${P.slice(0,10).map(rcptRow).join('')}</div>`:`<div class="alert b" style="margin-bottom:10px">No past pickups by that phone number. Payroll sheets have no phone numbers, so a phone search only finds people who collected before.</div>`}
  if(!G.length){el.innerHTML=h+`<div class="ready"><b>No match${q?` for "${esc(q)}"`:''}</b><p>${F.status==='uncollected'&&F.pay==='CHQ'?'Only uncollected cheques are shown. Check the spelling, or open filters and pick "Any" status.':'Try fewer filters.'}</p></div>`;return}
  const add=F.pay==='CHQ'||F.pay==='ALL';
  h+=G.slice(0,grpShow).map((g,gi)=>{
    const ids=g.addable.map(r=>cid(r.w,r.l)),inN=ids.filter(inCart).length,all=ids.length&&inN===ids.length;
    const [bg,fg]=pal(g.k);
    const chips=g.rows.map(({l,w})=>{const s=statusOf(l),id=cid(w,l),unc=l.st==='uncollected'&&l.mode==='CHQ',stale=unc&&STALE(w),nk=unc&&!stale?needsOk(l):null,ok=unc&&!stale,on=ok&&inCart(id),mo=monthsOld(w);
      const flag=stale?'<u class="rd">6+ mo · reissue</u>':nk?`<u>${esc(nk.t)}</u>`:mo>=5&&ok?'<u>5+ mo</u>':l.rcl==='waiting'?'<u class="rd">Recalled</u>':'';
      return `<button class="qc ${on?'on':''} ${ok?'':'off'} ${nk&&!on?'chk':''}" ${ok?`data-one="${esc(id)}"`:stale?`data-stale="${esc(l.chq)}"`:'disabled'} title="${esc(l.cl.trim())}${l.hrs?` · ${+l.hrs.toFixed(2)} h × ${money(l.rate)}`:''}"><span class="wk">${esc(w.code)}</span><span class="mono n">${l.mode==='CHQ'?'#'+esc(l.chq):esc(MODE_L[l.mode]||'')}</span><b class="mono">${money(l.net)}</b>${on?'<i>✓</i>':ok?(nk?'<i>!</i>':'<i>+</i>'):stale?'':`<small>${s==='paid'?'':esc(({collected:'Collected',void:'Void',hold:'On hold'})[s]||s)}</small>`}${flag}</button>`}).join('');
    const ck=g.check.filter(r=>!inCart(cid(r.w,r.l)));const extra=[ck.length?`${ck.length} ${ck.length>1?'need':'needs'} a check (${[...new Set(ck.map(r=>needsOk(r.l).t.toLowerCase()))].join(', ')}): tap ${ck.length>1?'them':'it'} to add anyway`:'',g.stale.length?`${g.stale.length} over 6 months old: ask payroll to reissue`:''].filter(Boolean);
    return `<div class="wcard ${all?'in':''} ${gi===0&&q?'lead':''}" ${ids.length&&add?`data-grp="${esc(ids.join(','))}" data-name="${esc(g.name)}" tabindex="0" role="button"`:''}>
     <div class="wtop"><div class="av" style="background:${bg};color:${fg}">${esc(initials(g.name))}</div>
      <div class="who"><b>${esc(g.name)}</b><small>${g.jig?`JIG ${esc(g.jig)}`:'No JIG ID'} · ${esc(g.clients.join(', '))}${g.emp?` · Emp ${esc(g.emp)}`:''}</small></div>
      <div class="wact"><div class="wa1">${ids.length&&add?(all?'<span class="ok">✓ In cart</span>':`<span class="plus">+ ${inN?`Add ${ids.length-inN} more`:`Add ${ids.length===1?'':'all '+ids.length}`}</span>`):'<span class="none">Nothing to add</span>'}<button class="wdots" data-acts="${esc(g.k)}" aria-label="Cheque actions for ${esc(g.name)}" title="Hold, return, recall">${ic('dots',18)}</button></div>${ids.length&&add?(all?'<small>tap to remove</small>':`<small class="mono">${money(sum(g.addable.filter(r=>!inCart(cid(r.w,r.l))),r=>r.l.net))}</small>`):''}</div></div>
     <div class="qcs">${chips}</div>${extra.length?`<p class="qnote">${esc(extra.join(' · '))}</p>`:''}</div>`}).join('');
  if(G.length>grpShow)h+=`<button class="b sec" id="gmore" style="width:100%">Show ${Math.min(25,G.length-grpShow)} more of ${G.length-grpShow}</button>`;
  if(q&&G.length)h+=`<p class="note tip">Enter adds the top worker. Tap a single cheque to add or remove just that one.</p>`;
  el.innerHTML=h;wireRes();
  // exact cheque number or JIG ID with one result: add straight away
  clearTimeout(autoT);
  const qd=q.replace(/[#\s]/g,'');
  if(/^\d{4,}$/.test(qd)&&G.length===1&&lastAuto!==qd){const g=G[0];const hit=g.rows.filter(r=>r.l.chq===qd);const exactJig=g.jig&&jigKey(g.jig)===qd.replace(/^0+/,'');
    const ids=(hit.length?hit:exactJig?g.addable:[]).filter(r=>r.l.st==='uncollected'&&r.l.mode==='CHQ'&&!STALE(r.w)&&!needsOk(r.l)).map(r=>cid(r.w,r.l)).filter(id=>!inCart(id));
    if(ids.length)autoT=setTimeout(()=>{lastAuto=qd;addIds(ids,g.name);toastUndo(`Added ${hit.length?'#'+qd:ids.length+' cheque'+(ids.length>1?'s':'')} for ${g.name}`,()=>removeIds(ids));const qi=$('#q');if(qi)qi.select()},500)}
}
function tapGroup(el){
  const ids=el.dataset.grp.split(','),all=ids.every(inCart),name=el.dataset.name;
  if(all){removeIds(ids);toastUndo(`Removed ${name}`,()=>addIds(ids,name))}
  else{const nu=ids.filter(id=>!inCart(id));addIds(ids,name);toastUndo(`Added ${nu.length} cheque${nu.length>1?'s':''} for ${name}`,()=>removeIds(nu));const q=$('#q');if(q&&matchMedia('(min-width:861px)').matches){q.focus();q.select()}}
}
function wireCounter(){
  const q=$('#q');
  q.oninput=()=>{F.q=q.value;grpShow=25;lastAuto='';$('#qx').hidden=!q.value;paintResults()};
  q.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();const t=$('#res [data-grp]');if(t)tapGroup(t)}if(e.key==='Escape'){q.value='';q.oninput()}};
  if(matchMedia('(min-width:861px)').matches)q.focus();
  $('#qx').onclick=()=>{q.value='';q.oninput();q.focus()};
  $('#qr').onclick=()=>flash('Scanning a worker\'s QR comes with the worker portal (Phase 2).');
  $('#fbtn').onclick=()=>{moreOpen=!moreOpen;pCounter()};
  const on=(id,ev,fn)=>{const el=$('#'+id);if(el)el[ev]=fn};
  on('fw','onchange',e=>{F.week=e.target.value;pCounter()});on('fc','onchange',e=>{F.client=e.target.value;pCounter()});
  $('#main').querySelectorAll('[data-fk]').forEach(b=>b.onclick=()=>{F[b.dataset.fk]=b.dataset.fv;grpShow=25;pCounter()});
  $('#main').querySelectorAll('[data-tg]').forEach(b=>b.onclick=()=>{F[b.dataset.tg]=!F[b.dataset.tg];pCounter()});
  on('rs','onclick',()=>{F={...F0,q:F.q};pCounter()});on('fdone','onclick',()=>{moreOpen=false;pCounter()});
  [['fe','emp'],['fr','receipt'],['fb','by'],['ff','from'],['ft','to']].forEach(([id,k])=>on(id,'onchange',e=>{F[k]=e.target.value;pCounter()}));
}
function wireRes(){
  $('#res').querySelectorAll('[data-grp]').forEach(el=>{el.onclick=e=>{if(e.target.closest('[data-one],[data-stale],[data-acts]'))return;tapGroup(el)};el.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();tapGroup(el)}}});
  $('#res').querySelectorAll('[data-one]').forEach(b=>b.onclick=e=>{e.stopPropagation();const id=b.dataset.one;if(inCart(id))return removeIds([id]);const r=findRef(id);if(r&&needsOk(r.l))return addAnyway(id);addIds([id])});
  $('#res').querySelectorAll('[data-stale]').forEach(b=>b.onclick=e=>{e.stopPropagation();flash(`#${b.dataset.stale} is over 6 months old. Ask payroll to reissue.`)});
  $('#res').querySelectorAll('[data-acts]').forEach(b=>b.onclick=e=>{e.stopPropagation();openActs(b.dataset.acts)});
  const gm=$('#gmore');if(gm)gm.onclick=()=>{grpShow+=25;paintResults()};
}
document.addEventListener('keydown',e=>{if(e.key==='/'&&me&&route==='counter'&&!/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)&&$('#scrim').hidden){e.preventDefault();const q=$('#q');q&&q.focus()}});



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
function fromHash() {
  const h = location.hash.slice(1);
  const m = h.match(/^cart-(C-[A-Z0-9]{4,8})$/);
  if (m) { if (me && S.loaded) openSharedCart(m[1]); else pendingCart = m[1]; route = 'counter'; history.replaceState(null, '', '#counter'); return; }
  if (h) route = h;
}
addEventListener('hashchange', () => { fromHash(); if (me) { window.scrollTo(0, 0); if (route === 'staff') pStaffReload(); else renderApp(); } });
fromHash();
boot();
