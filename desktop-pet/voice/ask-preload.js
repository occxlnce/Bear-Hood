const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('ask', {
  send: (text) => ipcRenderer.send('ask:typed', text),
  close: () => ipcRenderer.send('ask:close'),
  onFocus: (f) => ipcRenderer.on('ask:focus', () => f()),
});
