const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('falak', {
  call: async (k, a) => { const r = await ipcRenderer.invoke(k, a); if (r.error) throw new Error(r.error); return r.ok; },
  onCmd: f => ipcRenderer.on('cmd', (_e, m) => f(m)),
  onLog: f => ipcRenderer.on('log', (_e, m) => f(m))
});
