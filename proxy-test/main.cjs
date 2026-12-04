const { app, BrowserWindow, session, ipcMain } = require('electron');
const http = require('node:http');
const path = require('node:path');

const PROXY_HOSTS = new Set(['23.237.103.43', 'ch.y1.redirtry.top']);
const TARGETS = {
  youtube: 'https://www.youtube.com/',
  google: 'https://www.google.com/',
  example: 'https://example.com/',
  ytimg: 'https://i.ytimg.com/',
  googlevideo: 'https://redirector.googlevideo.com/'
};

const testSession = session.fromPartition('fastproxy-test');
let credentials = { username: '', password: '' };
let proxyMode = 'fallback';
let pacServer;

function getProxyRoute() {
  if (proxyMode === 'primary') return 'HTTPS 23.237.103.43:8443';
  if (proxyMode === 'backup') return 'HTTPS ch.y1.redirtry.top:8443';
  return 'HTTPS 23.237.103.43:8443; HTTPS ch.y1.redirtry.top:8443';
}

function buildPac() {
  return [
    'function FindProxyForURL(url, host) {',
    '  host = host.toLowerCase();',
    "  var domains = ['youtube.com', 'googlevideo.com', 'ytimg.com', 'ggpht.com', 'youtu.be', 'yt3.googleusercontent.com'];",
    '  for (var i = 0; i < domains.length; i++) {',
    '    if (host === domains[i] || dnsDomainIs(host, "." + domains[i])) {',
    "      return '" + getProxyRoute() + "';",
    '    }',
    '  }',
    "  return 'DIRECT';",
    '}'
  ].join('\n');
}

function sendJson(event, payload) {
  event.returnValue = payload;
}

ipcMain.handle('proxy-test:save-credentials', (_event, values) => {
  credentials = {
    username: typeof values.username === 'string' ? values.username : '',
    password: typeof values.password === 'string' ? values.password : ''
  };
  return { saved: Boolean(credentials.username && credentials.password) };
});

ipcMain.handle('proxy-test:clear-credentials', () => {
  credentials = { username: '', password: '' };
  return { cleared: true };
});

ipcMain.handle('proxy-test:set-mode', async (_event, mode) => {
  if (!['fallback', 'primary', 'backup'].includes(mode)) {
    throw new Error('Неизвестный режим прокси');
  }

  proxyMode = mode;
  await testSession.forceReloadProxyConfig();
  await testSession.closeAllConnections();
  return { mode };
});

ipcMain.handle('proxy-test:resolve', async (_event, target) => {
  const url = TARGETS[target];
  if (!url) throw new Error('Неизвестный адрес');
  return { url, proxy: await testSession.resolveProxy(url) };
});

ipcMain.handle('proxy-test:open', async (_event, target) => {
  const url = TARGETS[target];
  if (!url) throw new Error('Неизвестный адрес');

  const win = new BrowserWindow({
    width: 1200,
    height: 820,
    show: true,
    webPreferences: {
      session: testSession,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  win.webContents.on('login', (event, _details, authInfo, callback) => {
    if (
      !authInfo.isProxy ||
      authInfo.port !== 8443 ||
      !PROXY_HOSTS.has(authInfo.host)
    ) return;

    console.log('FastProxy auth challenge:', authInfo.host, authInfo.port, authInfo.scheme);

    if (!credentials.username || !credentials.password) {
      event.preventDefault();
      callback();
      return;
    }

    event.preventDefault();
    callback(credentials.username, credentials.password);
  });

  win.webContents.on('did-fail-load', (_event, code, description, failedUrl, isMainFrame) => {
    if (isMainFrame) console.error('Page load failed:', code, description, failedUrl);
  });

  win.webContents.openDevTools({ mode: 'detach' });
  win.loadURL(url).catch((error) => console.error('Unable to open test URL:', error));

  return { opened: true, url };
});

app.whenReady().then(async () => {
  pacServer = http.createServer((request, response) => {
    if (request.url !== '/proxy.pac') {
      response.writeHead(404);
      response.end('Not found');
      return;
    }

    response.writeHead(200, {
      'Content-Type': 'application/x-ns-proxy-autoconfig; charset=utf-8',
      'Cache-Control': 'no-store'
    });
    response.end(buildPac());
  });

  await new Promise((resolve, reject) => {
    pacServer.once('error', reject);
    pacServer.listen(0, '127.0.0.1', resolve);
  });

  const address = pacServer.address();
  const pacUrl = 'http://127.0.0.1:' + address.port + '/proxy.pac';

  await testSession.setProxy({ pacScript: pacUrl });

  console.log('FastProxy test PAC:', pacUrl);
  console.log('PAC routes only the selected YouTube domains through FastProxy.');

  const controlWindow = new BrowserWindow({
    width: 900,
    height: 900,
    minWidth: 760,
    minHeight: 700,
    title: 'FastProxy · Electron test',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  await controlWindow.loadFile(path.join(__dirname, 'index.html'));
});

app.on('before-quit', () => {
  credentials = { username: '', password: '' };
  if (pacServer) pacServer.close();
});

app.on('window-all-closed', () => app.quit());
