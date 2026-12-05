// Bear Hood Pet: Jarvis wiring for the main process. Creates the voice + brain, the hotkeys,
// the little typing box, and the IPC the pet window uses. Kept out of main.js on purpose.
const path = require('path');
const { BrowserWindow, globalShortcut, session, screen } = require('electron');
const voiceModule = require('./voice');
const brainModule = require('./brain');
const winHelpers = require('./winhelpers');
const awareModule = require('./aware');

function create({ app, ipcMain, shell, getWindow, send, onChange, log = () => {} }) {
  let ready = false, registered = [];
  const voice = voiceModule.create({ app, ipcMain, shell, getWindow, onChange: () => { if (ready) { onChange(); registerKeys(); } } });
  const helpers = winHelpers.create({ app, log });
  const aware = awareModule.create({ app, helpers, log, onChange: (e) => { pushAware(e); if (!e?.glance && ready) onChange(); } });
  const brain = brainModule.create({ app, shell, getEnv: voice.getEnv, petCommand: (type, arg, delay = 0) => setTimeout(() => send(type, arg), delay), getContext: () => aware.context(), screenshot: () => aware.screenshot() });
  aware.setCompanion(async (q) => { const res = await brain.companion(q); if (res) { log('companion said', res.text); send('jarvis-say', res); } });
  function pushAware(e = {}) { send('aware', { screen: aware.cfg().screen, apps: aware.cfg().apps, glance: !!e.glance }); }

  // ---------------- wake word "Sombra" (offline, Windows speech recognizer)
  let wakeState = 'off', listeningUntil = 0;
  const wake = helpers.wake(['Sombra', 'Sombrah', 'Sombre'], (m) => {
    if (m.t === 'ready') { wakeState = 'on'; log('wake ready', m.culture); onChange(); return; }
    if (m.t === 'error') { wakeState = m.error === 'no-recognizer' ? 'no speech recognizer installed' : 'error'; log('wake error', m.error); onChange(); return; }
    if (m.t !== 'heard') return;
    const text = String(m.text || '').toLowerCase().replace(/^hey\s+/, '');
    const rest = text.replace(/^(sombra|sombrah|sombre)\s*/, '').trim();
    const conf = Number(m.conf) || 0;
    log('wake heard', text, conf);
    if (Date.now() < listeningUntil) return;                       // already recording a question
    if (conf < (rest ? .55 : .72)) return;                          // too unsure: ignore
    const cmd = rest ? winHelpers.COMMANDS[rest] : null;
    if (!cmd) { listeningUntil = Date.now() + 17000; send('jarvis-listen', { wake: true }); return; }
    if (cmd === 'come') send('come', null);
    else if (cmd.startsWith('mood:')) send('expression', cmd.slice(5));
    else if (cmd === 'quiet') send('voice-stop', null);
    else send('pet-action', cmd);
  });
  function applyWake() {
    if (aware.cfg().wake && process.platform === 'win32') { if (wakeState === 'off') wakeState = 'starting'; wake.start(); }
    else { wake.stop(); wakeState = 'off'; }
  }
  app.whenReady().then(() => { applyWake(); setTimeout(() => pushAware(), 3000); });
  app.on('will-quit', () => { wake.stop(); aware.stop(); });
  voice.setFallback((text) => brain.geminiTTS(text));

  // microphone for push-to-talk (only our own pages are ever loaded)
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(perm === 'media'));
  session.defaultSession.setPermissionCheckHandler((_wc, perm) => perm === 'media');

  ipcMain.handle('brain:ask', (_e, q) => brain.ask(q || {}));

  // ---------------- typing box
  let askWin = null;
  function openAsk() {
    const pet = getWindow();
    if (!askWin || askWin.isDestroyed()) {
      askWin = new BrowserWindow({ width: 380, height: 66, frame: false, transparent: true, resizable: false, alwaysOnTop: true, skipTaskbar: true, show: false, backgroundColor: '#00000000',
        webPreferences: { preload: path.join(__dirname, 'ask-preload.js'), contextIsolation: true, nodeIntegration: false } });
      askWin.setAlwaysOnTop(true, 'screen-saver');
      askWin.loadFile(path.join(__dirname, 'ask.html'));
      askWin.on('blur', () => { if (askWin && !askWin.isDestroyed()) askWin.hide(); });
    }
    // place it under (or above) the pet, kept on the pet's screen
    const b = pet && !pet.isDestroyed() ? pet.getBounds() : screen.getPrimaryDisplay().workArea;
    const wa = screen.getDisplayMatching(b).workArea;
    let x = Math.round(b.x + b.width / 2 - 190), y = Math.round(b.y + b.height - 6);
    if (y + 66 > wa.y + wa.height) y = Math.round(b.y - 60);
    x = Math.max(wa.x, Math.min(wa.x + wa.width - 380, x)); y = Math.max(wa.y, Math.min(wa.y + wa.height - 66, y));
    askWin.setBounds({ x, y, width: 380, height: 66 });
    askWin.show(); askWin.focus(); askWin.webContents.send('ask:focus');
  }
  ipcMain.on('ask:close', () => askWin?.hide());
  ipcMain.on('ask:typed', async (_e, text) => {
    askWin?.hide();
    send('jarvis-thinking', { heard: text });
    const res = await brain.ask({ text });
    send('jarvis-reply', res);
  });

  // ---------------- hotkeys
  function registerKeys() {
    if (!app.isReady()) return;
    const env = voice.getEnv();
    const want = [[env.JARVIS_HOTKEY || 'Control+Space', () => send('jarvis-listen', null), 'Alt+J'], [env.JARVIS_TYPE_HOTKEY || 'Control+Shift+Space', openAsk, 'Alt+Shift+J']];
    const sig = want.map((w) => w[0]).join('|');
    if (registerKeys.sig === sig) return; registerKeys.sig = sig;
    registered.forEach((k) => { try { globalShortcut.unregister(k); } catch {} }); registered = [];
    for (const [k, fn, backup] of want) {
      let ok = false; try { ok = globalShortcut.register(k, fn); } catch {}
      if (ok) registered.push(k);
      else { try { if (globalShortcut.register(backup, fn)) registered.push(backup); } catch {} }
    }
    onChange();
  }
  app.whenReady().then(registerKeys);
  app.on('will-quit', () => globalShortcut.unregisterAll());

  function awareItems() {
    const c = aware.cfg();
    const set = (patch) => { aware.set(patch); applyWake(); pushAware(); onChange(); };
    return [
      { label: `Listen for “Sombra”${c.wake ? ` (${wakeState === 'on' ? 'listening' : wakeState})` : ''}`, type: 'checkbox', checked: c.wake, enabled: process.platform === 'win32', click: (i) => set({ wake: i.checked }) },
      { label: 'Know which app I’m using', type: 'checkbox', checked: c.apps, enabled: process.platform === 'win32', click: (i) => set({ apps: i.checked }) },
      { label: 'Let Sombra see my screen', type: 'checkbox', checked: c.screen, click: (i) => set({ screen: i.checked }) },
      { label: 'Keep me company', submenu: [['off', 'Off'], ['rarely', 'Rarely'], ['sometimes', 'Sometimes'], ['often', 'Often']].map(([k, l]) => ({ label: l, type: 'radio', checked: c.companion === k, click: () => set({ companion: k }) })) },
      { type: 'separator' },
    ];
  }

  function menuItems() {
    const env = voice.getEnv();
    const talkKey = registered[0] || 'hotkey', typeKey = registered[1] || 'hotkey';
    return voice.menuItems(send, {
      top: [
        { label: `Talk to me (${talkKey.replace('Control', 'Ctrl')})`, click: () => send('jarvis-listen', null) },
        { label: `Type to me (${typeKey.replace('Control', 'Ctrl')})`, click: openAsk },
        { label: env.GEMINI_API_KEY ? 'Brain: Gemini ready' : 'Brain: needs a Gemini key', enabled: false },
        { type: 'separator' },
        ...awareItems(),
      ],
      bottom: [
        { label: 'Open my notes', click: () => { const fs = require('fs'); if (!fs.existsSync(brain.notesFile)) fs.writeFileSync(brain.notesFile, ''); shell.openPath(brain.notesFile); } },
        { label: 'Forget our conversation', click: () => brain.forget() },
      ],
    });
  }
  ready = true;
  return { menuItems, push: () => { voice.push(); pushAware(); }, watching: () => aware.watching() };
}
module.exports = { create };
