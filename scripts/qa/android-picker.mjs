// Run on a fresh emulator with adb and a built debug APK. Android handles all
// picker taps. The debug WebView also generates the scan and checks OCR.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { PDFDocument, rgb } from '@cantoo/pdf-lib';
import { DOMParser } from '@xmldom/xmldom';
import { scanFixture } from './scan-fixture.mjs';

const app = 'io.github.valeratim777.pdfreader';
const upgrade = process.env.UPGRADE_FROM;
const pkg = upgrade ? app : app + '.debug';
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
  // On a slow, freshly booted Google APIs emulator the Pixel launcher may
  // stop responding and cover the reader. Never dismiss a reader error.
  if (process.env.GITHUB_ACTIONS === 'true' &&
      shell('dumpsys', 'window').split('\n').some(line => line.includes('mCurrentFocus=') && line.includes('u0 Application Not Responding: com.google.android.apps.nexuslauncher}'))) {
    annotate('notice', 'Closing a stalled emulator launcher');
    shell('am', 'force-stop', 'com.google.android.apps.nexuslauncher');
  }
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
    layer: document.querySelector('.rendered .textLayer')?.textContent,
    error: document.querySelector('.toast-error')?.textContent,
    text: document.body.innerText.slice(0, 1000),
    browser: navigator.userAgent,
  };
}

function webView(selector = '#welcome .drop-zone button') {
  return evaluate(inspect, selector);
}

async function evaluate(fn, arg) {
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
        id: 1, method: 'Runtime.evaluate', params: { expression: '(' + fn + ')(' + JSON.stringify(arg) + ')', returnByValue: true },
      }));
      ws.onmessage = ({ data }) => {
        const message = JSON.parse(data);
        if (message.id !== 1) return;
        if (message.result && !message.result.exceptionDetails) resolve(message.result.result.value);
        else reject(new Error(data));
      };
    });
    if (fn !== inspect) return state;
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

async function pushFixture(name, bytes) {
  save(name, bytes);
  const path = '/sdcard/Download/' + name;
  // Android may report boot completion before shared storage is writable.
  await waitFor(name + ' in Downloads', () => {
    adb('push', out + '/' + name, path);
    return shell('stat', '-c', '%s', path) === String(bytes.length);
  }, 60);
  shell('am', 'broadcast', '-a', 'android.intent.action.MEDIA_SCANNER_SCAN_FILE', '-d', 'file://' + path);
}

async function selectFixture(nodes, name = file) {
  const named = (items, name) => items.find(n => n.getAttribute('text') === name || n.getAttribute('content-desc') === name);
  // A fresh device may show the navigation drawer or an empty Recents list.
  if (!named(nodes, name)) {
    if (!named(nodes, 'Downloads')) {
      const drawer = named(nodes, 'Show roots') || nodes.find(n => n.getAttribute('class') === 'android.widget.ImageButton');
      if (!drawer) throw new Error('DocumentsUI navigation drawer unavailable');
      tapNode(drawer);
    }
    tapNode(await waitFor('Downloads shortcut', () => named(picker() || [], 'Downloads')));
  }
  const row = await waitFor(name, () => named(picker() || [], name));
  screenshot(name === file ? '3-select' : '5-select-scan');
  tapNode(row);
}

// Production WebViews have debugging disabled. Use Android accessibility
// bounds for the tap, then check the marker on the actual device display.
function welcomeButton() {
  const nodes = hierarchy().filter(node => node.getAttribute('package') === pkg);
  const match = nodes.find(node => ['text', 'content-desc'].some(attr =>
    /^(open pdf|открыть pdf)$/i.test(node.getAttribute(attr)?.trim())));
  if (!match) annotate('notice', 'Looking for Open PDF in ' + nodes.length + ' accessibility nodes');
  return match;
}

function visibleMarker() {
  const screen = adb('exec-out', 'screencap');
  const width = screen.readUInt32LE(0);
  const height = screen.readUInt32LE(4);
  // Emulator RGBA/RGBX. The header length depends on the Android version.
  const start = screen.length - width * height * 4;
  if (start < 12 || start > 32) throw new Error('Unsupported device screenshot format');
  let green = 0;
  for (let i = start; i < screen.length; i += 4) {
    if (screen[i] < 30 && screen[i+1] > 220 && screen[i+2] < 30) green++;
  }
  return green > width * height * 0.01;
}

function launch() {
  console.log(shell('am', 'start', '-W', '-n', pkg + '/' + app + '.MainActivity'));
}

async function checkUpgrade() {
  launch();
  await waitFor('installed reader ' + upgrade, welcomeButton);
  screenshot('previous');
  adb('install', '-r', 'current.apk');
  launch();
  const button = await waitFor('upgraded reader', welcomeButton);
  screenshot('upgraded');
  tapNode(button);
  const nodes = await waitFor('Android DocumentsUI after upgrade', picker);
  screenshot('upgraded-picker');
  await selectFixture(nodes);
  await waitFor('file name in upgraded reader', () => hierarchy().some(node =>
    node.getAttribute('package') === pkg && node.getAttribute('text') === file));
  await waitFor('green marker in signed app', visibleMarker);
  screenshot('upgraded-rendered');
}

async function checkDebug() {
  launch();
  const pid = shell('pidof', pkg);
  adb('forward', 'tcp:9222', 'localabstract:webview_devtools_remote_' + pid);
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
  await checkOcr();
}

async function checkOcr() {
  // The shared fixture draws onto a detached canvas and embeds only the PNG.
  const scan = 'scan-' + file;
  const path = await scanFixture({ evaluate });
  await pushFixture(scan, readFileSync(path));
  const nodes = await openPicker('scan', '#topbar .bar-left button:not(.doc-only)');
  await selectFixture(nodes, scan);
  await waitFor('image-only PDF rendered', async () => {
    const state = await webView();
    return state?.name === scan && state.pixel && state.layer === '';
  });
  screenshot('6-scan');

  await pressButton('#moreActions');
  await waitFor('OCR menu command', () => evaluate(() => {
    const input = document.querySelector('.command-filter input');
    if (!input) return false;
    input.value = 'OCR';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return document.querySelectorAll('.menu .menu-item').length === 1;
  }));
  await pressButton('.menu .menu-item');
  await waitFor('all OCR languages selected', () => evaluate(() => {
    for (const box of document.querySelectorAll('.ocr-lang input:not(:checked)')) box.click();
    return document.querySelectorAll('.ocr-lang input:checked').length === 3;
  }));
  const start = Date.now();
  await pressButton('.modal-footer .btn-primary');
  const review = await waitFor('OCR review', async () => {
    const state = await webView('.ocr-review');
    return (state?.button || state?.error) && state;
  }, 180);
  if (review.error) throw new Error('OCR failed: ' + review.error);
  screenshot('7-ocr-review');
  await pressButton('.modal-footer .btn-primary');

  const text = await waitFor('selectable PDF.js text after OCR', () => evaluate(() => {
    const layer = document.querySelector('.rendered .textLayer');
    if (!layer?.querySelector('span')) return;
    const selection = window.getSelection();
    selection.selectAllChildren(layer);
    return selection.toString();
  }));
  save('ocr-selection.txt', text);
  screenshot('8-ocr-selected');
  if (!/договор/i.test(text) || !/quick/i.test(text)) throw new Error('Unexpected OCR selection: ' + text);
  annotate('notice', 'PASS Android OCR — selected «Договор» and “quick” from ' + scan + ' in ' + (Date.now() - start) + ' ms');
}

try {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([400, 600]);
  page.drawRectangle({ x: 100, y: 200, width: 200, height: 200, color: rgb(0, 1, 0) });
  page.drawText(file, { x: 40, y: 500, size: 24 });
  const pdfBytes = await pdf.save();
  await waitFor('emulator boot', () => shell('getprop', 'sys.boot_completed') === '1', 90);
  adb('install', '-r', upgrade ? 'previous.apk' : 'android/app/build/outputs/apk/debug/app-debug.apk');
  await pushFixture(file, pdfBytes);
  adb('logcat', '-c');
  const android = shell('getprop', 'ro.build.version.release');
  const api = shell('getprop', 'ro.build.version.sdk');
  annotate('notice', 'Android ' + android + ' API ' + api);
  if (upgrade) await checkUpgrade();
  else await checkDebug();
  annotate('notice', 'PASS Android ' + android + ' API ' + api +
    (upgrade ? ' — signed upgrade from ' + upgrade : ' — welcome, toolbar, menu, cancellation') +
    ', file and green marker verified');
} catch (error) {
  try { screenshot('failure'); } catch {}
  try { hierarchy(); } catch {}
  let state = null;
  if (upgrade) {
    try { state = hierarchy().slice(0, 40).map(n => n.getAttribute('text') || n.getAttribute('content-desc')).filter(Boolean); } catch {}
  } else {
    try { state = await webView(); } catch {}
  }
  let focus = '';
  try { focus = shell('dumpsys', 'window').split('\n').find(line => line.includes('mCurrentFocus=')); } catch {}
  annotate('error', [error.message, error.cause?.message, focus, JSON.stringify(state)].filter(Boolean).join(' | '));
  throw error;
} finally {
  try { save('logcat.txt', adb('logcat', '-d', '-v', 'threadtime')); } catch {}
  try { save('webview-provider.txt', shell('dumpsys', 'webviewupdate')); } catch {}
  if (!upgrade) {
    try { adb('forward', '--remove', 'tcp:9222'); } catch {}
  }
}
