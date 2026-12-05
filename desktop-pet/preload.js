const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pet', {
  loadModel: () => ipcRenderer.invoke('load-model'),
  getSettings: () => ipcRenderer.invoke('get-settings'),
  move: (x, y) => ipcRenderer.send('move', x, y),
  ignoreMouse: (v) => ipcRenderer.send('ignore-mouse', v),
  resizeBy: (f) => ipcRenderer.send('resize-by', f),
  setSizeAnchored: (px) => ipcRenderer.send('set-size-anchored', px),
  contextMenu: () => ipcRenderer.send('context-menu'),
  firstRunDone: () => ipcRenderer.send('first-run-done'),
  onTick: (f) => ipcRenderer.on('tick', (_e, m) => f(m)),
  onCommand: (f) => ipcRenderer.on('command', (_e, m) => f(m)),
  onSettings: (f) => ipcRenderer.on('settings', (_e, m) => f(m)),
  voice: {
    speak: (text) => ipcRenderer.invoke('voice:speak', text),
    config: () => ipcRenderer.invoke('voice:config'),
    onConfig: (f) => ipcRenderer.on('voice-config', (_e, c) => f(c)),
  },
  brain: { ask: (q) => ipcRenderer.invoke('brain:ask', q) },
});
