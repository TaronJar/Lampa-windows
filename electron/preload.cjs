const { contextBridge, ipcRenderer } = require('electron');

const appVersion = ipcRenderer.sendSync('lampa:get-app-version');

let torrServerStatus = { text: 'Подготовка TorrServer...', pending: true };

ipcRenderer.on('torrserver-status', (_event, status) => {
  torrServerStatus = status;
});

contextBridge.exposeInMainWorld('lampaDesktop', Object.freeze({
  platform: 'windows',
  version: appVersion,
  isDesktop: true,
  openYouTubeAuth: () => ipcRenderer.send('lampa:open-youtube-auth'),
  getTorrServerStatus: () => torrServerStatus,
  launchExternalApp: (executablePath, args = []) => ipcRenderer.invoke('lampa:launch-external-app', executablePath, args),
  onTorrServerStatus: (callback) => {
    if (typeof callback === 'function') {
      // Deliver the latest known state immediately so a late subscriber
      // cannot miss the startup status event sent before Lampa initializes.
      callback(torrServerStatus);
      ipcRenderer.on('torrserver-status', (_event, status) => {
        torrServerStatus = status;
        callback(status);
      });
    }
  }
}));
