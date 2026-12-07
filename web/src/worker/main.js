// JobsInBrantford worker portal (Phase 2). Step 1: sign in with an email code, home screen,
// and "Add to home screen" help for iPhone and Android.
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/inter/800.css';
import '@fontsource/jetbrains-mono/500.css';
import './app.css';
import { sb, sendCode, verifyCode, call } from './api.js';

const CODE_LEN = 6;
const RESEND_WAIT = 60;
const REG_URL = 'https://registration.jobsingta.com/OHRM_BRANTFORD/sign-up';
const HINT_KEY = 'jib.install.notnow';
const HINT_AGAIN_DAYS = 14;

/* ---------- helpers ---------- */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = s => document.querySelector(s);
const root = () => $('#root');
const okEmail = e => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
let toastT;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 3200);
}
const LS = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) {} },
};

const I = {
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  back: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
  check: '<path d="M5 12.5 10 17 19 7"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.5v.5"/>',
  ext: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  pin: '<path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  share: '<path d="M12 3v12M8 7l4-4 4 4"/><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"/>',
  plus: '<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8v8M8 12h8"/>',
  kebab: '<circle cx="12" cy="5" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="19" r="1.6" fill="currentColor" stroke="none"/>',
  dots: '<circle cx="5" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.6" fill="currentColor" stroke="none"/>',
  phone: '<rect x="7" y="2" width="10" height="20" rx="2.5"/><path d="M11 18h2"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
  doc: '<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5"/>',
  card: '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M7 15h4"/>',
};
const ic = (n, s = 18) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[n]}</svg>`;
const LOGO = `<div class="logo"><i>JiB</i>JobsInBrantford</div>`;

/* ---------- device / install ---------- */
const UA = navigator.userAgent;
const isIOS = /iPhone|iPad|iPod/.test(UA) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isAndroid = /Android/.test(UA);
const isMobile = isIOS || isAndroid;
const iosOtherBrowser = isIOS && /CriOS|FxiOS|EdgiOS|OPiOS/.test(UA);
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
let deferredPrompt = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredPrompt = e; if (S.view === 'home') render(); });
addEventListener('appinstalled', () => { deferredPrompt = null; LS.set(HINT_KEY, 'installed'); closeSheet(); if (S.view === 'home') render(); toast('Added to your home screen.'); });

function showInstallCard() {
  if (isStandalone() || !isMobile) return false;
  const v = LS.get(HINT_KEY);
  if (v === 'installed') return false;
  if (v && Date.now() - Number(v) < HINT_AGAIN_DAYS * 864e5) return false;
  return true;
}

/* ---------- state ---------- */
const S = { view: 'loading', email: '', code: '', busy: false, err: '', note: '', me: null, resendAt: 0 };
let resendTimer;

function set(patch) { Object.assign(S, patch); render(); }

/* ---------- views ---------- */
function vLoading() {
  return `<div class="center"><div class="spin" role="status" aria-label="Loading"></div></div>`;
}

function vEmail() {
  return `
  <div class="hero sm">${LOGO}
    <h1>Sign in or sign up</h1>
    <p>Use your own email. We'll send you a 6-digit code. There's no password to remember.</p>
  </div>
  <main class="wrap">
    <form class="card" id="f-email" novalidate>
      ${S.note ? `<div class="banner amber">${ic('info', 16)}<span>${esc(S.note)}</span></div>` : ''}
      <label class="f" for="email">Your email</label>
      <input class="in" id="email" type="email" inputmode="email" autocomplete="email" autocapitalize="none" spellcheck="false"
        placeholder="name@example.com" value="${esc(S.email)}" ${S.busy ? 'disabled' : ''} required>
      ${S.err ? `<p class="err" role="alert">${esc(S.err)}</p>` : ''}
      <button class="btn g" type="submit" ${S.busy ? 'disabled' : ''}>${S.busy ? 'Sending…' : `Send me a code ${ic('arrow')}`}</button>
      <p class="fine">New here? The same code creates your account.</p>
    </form>
    ${vPickupInfo()}
  </main>`;
}

function vCode() {
  const left = Math.max(0, Math.ceil((S.resendAt - Date.now()) / 1000));
  return `
  <div class="hero sm">${LOGO}
    <h1>Check your email</h1>
    <p>We sent a 6-digit code to <b class="brk">${esc(S.email)}</b>. It comes from cambridge.ohrm@gmail.com.</p>
  </div>
  <main class="wrap">
    <form class="card" id="f-code" novalidate>
      <label class="f" for="code">6-digit code</label>
      <input class="in code mono" id="code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]*"
        maxlength="8" placeholder="••••••" value="${esc(S.code)}" ${S.busy ? 'disabled' : ''} aria-describedby="code-help">
      ${S.err ? `<p class="err" role="alert">${esc(S.err)}</p>` : ''}
      <button class="btn g" type="submit" ${S.busy ? 'disabled' : ''}>${S.busy ? 'Checking…' : 'Sign in'}</button>
      <p class="fine" id="code-help">Can't find it? Check your spam or junk folder. The code works for 1 hour.</p>
      <div class="row2">
        <button class="link" type="button" id="b-other">${ic('back', 16)} Use a different email</button>
        <button class="link" type="button" id="b-resend" ${left ? 'disabled' : ''}>${left ? `Send again in ${left}s` : 'Send a new code'}</button>
      </div>
    </form>
  </main>`;
}

function vPickupInfo() {
  return `
  <section class="card info">
    <h2>Cheque pickup</h2>
    <div class="li">${ic('clock', 18)}<div><b>Monday and Friday, 11 am to 4 pm</b><span>No pickups from 1 to 1:30 pm</span></div></div>
    <div class="li">${ic('pin', 18)}<div><b>Unit 15 Lower, 340 Henry St.</b><span>Brantford, ON N3S 7V9</span></div></div>
  </section>`;
}

function vInstallCard() {
  if (!showInstallCard()) return '';
  return `
  <section class="card install" aria-labelledby="inst-h">
    <div class="inst-ic"><img src="/icons/icon-192.png" alt="" width="44" height="44"></div>
    <div class="inst-tx">
      <h2 id="inst-h">Add JobsInBrantford to your home screen</h2>
      <p>Open it like an app, with one tap. You stay signed in for 30 days.</p>
      <div class="inst-b">
        <button class="btn sm g" id="b-install">${deferredPrompt ? 'Add to home screen' : 'Show me how'}</button>
        <button class="btn sm o" id="b-notnow">Not now</button>
      </div>
    </div>
  </section>`;
}

function vHome() {
  const m = S.me || {};
  const name = m.first_name ? `, ${esc(m.first_name)}` : '';
  const steps = [
    ['about', 'About you', 'Name, birthday, phone, address', 'user'],
    ['documents', 'Documents', 'Photo ID, SIN, work permit if you have one', 'doc'],
    ['pay', 'Pay', 'Cheque, direct deposit or Telepay', 'card'],
  ];
  const done = steps.filter(s => m.steps?.[s[0]]).length;
  const dash = 125.6 - 125.6 * done / 3;
  return `
  <div class="hero">${LOGO}
    <h1>Welcome${name}.<br>Three steps to get paid.</h1>
    <p>Each step saves on its own, so you can stop and come back any time.</p>
  </div>
  <main class="wrap">
    ${vInstallCard()}
    <section class="card">
      <div class="ready">
        <div class="ring"><svg viewBox="0 0 48 48" width="48" height="48"><circle cx="24" cy="24" r="20" fill="none" stroke="#E4E9EF" stroke-width="5"/><circle cx="24" cy="24" r="20" fill="none" stroke="#0F8A64" stroke-width="5" stroke-dasharray="125.6" stroke-dashoffset="${dash}" stroke-linecap="round" transform="rotate(-90 24 24)"/></svg><b>${done} of 3</b></div>
        <div>${done === 3 ? '<span class="pill p-g">Ready to work</span>' : '<span class="pill p-a">Not ready to work yet</span>'}
          <p>Finish all three steps and you're ready for your first shift.</p></div>
      </div>
      <ol class="steps">
        ${steps.map((s, i) => `
        <li class="step">
          <div class="sn">${i + 1}</div>
          <div class="st"><h3>${s[1]}</h3><p>${s[2]}</p></div>
          <span class="pill p-gr">Opens soon</span>
        </li>`).join('')}
      </ol>
    </section>
    <section class="card later">
      <div class="i">${ic('info', 18)}</div>
      <div>
        <h2>Later: full registration</h2>
        <p>You'll also need to finish full registration to get your JIG ID. It can wait until after these steps. Our office adds your JIG ID for you.</p>
        <a class="u mono" href="${REG_URL}" target="_blank" rel="noopener">registration.jobsingta.com/OHRM_BRANTFORD/sign-up ${ic('ext', 13)}</a>
      </div>
    </section>
    ${vPickupInfo()}
    <p class="foot">Signed in as <b class="brk">${esc(m.email || '')}</b> · <button class="link" id="b-out">Sign out</button>
      ${!isStandalone() ? `<br><button class="link" id="b-howto">${ic('phone', 14)} Add to home screen</button>` : ''}</p>
  </main>`;
}

function vError() {
  return `
  <div class="hero sm">${LOGO}<h1>Something went wrong</h1></div>
  <main class="wrap"><div class="card">
    <p class="err" role="alert">${esc(S.err)}</p>
    <button class="btn g" id="b-retry">Try again</button>
    <button class="btn o" id="b-out" style="margin-top:10px">Sign out</button>
  </div></main>`;
}

/* ---------- install sheet ---------- */
function stepsHTML(platform) {
  if (platform === 'ios') {
    return `
    <ol class="how">
      <li><span class="n">1</span><div><b>Open this page in Safari.</b>${iosOtherBrowser ? '<span>You are in another browser. Copy the address and open it in Safari, or use that browser\'s Share button.</span>' : ''}</div></li>
      <li><span class="n">2</span><div><b>Tap the Share button</b> <span class="key">${ic('share', 18)}</span>
        <span>It's at the bottom of the screen (at the top on iPad). If you don't see it, tap <span class="key sm">${ic('dots', 16)}</span> first, then Share.</span></div></li>
      <li><span class="n">3</span><div><b>Tap "Add to Home Screen"</b> <span class="key">${ic('plus', 18)}</span>
        <span>Scroll down the list if you don't see it.</span></div></li>
      <li><span class="n">4</span><div><b>Tap "Add"</b> in the top corner.<span>The JiB icon appears on your home screen.</span></div></li>
    </ol>`;
  }
  return `
  <ol class="how">
    <li><span class="n">1</span><div><b>Open this page in Chrome.</b></div></li>
    <li><span class="n">2</span><div><b>Tap the menu</b> <span class="key">${ic('kebab', 18)}</span><span>The three dots at the top right.</span></div></li>
    <li><span class="n">3</span><div><b>Tap "Add to home screen"</b> or <b>"Install app"</b>.</div></li>
    <li><span class="n">4</span><div><b>Tap "Install"</b> (or "Add").<span>The JiB icon appears on your home screen.</span></div></li>
  </ol>`;
}

let sheetTab = isAndroid ? 'android' : 'ios';
function openSheet() {
  closeSheet();
  const el = document.createElement('div');
  el.className = 'scrim'; el.id = 'sheet';
  el.innerHTML = `
  <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sh-h">
    <div class="grab"></div>
    <div class="sh-top"><h2 id="sh-h">Add to your home screen</h2><button class="x" id="sh-x" aria-label="Close">${ic('x', 20)}</button></div>
    <div class="seg" role="tablist">
      <button role="tab" data-t="ios" aria-selected="${sheetTab === 'ios'}">iPhone / iPad</button>
      <button role="tab" data-t="android" aria-selected="${sheetTab === 'android'}">Android</button>
    </div>
    <div id="sh-body">${stepsHTML(sheetTab)}</div>
    <button class="btn g" id="sh-done">Done</button>
  </div>`;
  document.body.appendChild(el);
  document.body.classList.add('noscroll');
  el.addEventListener('click', e => {
    if (e.target === el || e.target.closest('#sh-x') || e.target.closest('#sh-done')) return closeSheet();
    const t = e.target.closest('[data-t]');
    if (t) {
      sheetTab = t.dataset.t;
      el.querySelectorAll('[data-t]').forEach(b => b.setAttribute('aria-selected', b.dataset.t === sheetTab));
      $('#sh-body').innerHTML = stepsHTML(sheetTab);
    }
  });
  $('#sh-done').focus();
}
function closeSheet() { $('#sheet')?.remove(); document.body.classList.remove('noscroll'); }
addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });

async function install() {
  if (deferredPrompt) {
    const p = deferredPrompt; deferredPrompt = null;
    p.prompt();
    const r = await p.userChoice.catch(() => null);
    if (r?.outcome === 'accepted') LS.set(HINT_KEY, 'installed');
    render();
    return;
  }
  openSheet();
}

/* ---------- actions ---------- */
async function submitEmail() {
  const email = ($('#email')?.value || '').trim().toLowerCase();
  if (!okEmail(email)) return set({ email, err: 'Please enter your full email address, like name@example.com.' });
  set({ email, busy: true, err: '', note: '' });
  try {
    await sendCode(email);
    set({ view: 'code', code: '', busy: false, resendAt: Date.now() + RESEND_WAIT * 1000 });
    tickResend();
  } catch (e) { set({ busy: false, err: e.message }); }
}

async function submitCode() {
  const code = ($('#code')?.value || '').replace(/\D/g, '');
  if (code.length < CODE_LEN) return set({ code, err: `Enter all ${CODE_LEN} digits from the email.` });
  set({ code, busy: true, err: '' });
  try {
    await verifyCode(S.email, code);
    await loadMe();
  } catch (e) { set({ busy: false, err: e.message }); }
}

async function resend() {
  set({ busy: true, err: '' });
  try {
    await sendCode(S.email);
    set({ busy: false, code: '', resendAt: Date.now() + RESEND_WAIT * 1000 });
    toast('New code sent. Use the newest email.');
    tickResend();
  } catch (e) { set({ busy: false, err: e.message }); }
}

function tickResend() {
  clearInterval(resendTimer);
  resendTimer = setInterval(() => {
    if (S.view !== 'code' || Date.now() > S.resendAt) { clearInterval(resendTimer); }
    const b = $('#b-resend'); if (!b) return;
    const left = Math.max(0, Math.ceil((S.resendAt - Date.now()) / 1000));
    b.disabled = left > 0; b.textContent = left ? `Send again in ${left}s` : 'Send a new code';
  }, 1000);
}

async function loadMe() {
  try {
    const me = await call('worker_me');
    set({ view: 'home', me, busy: false, err: '', code: '' });
  } catch (e) {
    if (e.code === 'expired') return signOut('For your safety, please sign in again. We ask every 30 days.');
    if (e.code === '42501') { await sb.auth.signOut().catch(() => {}); return set({ view: 'email', busy: false, err: e.message, me: null }); }
    set({ view: 'error', busy: false, err: e.message });
  }
}

async function signOut(note = '') {
  try { await sb.auth.signOut({ scope: 'local' }); } catch (e) {}
  set({ view: 'email', me: null, code: '', busy: false, err: '', note });
}

/* ---------- render + events ---------- */
function render() {
  const v = { loading: vLoading, email: vEmail, code: vCode, home: vHome, error: vError }[S.view];
  const focusId = document.activeElement?.id;
  root().innerHTML = `<div class="page">${v()}</div>`;
  if (S.view === 'email' && !S.busy) ($('#email') || {}).focus?.();
  else if (S.view === 'code' && !S.busy) { const c = $('#code'); c?.focus(); c?.setSelectionRange?.(c.value.length, c.value.length); }
  else if (focusId) document.getElementById(focusId)?.focus();
}

document.addEventListener('submit', e => {
  e.preventDefault();
  if (e.target.id === 'f-email') submitEmail();
  if (e.target.id === 'f-code') submitCode();
});
document.addEventListener('input', e => {
  if (e.target.id === 'code') {
    const d = e.target.value.replace(/\D/g, '').slice(0, 8);
    if (d !== e.target.value) e.target.value = d;
    S.code = d;
    if (d.length === CODE_LEN && !S.busy) submitCode();
  }
});
document.addEventListener('click', e => {
  const id = e.target.closest('button')?.id;
  if (!id) return;
  if (id === 'b-other') set({ view: 'email', code: '', err: '' });
  else if (id === 'b-resend') resend();
  else if (id === 'b-out') signOut();
  else if (id === 'b-retry') { set({ view: 'loading' }); loadMe(); }
  else if (id === 'b-install') install();
  else if (id === 'b-howto') openSheet();
  else if (id === 'b-notnow') { LS.set(HINT_KEY, String(Date.now())); render(); }
});

// Another tab signed out, or the refresh token was revoked.
sb.auth.onAuthStateChange((event) => {
  if (event === 'SIGNED_OUT' && S.view === 'home') set({ view: 'email', me: null });
});

(async function start() {
  render();
  const { data } = await sb.auth.getSession();
  if (data.session) await loadMe();
  else set({ view: 'email' });
})();
