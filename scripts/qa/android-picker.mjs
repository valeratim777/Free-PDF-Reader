// Run on a fresh emulator with adb and a built debug APK. All input goes through
// Android. The WebView debugger only reads layout and verifies the rendered PDF.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { PDFDocument, rgb } from '@cantoo/pdf-lib';
import { DOMParser } from '@xmldom/xmldom';

const app = 'io.github.valeratim777.pdfreader';
const pkg = app + '.debug';
const file = 'qa' + Date.now().toString().slice(-6) + '.pdf';
const out = 'release/android-picker';
mkdirSync(out, { recursive: true });

function adb(...args) {
  return execFileSync('adb', args, { timeout: 30000, maxBuffer: 32 * 1024 * 1024 });
}
const shell = (...args) => adb('shell', ...args).toString().trim();
const save = (name, data) => writeFileSync(out + '/' + name, data);
const screenshot = (name) => save(name + '.png', adb('exec-out', 'screencap', '-p'));

async function waitFor(label, check, seconds = 30) {
  console.log('Waiting for', label);
  const end = Date.now() + seconds * 1000;
  let error;
  do {
    try {
      const match = await check();
      if (match) return match;
    } catch (e) {
      error = e; // activity transitions can briefly hide both the view tree and the debugger
    }
    await sleep(500);
  } while (Date.now() < end);
  throw new Error('Timed out waiting for ' + label, { cause: error });
}

function hierarchy() {
  const path = '/sdcard/picker-window.xml';
  const dump = shell('uiautomator', 'dump', path);
  if (!dump.includes('dumped')) throw new Error(dump);
  const xml = shell('cat', path);
  save('window.xml', xml);
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  return Array.from(doc.getElementsByTagName('node'));
}

function picker() {
  const nodes = hierarchy().filter(n => n.getAttribute('package')?.endsWith('.documentsui'));
  return nodes.length && nodes;
}

function tap(x, y) {
  console.log('Android tap', x, y);
  shell('input', 'tap', String(Math.round(x)), String(Math.round(y)));
}

function tapNode(node) {
  const [l, t, r, b] = node.getAttribute('bounds').match(/-?\d+/g).map(Number);
  tap((l + r) / 2, (t + b) / 2);
}

// The marker at the centre of the page distinguishes our document from a blank canvas.
function inspect(selector) {
  const button = document.querySelector(selector);
  const box = button?.getBoundingClientRect();
  const canvas = document.querySelector('.rendered .pageCanvas');
  return {
    button: box?.width && box.height && {
      x: (box.x + box.width / 2) * devicePixelRatio,
      y: (box.y + box.height / 2) * devicePixelRatio,
      label: button.innerText || button.getAttribute('aria-label'),
    },
    name: document.querySelector('.file-name')?.textContent,
    pixel: canvas && Array.from(canvas.getContext('2d').getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data),
    text: document.body.innerText.slice(0, 1000),
    browser: navigator.userAgent,
  };
}

async function webView(selector = '#welcome .drop-zone button') {
  const response = await fetch('http://127.0.0.1:9222/json/list', { signal: AbortSignal.timeout(3000) });
  const target = (await response.json()).find(t => t.type === 'page' && t.url.includes('localhost'));
  if (!target) return;
  const { screenX = 0, screenY = 0 } = JSON.parse(target.description || '{}');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  try {
    const state = await new Promise((resolve, reject) => {
      const signal = AbortSignal.timeout(5000);
      signal.onabort = () => reject(signal.reason);
      ws.onerror = () => reject(new Error('WebView debugger unavailable'));
      ws.onopen = () => ws.send(JSON.stringify({
        id: 1, method: 'Runtime.evaluate', params: { expression: '(' + inspect + ')(' + JSON.stringify(selector) + ')', returnByValue: true },
      }));
      ws.onmessage = ({ data }) => {
        const message = JSON.parse(data);
        if (message.id !== 1) return;
        const value = message.result?.result?.value;
        if (value) resolve(value);
        else reject(new Error(data));
      };
    });
    save('webview.json', JSON.stringify(state, null, 2));
    if (state.button) {
      state.button.x += screenX;
      state.button.y += screenY;
    }
    return state;
  } finally {
    ws.close();
  }
}

function annotate(type, message) {
  // Keep the failure reason visible on the check even without downloading logcat.
  const safe = String(message).slice(0, 1700).replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
  console.log('::' + type + '::' + safe);
}

async function pressButton(selector) {
  const button = await waitFor('visible control ' + selector, async () => (await webView(selector))?.button);
  console.log('WebView button', button);
  tap(button.x, button.y);
}

async function openPicker(attempt, selector) {
  await waitFor('reader in foreground', () => hierarchy().some(n => n.getAttribute('package') === pkg));
  if (attempt === 'menu') await pressButton('#moreActions');
  await waitFor('control ' + selector, async () => (await webView(selector))?.button);
  screenshot(attempt + '-reader');
  await pressButton(selector);
  const nodes = await waitFor('Android DocumentsUI', picker);
  screenshot(attempt + '-picker');
  return nodes;
}

async function selectFixture(nodes) {
  const named = (items, name) => items.find(n => n.getAttribute('text') === name || n.getAttribute('content-desc') === name);
  // A fresh device may show the navigation drawer or an empty Recents list.
  if (!named(nodes, file)) {
    if (!named(nodes, 'Downloads')) {
      const drawer = named(nodes, 'Show roots') || nodes.find(n => n.getAttribute('class') === 'android.widget.ImageButton');
      if (!drawer) throw new Error('DocumentsUI navigation drawer unavailable');
      tapNode(drawer);
    }
    tapNode(await waitFor('Downloads shortcut', () => named(picker() || [], 'Downloads')));
  }
  const row = await waitFor(file, () => named(picker() || [], file));
  screenshot('3-select');
  tapNode(row);
}

try {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([400, 600]);
  page.drawRectangle({ x: 100, y: 200, width: 200, height: 200, color: rgb(0, 1, 0) });
  page.drawText(file, { x: 40, y: 500, size: 24 });
  save(file, await pdf.save());
  adb('install', '-r', 'android/app/build/outputs/apk/debug/app-debug.apk');
  adb('push', out + '/' + file, '/sdcard/Download/' + file);
  shell('am', 'broadcast', '-a', 'android.intent.action.MEDIA_SCANNER_SCAN_FILE', '-d', 'file:///sdcard/Download/' + file);
  adb('logcat', '-c');
  console.log(shell('am', 'start', '-W', '-n', pkg + '/' + app + '.MainActivity'));
  const pid = shell('pidof', pkg);
  adb('forward', 'tcp:9222', 'localabstract:webview_devtools_remote_' + pid);

  const android = shell('getprop', 'ro.build.version.release');
  const api = shell('getprop', 'ro.build.version.sdk');
  annotate('notice', 'Android ' + android + ' API ' + api);
  await openPicker('welcome', '#welcome .drop-zone button');
  shell('input', 'keyevent', 'KEYCODE_BACK');
  await openPicker('toolbar', '#topbar .bar-left button:not(.doc-only)');
  shell('input', 'keyevent', 'KEYCODE_BACK');
  const nodes = await openPicker('menu', '.menu > .menu-item');
  await selectFixture(nodes);
  await waitFor('return to reader', () => hierarchy().some(n => n.getAttribute('package') === pkg));
  await waitFor('correct filename and green marker rendered by PDF.js', async () => {
    const state = await webView();
    const [r, g, b, a] = state?.pixel || [];
    return state?.name === file && r < 30 && g > 220 && b < 30 && a === 255;
  });
  screenshot('4-rendered');
  annotate('notice', 'PASS Android ' + android + ' API ' + api + ' — welcome, toolbar, menu, cancellation, file and green marker verified');
} catch (error) {
  try { screenshot('failure'); } catch {}
  try { hierarchy(); } catch {}
  let state = null;
  try { state = await webView(); } catch {}
  let focus = '';
  try { focus = shell('dumpsys', 'window').split('\n').find(line => line.includes('mCurrentFocus=')); } catch {}
  annotate('error', [error.message, error.cause?.message, focus, JSON.stringify(state)].filter(Boolean).join(' | '));
  throw error;
} finally {
  try { save('logcat.txt', adb('logcat', '-d', '-v', 'threadtime')); } catch {}
  try { save('webview-provider.txt', shell('dumpsys', 'webviewupdate')); } catch {}
  try { adb('forward', '--remove', 'tcp:9222'); } catch {}
}
