const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('lampaDesktop', Object.freeze({
  platform: 'windows',
  isDesktop: true
}));
