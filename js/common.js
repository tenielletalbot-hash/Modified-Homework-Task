import { SCRIPT_URL } from './config.js';
import * as pdfjsLib from '../lib/pdf.min.mjs';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('../lib/pdf.worker.min.mjs', import.meta.url).href;

export const isConfigured = () => !!SCRIPT_URL;

/* ---------------- API ---------------- */

async function parse(res) {
  let data;
  try { data = await res.json(); } catch (e) { throw new Error('The server sent back something unexpected. Check the Apps Script URL in js/config.js.'); }
  if (!data.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}

export async function apiGet(params) {
  if (!SCRIPT_URL) throw new Error('This site is not connected to a Google Sheet yet (js/config.js).');
  const url = SCRIPT_URL + '?' + new URLSearchParams(params).toString();
  return parse(await fetch(url, { method: 'GET', redirect: 'follow' }));
}

export async function apiPost(body) {
  if (!SCRIPT_URL) throw new Error('This site is not connected to a Google Sheet yet (js/config.js).');
  // text/plain avoids a CORS pre-flight, which Apps Script does not answer.
  return parse(await fetch(SCRIPT_URL, {
    method: 'POST', redirect: 'follow',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(body)
  }));
}

/* ---------------- teacher key ---------------- */

const KEY_STORE = 'pdfhw.teacherKey';
export function getKey() { try { return localStorage.getItem(KEY_STORE) || ''; } catch (e) { return ''; } }
export function setKey(k) { try { localStorage.setItem(KEY_STORE, k); } catch (e) {} }

/** Wires a key input + button; calls onReady(key) once the key is accepted. */
export function keyGate(input, button, status, onReady) {
  input.value = getKey();
  async function check() {
    const k = input.value.trim();
    if (!k) return;
    status.textContent = 'Checking…';
    status.className = 'small muted';
    try {
      await apiPost({ action: 'checkKey', key: k });
      setKey(k);
      status.textContent = '✓ Connected';
      status.className = 'small';
      status.style.color = 'var(--good)';
      onReady(k);
    } catch (e) {
      status.textContent = e.message;
      status.className = 'small';
      status.style.color = 'var(--bad)';
    }
  }
  button.addEventListener('click', check);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') check(); });
  if (input.value) check();
}

/* ---------------- PDF ---------------- */

export function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToBase64(bytes) {
  let s = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  return btoa(s);
}

/**
 * Renders every page of a PDF into `container`.
 * Each page becomes <div class="page"><canvas/><div class="overlay"/></div>.
 * Returns [{el, overlay, num}] – overlays use % positions so they scale with the page.
 */
export async function renderPdf(bytes, container) {
  container.innerHTML = '';
  // pdf.js takes ownership of the buffer it is given, so pass a copy.
  const doc = await pdfjsLib.getDocument({ data: bytes.slice(0) }).promise;
  const pages = [];
  const target = Math.min(container.clientWidth || 860, 860) * Math.min(window.devicePixelRatio || 1, 2);
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: target / base.width });
    const el = document.createElement('div');
    el.className = 'page';
    el.dataset.page = n;
    el.style.aspectRatio = base.width + ' / ' + base.height;
    const no = document.createElement('div');
    no.className = 'pageno';
    no.textContent = 'Page ' + n + ' of ' + doc.numPages;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(vp.width);
    canvas.height = Math.round(vp.height);
    const overlay = document.createElement('div');
    overlay.className = 'overlay';
    el.append(no, canvas, overlay);
    container.appendChild(el);
    await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
    pages.push({ el, overlay, num: n });
  }
  return { pages, numPages: doc.numPages };
}

/* ---------------- small UI helpers ---------------- */

export function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'style') e.style.cssText = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null) e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return e;
}

/** Small in-page dialog (no browser alert/confirm). Resolves true/false. */
export function confirmBox(title, message, okText = 'OK', cancelText = 'Cancel') {
  return new Promise((resolve) => {
    const bg = el('div', { class: 'modal-bg' });
    const done = (v) => { bg.remove(); resolve(v); };
    const ok = el('button', { class: 'btn primary', onclick: () => done(true) }, okText);
    const box = el('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' },
      el('h2', { text: title }),
      el('p', { text: message }),
      el('div', { class: 'actions' },
        cancelText ? el('button', { class: 'btn', onclick: () => done(false) }, cancelText) : null,
        ok));
    bg.append(box);
    bg.addEventListener('click', (e) => { if (e.target === bg) done(false); });
    document.body.append(bg);
    ok.focus();
  });
}

export function notConfiguredNotice(target) {
  target.prepend(el('div', { class: 'notice warn' },
    'This site is not connected to a Google Sheet yet. Follow the setup steps in README.md, then paste your Apps Script Web app URL into ',
    el('code', { text: 'js/config.js' }), '.'));
}
