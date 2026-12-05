// Bear Hood Pet: Jarvis wiring for the main process. Creates the voice + brain, the hotkeys,
// the little typing box, and the IPC the pet window uses. Kept out of main.js on purpose.
const path = require('path');
const { BrowserWindow, globalShortcut, session, screen } = require('electron');
const voiceModule = require('./voice');
const brainModule = require('./brain');

function create({ app, ipcMain, shell, getWindow, send, onChange }) {
  let ready = false, registered = [];
  const voice = voiceModule.create({ app, ipcMain, shell, getWindow, onChange: () => { if (ready) { onChange(); registerKeys(); } } });
  const brain = brainModule.create({ app, shell, getEnv: voice.getEnv, petCommand: (type, arg, delay = 0) => setTimeout(() => send(type, arg), delay) });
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

  function menuItems() {
    const env = voice.getEnv();
    const talkKey = registered[0] || 'hotkey', typeKey = registered[1] || 'hotkey';
    return voice.menuItems(send, {
      top: [
        { label: `Talk to me (${talkKey.replace('Control', 'Ctrl')})`, click: () => send('jarvis-listen', null) },
        { label: `Type to me (${typeKey.replace('Control', 'Ctrl')})`, click: openAsk },
        { label: env.GEMINI_API_KEY ? 'Brain: Gemini ready' : 'Brain: needs a Gemini key', enabled: false },
        { type: 'separator' },
      ],
      bottom: [
        { label: 'Open my notes', click: () => { const fs = require('fs'); if (!fs.existsSync(brain.notesFile)) fs.writeFileSync(brain.notesFile, ''); shell.openPath(brain.notesFile); } },
        { label: 'Forget our conversation', click: () => brain.forget() },
      ],
    });
  }
  ready = true;
  return { menuItems, push: voice.push };
}
module.exports = { create };
