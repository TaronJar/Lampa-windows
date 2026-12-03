const { contextBridge, ipcRenderer } = require('electron');

let torrServerStatus = { text: 'Подготовка TorrServer...', pending: true };

ipcRenderer.on('torrserver-status', (_event, status) => {
  torrServerStatus = status;
});

contextBridge.exposeInMainWorld('lampaDesktop', Object.freeze({
  platform: 'windows',
  isDesktop: true,
  getTorrServerStatus: () => torrServerStatus,
  onTorrServerStatus: (callback) => {
    if (typeof callback === 'function') {
      ipcRenderer.on('torrserver-status', (_event, status) => callback(status));
    }
  }
}));
