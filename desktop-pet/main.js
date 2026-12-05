// Bear-hood desktop pet: Electron main process.
// Owns the transparent always-on-top window, tray, settings, login item, and streams
// cursor / idle / display info to the renderer (which runs the pet's "brain").
const { app, BrowserWindow, Tray, Menu, ipcMain, screen, powerMonitor, nativeImage, shell, globalShortcut } = require('electron');
const path = require('path');
const fs = require('fs');
const jarvisModule = require('./voice/jarvis');

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

// Transparent windows misbehave with GPU compositing on some Linux setups.
if (process.platform === 'linux') app.commandLine.appendSwitch('enable-transparent-visuals');
// let the pet speak without waiting for a click first
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

const SIZES = { small: 200, medium: 280, large: 380 };
const DEFAULTS = { size: 'medium', wander: true, sleepWhenIdle: true, idleSeconds: 90, launchAtLogin: true, tricksEvery: 'normal', visible: true, firstRun: true };
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
let settings = { ...DEFAULTS };
function loadSettings() { try { settings = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) }; } catch { settings = { ...DEFAULTS }; } }
function saveSettings() { try { fs.mkdirSync(path.dirname(settingsFile()), { recursive: true }); fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2)); } catch (e) { console.error(e); } }

// graphics fallbacks must be decided before the app is ready
try { loadSettings(); } catch {}
if (settings.gpu === false) app.disableHardwareAcceleration();

let win = null, tray = null, ticker = null, quitting = false, voice = null;
const MIN_PX = 110, MAX_PX = 720;
const S = () => {
  const v = typeof settings.size === 'number' ? settings.size : SIZES[settings.size] || SIZES.medium;
  return Math.round(Math.max(MIN_PX, Math.min(MAX_PX, v)) / 4) * 4; // multiple of 4: whole pixels at 125%/150%/175%
};
// snap a DIP coordinate so it lands on a whole physical pixel (avoids size jitter at 125% scaling)
function snap(v, scale) {
  for (const q of [1, 2, 4, 5, 8]) if (Math.abs(q * scale - Math.round(q * scale)) < 1e-6) return Math.round(v / q) * q;
  return Math.round(v);
}

// ------------------------------------------------------------------ launch at login
function applyLoginItem() {
  const on = !!settings.launchAtLogin;
  if (process.platform === 'linux') {
    const dir = path.join(app.getPath('home'), '.config', 'autostart');
    const file = path.join(dir, 'bear-hood-pet.desktop');
    try {
      if (on) {
        const exe = process.env.APPIMAGE || process.execPath;
        const args = app.isPackaged ? '' : ` "${app.getAppPath()}"`;
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(file, `[Desktop Entry]\nType=Application\nName=Bear Hood Pet\nExec="${exe}"${args}\nX-GNOME-Autostart-enabled=true\nTerminal=false\n`);
      } else if (fs.existsSync(file)) fs.unlinkSync(file);
    } catch (e) { console.error('autostart', e); }
    return;
  }
  if (!app.isPackaged) return; // don't register the dev electron binary
  app.setLoginItemSettings({ openAtLogin: on, openAsHidden: true });
}

// ------------------------------------------------------------------ diagnostics log (%APPDATA%/Bear Hood Pet/pet.log)
let logFile = null;
function log(...a) {
  try {
    if (!logFile) { logFile = path.join(app.getPath('userData'), 'pet.log'); fs.mkdirSync(path.dirname(logFile), { recursive: true }); fs.writeFileSync(logFile, ''); }
    fs.appendFileSync(logFile, new Date().toISOString() + ' ' + a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ') + '\n');
  } catch {}
}
process.on('uncaughtException', (e) => log('uncaughtException', String(e && e.stack || e)));

// keep the bear itself (not just the window) inside a screen's usable area
function safeBounds(x, y, s) {
  const disp = screen.getDisplayNearestPoint({ x: Math.round(x + s / 2), y: Math.round(y + s / 2) }), d = disp.workArea;
  return {
    x: snap(Math.max(d.x - s * .17, Math.min(d.x + d.width - s * .83, x)), disp.scaleFactor),
    y: snap(Math.max(d.y - s * .08, Math.min(d.y + d.height - s * .88, y)), disp.scaleFactor),
    width: s, height: s,
  };
}

// ------------------------------------------------------------------ Start menu / desktop shortcuts (Windows zip build has no installer)
function ensureShortcuts() {
  if (process.platform !== 'win32' || !app.isPackaged) return;
  const opts = { target: process.execPath, cwd: path.dirname(process.execPath), description: 'Bear Hood Pet', icon: process.execPath, iconIndex: 0, appUserModelId: 'com.elsombra.bearhoodpet' };
  const places = [path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Bear Hood Pet.lnk'), path.join(app.getPath('desktop'), 'Bear Hood Pet.lnk')];
  for (const lnk of places) {
    try {
      let cur = null; try { cur = shell.readShortcutLink(lnk); } catch {}
      if (!cur || cur.target !== process.execPath) shell.writeShortcutLink(lnk, cur ? 'replace' : 'create', opts);
    } catch (e) { console.error('shortcut', lnk, e); }
  }
}

// ------------------------------------------------------------------ window
function createWindow() {
  const wa = screen.getPrimaryDisplay().workArea;
  const s = S();
  win = new BrowserWindow({
    width: s, height: s,
    ...safeBounds(wa.x + wa.width - s - 80, wa.y + wa.height - s - 40, s),
    transparent: true, frame: false, resizable: false, movable: true, hasShadow: false,
    alwaysOnTop: true, skipTaskbar: true, fullscreenable: false, maximizable: false, minimizable: false,
    backgroundColor: '#00000000', show: false, focusable: true, acceptFirstMouse: true,
    title: 'Bear Hood Pet',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  if (process.platform === 'darwin') win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.setIgnoreMouseEvents(true, { forward: true });
  win.loadFile(path.join(__dirname, 'app', 'index.html'));
  win.once('ready-to-show', () => { if (settings.visible) win.showInactive(); log('shown', win.getBounds()); });
  win.webContents.on('console-message', (e) => { if ((e.level !== 'info' && e.level !== 'debug') || /context|webgl/i.test(e.message)) log('[renderer]', e.level, e.message, e.sourceId + ':' + e.lineNumber); });
  // a crashed GPU process blanks the WebGL canvas: reload the page so the bear comes back
  app.on('child-process-gone', (_e, d) => { log('child gone', d); if (d.type === 'GPU' && win && !win.isDestroyed()) setTimeout(() => { try { win.reload(); } catch {} }, 1500); });
  win.webContents.on('render-process-gone', (_e, d) => { log('renderer gone', d); setTimeout(() => { try { win.reload(); } catch {} }, 1000); });
  win.webContents.on('did-fail-load', (_e, code, desc) => log('load failed', code, desc));
  // watchdog: if the window ever ends up off the usable screen, bring it back
  let checks = 0;
  setInterval(() => {
    if (!win || win.isDestroyed()) return;
    const b = win.getBounds(), sb = safeBounds(b.x, b.y, S());
    if (++checks <= 24) log('bounds', b, 'display', screen.getDisplayNearestPoint({ x: b.x + b.width / 2, y: b.y + b.height / 2 }).workArea);
    if (Math.abs(sb.x - b.x) > 4 || Math.abs(sb.y - b.y) > 4 || Math.abs(b.width - sb.width) > 4 || Math.abs(b.height - sb.height) > 4) { log('watchdog fix', b, '->', sb); win.setBounds(sb); }
  }, 5000);
  win.on('close', (e) => { if (!quitting) { e.preventDefault(); setVisible(false); } });

  // stream cursor + idle + displays to the renderer
  let lastDisplays = '';
  ticker = setInterval(() => {
    if (!win || win.isDestroyed()) return;
    const c = screen.getCursorScreenPoint();
    const [wx, wy] = win.getPosition();
    const msg = { cx: c.x, cy: c.y, wx, wy, idle: powerMonitor.getSystemIdleTime() };
    const d = JSON.stringify(screen.getAllDisplays().map((x) => x.workArea));
    if (d !== lastDisplays) { lastDisplays = d; msg.displays = JSON.parse(d); }
    win.webContents.send('tick', msg);
  }, 16);
  // re-assert topmost now and then (Windows taskbar / fullscreen apps can steal it)
  setInterval(() => { if (win && !win.isDestroyed() && win.isVisible()) win.setAlwaysOnTop(true, 'screen-saver'); }, 5000);
}

// bring the bear back next to the mouse, whatever state it was in
const SUMMON_KEY = 'Control+Alt+B';
function summon() {
  if (!win || win.isDestroyed()) { createWindow(); return; }
  if (!settings.visible) { settings.visible = true; saveSettings(); rebuildMenus(); }
  const c = screen.getCursorScreenPoint(), s = S();
  try { win.setBounds(safeBounds(c.x - s / 2, c.y - s / 2, s)); } catch {}
  win.showInactive(); win.setAlwaysOnTop(true, 'screen-saver'); win.moveTop?.();
  send('summon', null);
  log('summon', win.getBounds());
}

function setVisible(v) {
  settings.visible = v; saveSettings();
  if (!win) return;
  if (v) win.showInactive(); else win.hide();
  rebuildMenus();
}

function send(type, arg) { if (win && !win.isDestroyed()) win.webContents.send('command', { type, arg }); }

// ------------------------------------------------------------------ menus
const EXPR = [['sleepy', 'Sleepy'], ['happy', 'Happy'], ['love', 'In love'], ['cool', 'Cool'], ['wink', 'Wink'], ['surprised', 'Surprised'],
  ['suspicious', 'Side-eye'], ['skeptical', 'Skeptical'], ['confused', 'Confused'], ['angry', 'Angry'], ['sleeping', 'Asleep']];
const TRICKS = [['jetflight', 'Jetpack flight'], ['blastoff', 'Blast off and come back'], ['spin', 'Spin'], ['flip', 'Barrel roll'], ['backflip', 'Backflip'],
  ['hop', 'Hop'], ['peek', 'Peek from the edge'], ['follow', 'Follow my cursor'], ['nap', 'Take a nap']];

function menuTemplate() {
  return [
    { label: 'Bring the bear back (Ctrl+Alt+B)', click: summon },
    { label: settings.visible ? 'Hide pet' : 'Show pet', click: () => setVisible(!settings.visible) },
    { type: 'separator' },
    { label: 'Do a trick', submenu: TRICKS.map(([k, l]) => ({ label: l, click: () => { if (!settings.visible) setVisible(true); send('trick', k); } })) },
    { label: 'Mood', submenu: EXPR.map(([k, l]) => ({ label: l, click: () => send('expression', k) })) },
    { label: 'Call pet here', click: () => send('come', null) },
    ...(voice ? voice.menuItems() : []),
    { type: 'separator' },
    { label: 'Wander around', type: 'checkbox', checked: settings.wander, click: (i) => { settings.wander = i.checked; saveSettings(); pushSettings(); } },
    { label: 'Sleep when I’m away', type: 'checkbox', checked: settings.sleepWhenIdle, click: (i) => { settings.sleepWhenIdle = i.checked; saveSettings(); pushSettings(); } },
    { label: 'Trick frequency', submenu: [['chill', 'Chill'], ['normal', 'Normal'], ['hyper', 'Hyper']].map(([k, l]) => ({ label: l, type: 'radio', checked: settings.tricksEvery === k, click: () => { settings.tricksEvery = k; saveSettings(); pushSettings(); } })) },
    { label: `Size (${Math.round(S() / SIZES.medium * 100)}%)`, submenu: [
      { label: 'Bigger', click: () => setSize(S() * 1.15) },
      { label: 'Smaller', click: () => setSize(S() / 1.15) },
      { type: 'separator' },
      ...Object.keys(SIZES).map((k) => ({ label: k[0].toUpperCase() + k.slice(1), type: 'radio', checked: S() === SIZES[k], click: () => setSize(SIZES[k]) })),
      { type: 'separator' },
      { label: 'Tip: hover the bear, then drag the white corner handle', enabled: false },
      { label: 'Tip: or scroll the mouse wheel over the bear', enabled: false },
    ] },
    { label: 'Graphics (if the bear is invisible)', submenu: [
      { label: 'Draw mode A (recommended)', type: 'radio', checked: settings.renderMode !== 'direct', click: () => setGfx({ renderMode: 'copy' }) },
      { label: 'Draw mode B', type: 'radio', checked: settings.renderMode === 'direct', click: () => setGfx({ renderMode: 'direct' }) },
      { type: 'separator' },
      { label: 'Use graphics card', type: 'checkbox', checked: settings.gpu !== false, click: (i) => setGfx({ gpu: i.checked }, true) },
    ] },
    { label: 'Launch at login', type: 'checkbox', checked: settings.launchAtLogin, click: (i) => { settings.launchAtLogin = i.checked; saveSettings(); applyLoginItem(); } },
    { type: 'separator' },
    { label: 'Quit Bear Hood Pet', click: () => { quitting = true; app.quit(); } },
  ];
}
function rebuildMenus() { if (tray) { tray.setContextMenu(Menu.buildFromTemplate(menuTemplate())); tray.setToolTip('Bear Hood Pet'); } }
function pushSettings() { if (win && !win.isDestroyed()) win.webContents.send('settings', { ...settings, px: S() }); rebuildMenus(); }

function setGfx(patch, restart = false) {
  Object.assign(settings, patch); saveSettings(); log('graphics', patch);
  if (restart) { quitting = true; app.relaunch(); app.exit(0); return; }
  if (win && !win.isDestroyed()) win.reload();
  rebuildMenus();
}

function setSize(px) {
  settings.size = Math.round(Math.max(MIN_PX, Math.min(MAX_PX, px)));
  clearTimeout(setSize.t); setSize.t = setTimeout(saveSettings, 400);
  if (win) {
    const b = win.getBounds(), s = S();
    const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
    win.setBounds({ x: Math.round(cx - s / 2), y: Math.round(cy - s / 2), width: s, height: s });
  }
  pushSettings();
}

function createTray() {
  const iconName = process.platform === 'darwin' ? 'trayTemplate.png' : 'tray.png';
  let img = nativeImage.createFromPath(path.join(__dirname, 'assets', iconName));
  if (process.platform === 'darwin') img.setTemplateImage(true);
  tray = new Tray(img);
  rebuildMenus();
  tray.on('click', () => summon());
  tray.on('double-click', () => summon());
}

// ------------------------------------------------------------------ IPC
ipcMain.handle('load-model', () => { const b = fs.readFileSync(path.join(__dirname, 'assets', 'bear.glb')); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); });
ipcMain.handle('get-settings', () => ({ ...settings, px: S() }));
// setBounds (not setPosition) so Windows display scaling can't slowly grow the window
ipcMain.on('move', (_e, x, y) => {
  if (!win || win.isDestroyed()) return;
  if (!Number.isFinite(x) || !Number.isFinite(y)) { log('ignored bad move', String(x), String(y)); return; }
  try {
    const nb = safeBounds(x, y, S()), b = win.getBounds();
    nb.x = Math.trunc(nb.x); nb.y = Math.trunc(nb.y); nb.width = Math.trunc(nb.width); nb.height = Math.trunc(nb.height);
    if (![nb.x, nb.y, nb.width, nb.height].every(Number.isSafeInteger)) { log('bad bounds', nb); return; }
    if (nb.x === b.x && nb.y === b.y) return;
    // only touch the size when it is really wrong: resizing a transparent WebGL window often can blank it
    if (Math.abs(b.width - nb.width) > 4 || Math.abs(b.height - nb.height) > 4) win.setBounds(nb); else win.setPosition(nb.x, nb.y);
  } catch (e) { log('move failed', String(e), JSON.stringify({ x, y, s: S() })); }
});
// resize from the corner grip: keep the top-left corner where it is
ipcMain.on('set-size-anchored', (_e, px) => {
  if (!win || win.isDestroyed() || !Number.isFinite(px)) return;
  settings.size = Math.round(Math.max(MIN_PX, Math.min(MAX_PX, px)));
  clearTimeout(setSize.t); setSize.t = setTimeout(saveSettings, 400);
  const b = win.getBounds(), s = S();
  try { win.setBounds({ x: b.x, y: b.y, width: s, height: s }); } catch (e) { log('resize failed', String(e)); }
  if (win && !win.isDestroyed()) win.webContents.send('settings', { ...settings, px: s, anchored: true });
  clearTimeout(rebuildMenus.t); rebuildMenus.t = setTimeout(rebuildMenus, 300);
});
ipcMain.on('resize-by', (_e, factor) => { if (Number.isFinite(factor)) setSize(S() * factor); });
ipcMain.on('ignore-mouse', (_e, ignore) => { if (win && !win.isDestroyed()) { try { win.setIgnoreMouseEvents(!!ignore, { forward: true }); } catch (e) { log('ignore failed', String(e)); } } });
ipcMain.on('context-menu', () => { if (win) Menu.buildFromTemplate(menuTemplate()).popup({ window: win }); });
ipcMain.on('first-run-done', () => { settings.firstRun = false; saveSettings(); });

app.on('second-instance', () => summon());
app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', (e) => e?.preventDefault?.());

app.whenReady().then(() => {
  if (process.platform === 'win32') app.setAppUserModelId('com.elsombra.bearhoodpet');
  loadSettings();
  log('start', app.getVersion(), process.platform, process.arch, 'exe', process.execPath);
  log('displays', screen.getAllDisplays().map((d) => ({ bounds: d.bounds, workArea: d.workArea, scale: d.scaleFactor })), 'primary', screen.getPrimaryDisplay().id);
  if (process.platform === 'darwin' && app.dock) app.dock.hide();
  voice = jarvisModule.create({ app, ipcMain, shell, getWindow: () => win, send, log, onChange: () => { rebuildMenus(); voice?.push(); } });
  createWindow();
  createTray();
  applyLoginItem();
  ensureShortcuts();
  try { if (!globalShortcut.register(SUMMON_KEY, summon)) log('could not register', SUMMON_KEY); } catch (e) { log('shortcut error', String(e)); }
  // also re-show if Windows hid the window behind our back
  setInterval(() => { if (win && !win.isDestroyed() && settings.visible && !win.isVisible()) { log('window was hidden, showing again'); win.showInactive(); } }, 4000);
  powerMonitor.on('resume', () => send('wake', null));
  // smoke-test hook (developer only): PET_SHOTS=/dir electron .
  if (process.env.PET_SHOTS) {
    const dir = process.env.PET_SHOTS; let n = 0;
    win.webContents.on('console-message', (e) => console.log('[renderer]', e.message)); win.webContents.on('did-finish-load', () => setTimeout(() => win.webContents.executeJavaScript('window.__debug = true; window.__m && window.__m.setDtCap(0.5)'), 3000));
    const shot = async (tag) => { const img = await win.webContents.capturePage(); fs.writeFileSync(path.join(dir, `${String(n++).padStart(2, '0')}_${tag}.png`), img.toPNG()); console.log('shot', tag, win.getPosition()); };
    const plan = [[4000, 'start'], [4500, 'trick', 'spin'], [5000, 'spin'], [6500, 'expression', 'love'], [7200, 'love'], [7500, 'trick', 'jetflight'], [9000, 'jet'], [9600, 'jet2'], [13000, 'trick', 'nap'], [16000, 'nap'], [16500, 'expression', 'cool'], [17500, 'cool'], [18000, 'trick', 'blastoff'], [19500, 'blast'], [20000, 'hit'], [21000, 'quit']];
    for (const [t, a1, a2] of plan) setTimeout(() => { if (a1 === 'quit') { quitting = true; app.quit(); } else if (a1 === 'hit') win.webContents.executeJavaScript('JSON.stringify([__m.hit(140,150), __m.hit(8,8), __m.hit(140,30), __m.hit(270,270)])').then((r) => console.log('hit', r)); else if (a2) send(a1, a2); else shot(a1); }, t);
  }
  screen.on('display-metrics-changed', () => send('displays-changed', null));
});
