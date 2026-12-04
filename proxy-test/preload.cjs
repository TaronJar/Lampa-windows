const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('fastProxyTest', {
  saveCredentials: (values) => ipcRenderer.invoke('proxy-test:save-credentials', values),
  clearCredentials: () => ipcRenderer.invoke('proxy-test:clear-credentials'),
  setMode: (mode) => ipcRenderer.invoke('proxy-test:set-mode', mode),
  resolve: (target) => ipcRenderer.invoke('proxy-test:resolve', target),
  open: (target) => ipcRenderer.invoke('proxy-test:open', target)
});
