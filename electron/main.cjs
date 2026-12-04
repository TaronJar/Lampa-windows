const { app, BrowserWindow, Menu, shell, dialog, ipcMain, session } = require('electron');
const { autoUpdater } = require('electron-updater');
const path = require('node:path');

// Keep the Windows edition's profile separate from the original Lampa installation.
// Set this before app readiness so Chromium storage and all app data use the new folder.
const isPortableBuild = Boolean(process.env.PORTABLE_EXECUTABLE_DIR);
const userDataDirectory = isPortableBuild
  ? path.join(process.env.PORTABLE_EXECUTABLE_DIR, 'Lampa-Portable-Data')
  : path.join(app.getPath('appData'), 'Lampa-Windows');
app.setPath('userData', userDataDirectory);

ipcMain.on('lampa:get-app-version', (event) => {
  event.returnValue = app.getVersion();
});

ipcMain.on('lampa:open-youtube-auth', (event) => {
  const parentWindow = BrowserWindow.fromWebContents(event.sender);
  createYouTubeAuthWindow(parentWindow);
});

ipcMain.handle('lampa:launch-external-app', async (_event, executablePath, args = []) => {
  if (process.platform !== 'win32' || typeof executablePath !== 'string' || !path.isAbsolute(executablePath)) {
    throw new Error('Некорректный путь к внешнему плееру');
  }

  if (!Array.isArray(args) || !args.every((argument) => typeof argument === 'string')) {
    throw new Error('Некорректные аргументы внешнего плеера');
  }

  const stats = await fs.promises.stat(executablePath);
  if (!stats.isFile()) throw new Error('Файл внешнего плеера не найден');

  return new Promise((resolve, reject) => {
    const child = spawn(executablePath, args, {
      windowsHide: true,
      detached: true,
      stdio: 'ignore'
    });

    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve({ launched: true });
    });
  });
});
const fs = require('node:fs');
const http = require('node:http');
const fspRename = (source, destination) => fs.promises.rename(source, destination);
const net = require('node:net');
const crypto = require('node:crypto');
const { createReadStream, createWriteStream } = require('node:fs');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { spawn } = require('node:child_process');

const isDev = !app.isPackaged;
const DEV_URL = 'http://localhost:3000';
const TORRSERVER_PORT = 8090;
const TORRSERVER_EXE = 'TorrServer-gst-windows-amd64.exe';
const TORRSERVER_VERSION = 'MatriX.152';
const TORRSERVER_URL = `https://github.com/YouROK/TorrServer/releases/download/${TORRSERVER_VERSION}/${TORRSERVER_EXE}`;
const TORRSERVER_SHA256 = '608998b91c8e726987ea799d8b943c8c0a2092a83ee7674e5a2484b1a9e2ae82';
const UPDATE_CHECK_INTERVAL = 6 * 60 * 60 * 1000;

const FASTPROXY_PROXY_HOSTS = ['23.237.103.43', 'ch.y1.redirtry.top'];
const FASTPROXY_PROXY_PORT = 8443;
const FASTPROXY_CREDENTIALS = Object.freeze({
  username: 'fpo400728',
  password: 'fpo400728'
});

let fastProxyPacServer = null;

function buildFastProxyPac() {
  return `function FindProxyForURL(url, host) {
  host = host.toLowerCase();

  var youtubeDomains = [
    'youtube.com',
    'googlevideo.com',
    'ytimg.com',
    'ggpht.com',
    'youtu.be',
    'yt3.googleusercontent.com',
    'suggestqueries-clients6.youtube.com'
  ];

  for (var i = 0; i < youtubeDomains.length; i++) {
    var domain = youtubeDomains[i];
    if (host === domain || dnsDomainIs(host, '.' + domain)) {
      return 'HTTPS 23.237.103.43:8443; HTTPS ch.y1.redirtry.top:8443; DIRECT';
    }
  }

  return 'DIRECT';
}`;
}

async function configureFastProxy() {
  try {
    const pac = buildFastProxyPac();
    fastProxyPacServer = http.createServer((request, response) => {
      if (request.url !== '/fastproxy.pac') {
        response.writeHead(404);
        response.end('Not found');
        return;
      }

      response.writeHead(200, {
        'Content-Type': 'application/x-ns-proxy-autoconfig; charset=utf-8',
        'Cache-Control': 'no-store'
      });
      response.end(pac);
    });

    await new Promise((resolve, reject) => {
      fastProxyPacServer.once('error', reject);
      fastProxyPacServer.listen(0, '127.0.0.1', resolve);
    });

    const pacUrl = `http://127.0.0.1:${fastProxyPacServer.address().port}/fastproxy.pac`;
    await session.defaultSession.setProxy({ pacScript: pacUrl });

    app.on('login', (event, webContents, details, authInfo, callback) => {
      if (
        !authInfo?.isProxy ||
        authInfo.port !== FASTPROXY_PROXY_PORT ||
        !FASTPROXY_PROXY_HOSTS.includes(String(authInfo.host).toLowerCase())
      ) {
        return;
      }

      event.preventDefault();
      callback(FASTPROXY_CREDENTIALS.username, FASTPROXY_CREDENTIALS.password);
    });

    console.log('FastProxy enabled: YouTube domains only; all other hosts use DIRECT.');
  } catch (error) {
    if (fastProxyPacServer) {
      fastProxyPacServer.close();
      fastProxyPacServer = null;
    }
    console.error('FastProxy setup failed; continuing without FastProxy:', error);
  }
}

let torrServerProcess = null;
let updateCheckTimer = null;
let updateCheckRunning = false;
let updateWindow = null;
let youtubeAuthWindow = null;
let aboutWindow = null;
let whatsNewWindow = null;

let updateProgressState = null;

function setUpdateProgress(status, percent = 0, detail = '') {
  updateProgressState = { status, percent: Math.max(0, Math.min(100, Math.round(percent))), detail };

  const payload = JSON.stringify(updateProgressState);
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed() || win.webContents.isDestroyed()) continue;

    win.webContents.executeJavaScript(`(() => {
      const state = ${payload};
      let panel = document.getElementById('lampa-update-progress');
      if (!panel) {
        panel = document.createElement('div');
        panel.id = 'lampa-update-progress';
        panel.innerHTML = '<div class="lup-head"><span class="lup-mark"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18h6m-5 3h4m-2-20a7 7 0 0 0-4 12.75c.8.57 1.25 1.34 1.4 2.25h5.2c.15-.91.6-1.68 1.4-2.25A7 7 0 0 0 12 1Z"/><path d="M12 1v-1M4.93 3.93 3.5 2.5m15.57 1.43 1.43-1.43M5 11H3m18 0h-2"/></svg></span><div class="lup-titles"><div class="lup-title">Обновление Lampa</div><div class="lup-status"></div></div><div class="lup-percent">0%</div></div><div class="lup-track"><div class="lup-fill"></div></div><div class="lup-detail"></div>';
        const style = document.createElement('style');
        style.id = 'lampa-update-progress-style';
        style.textContent = \`
          #lampa-update-progress {
            position: fixed; z-index: 2147483646; top: 48px; right: 20px;
            width: 320px; padding: 16px 18px 14px; border: 1px solid rgba(255,255,255,.09);
            border-radius: 14px; color: #fff; background: rgba(29, 31, 32, .97);
            box-shadow: 0 12px 34px rgba(0,0,0,.34); font: 13px/1.45 "SegoeUI", "Segoe UI", sans-serif;
            pointer-events: none; backdrop-filter: blur(12px);
          }
          #lampa-update-progress .lup-head { display:flex; align-items:center; gap:10px; }
          #lampa-update-progress .lup-mark {
            width:30px; height:30px; flex:0 0 30px; display:grid; place-items:center;
            border-radius:9px; color:#fff; background:rgba(255,255,255,.1);
          }
          #lampa-update-progress .lup-mark svg { width:19px; height:19px; fill:none; stroke:currentColor; stroke-width:1.7; stroke-linecap:round; stroke-linejoin:round; }
          #lampa-update-progress .lup-titles { min-width:0; flex:1; }
          #lampa-update-progress .lup-title { font-size:13px; font-weight:600; }
          #lampa-update-progress .lup-status { margin-top:2px; color:rgba(255,255,255,.62); font-size:12px; }
          #lampa-update-progress .lup-percent { color:#fff; font-size:14px; font-weight:700; font-variant-numeric:tabular-nums; }
          #lampa-update-progress .lup-track { height:5px; margin-top:12px; overflow:hidden; border-radius:8px; background:rgba(255,255,255,.13); }
          #lampa-update-progress .lup-fill { width:0; height:100%; border-radius:8px; background:#fff; transition:width .2s ease; }
          #lampa-update-progress .lup-detail { margin-top:7px; color:rgba(255,255,255,.52); font-size:11px; }\`;
        document.head.appendChild(style);
        document.body.appendChild(panel);
      }
      if (state.status === 'hide') {
        panel.remove();
        document.getElementById('lampa-update-progress-style')?.remove();
        return;
      }
      panel.querySelector('.lup-status').textContent = state.status;
      panel.querySelector('.lup-percent').textContent = state.percent + '%';
      panel.querySelector('.lup-fill').style.width = state.percent + '%';
      panel.querySelector('.lup-detail').textContent = state.detail || 'Пожалуйста, не закрывайте приложение';
    })()`).catch(() => {});
  }
}

function showUpdateReadyWindow(version) {
  return new Promise((resolve) => {
    if (updateWindow && !updateWindow.isDestroyed()) {
      updateWindow.focus();
      resolve('later');
      return;
    }

    const parent = BrowserWindow.getAllWindows().find((window) => !window.isDestroyed());
    let choice = 'later';
    let settled = false;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      choice = result;
      resolve(choice);
      if (updateWindow && !updateWindow.isDestroyed()) updateWindow.close();
    };

    const win = new BrowserWindow({
      width: 460,
      height: 310,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      show: false,
      frame: false,
      transparent: false,
      backgroundColor: '#11151d',
      autoHideMenuBar: true,
      modal: Boolean(parent),
      parent: parent || undefined,
      center: true,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true
      }
    });

    updateWindow = win;

    win.webContents.on('will-navigate', (event, url) => {
      if (!url.startsWith('lampa-update://')) return;
      event.preventDefault();
      const action = url.slice('lampa-update://'.length).split(/[/?#]/)[0];
      finish(action === 'install' ? 'install' : 'later');
    });

    win.once('ready-to-show', () => {
      if (!win.isDestroyed()) win.show();
    });

    win.on('closed', () => {
      if (!settled) {
        settled = true;
        resolve(choice);
      }
      if (updateWindow === win) updateWindow = null;
    });

    const html = `<!doctype html>
<html lang="ru">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
<title>Обновление Lampa</title>
<style>
  * { box-sizing: border-box; }
  html, body { width: 100%; height: 100%; margin: 0; }
  body {
    display: grid; place-items: center; overflow: hidden;
    color: #fff; background: #1d1f20;
    font-family: "SegoeUI", "Segoe UI", sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  .window { width: 100%; height: 100%; padding: 28px 30px 25px; position: relative; }
  .top { display: flex; align-items: center; gap: 13px; margin-bottom: 22px; }
  .logo {
    width: 42px; height: 42px; border-radius: 13px;
    display: grid; place-items: center;
    color: #fff; background: rgba(255,255,255,.1);
    box-shadow: none;
  }
  .logo svg { width: 25px; height: 25px; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
  .brand { font-size: 18px; font-weight: 400; letter-spacing: 0; }
  .eyebrow { margin-top: 4px; color: rgba(255,255,255,.55); font-size: 12px; letter-spacing: 0; text-transform: none; }
  h1 { margin: 0 0 12px; font-size: 25px; font-weight: 300; letter-spacing: 0; }
  .description { margin: 0; color: rgba(255,255,255,.7); font-size: 14px; line-height: 1.6; font-weight: 300; }
  .version {
    display: inline-flex; align-items: center; gap: 8px; margin-top: 18px;
    padding: 9px 12px; border: 0; border-radius: .7em;
    color: rgba(255,255,255,.82); background: rgba(255,255,255,.1); font-size: 13px;
  }
  .dot { width: 7px; height: 7px; border-radius: 50%; background: #fff; opacity: .8; }
  .actions { position: absolute; left: 30px; right: 30px; bottom: 25px; display: flex; justify-content: flex-end; gap: 10px; }
  a {
    height: 42px; display: inline-flex; align-items: center; justify-content: center;
    padding: 0 17px; border-radius: .7em; text-decoration: none;
    font-size: 14px; font-weight: 600; transition: filter .15s, background .15s;
  }
  a:hover { filter: brightness(1.12); }
  .later { color: rgba(255,255,255,.9); border: 0; background: rgba(255,255,255,.1); }
  .install { color: #1d1f20; background: #fff; box-shadow: none; }
</style>
</head>
<body>
  <main class="window">
    <div class="top">
      <div class="logo"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18h6m-5 3h4m-2-20a7 7 0 0 0-4 12.75c.8.57 1.25 1.34 1.4 2.25h5.2c.15-.91.6-1.68 1.4-2.25A7 7 0 0 0 12 1Z"/><path d="M12 1v-1M4.93 3.93 3.5 2.5m15.57 1.43 1.43-1.43M5 11H3m18 0h-2"/></svg></div>
      <div><div class="brand">Lampa</div><div class="eyebrow">Обновление приложения</div></div>
    </div>
    <h1>Новая версия готова</h1>
    <p class="description">Обновление уже загружено и готово к установке. Перезапустите приложение сейчас или продолжайте пользоваться текущей версией. Установка также произойдёт при следующем закрытии Lampa.</p>
    <div class="version"><span class="dot"></span> Версия ${version}</div>
    <div class="actions">
      <a class="later" href="lampa-update://later">Позже</a>
      <a class="install" href="lampa-update://install">Перезапустить сейчас</a>
    </div>
  </main>
</body>
</html>`;

    win.loadURL('data:text/html;charset=UTF-8,' + encodeURIComponent(html)).catch((error) => {
      console.error('Unable to load update window:', error);
      finish('later');
    });
  });
}

function configureAutoUpdates() {
  // Development builds and non-Windows platforms must never query production releases.
  if (!app.isPackaged || process.platform !== 'win32' || isPortableBuild) return;

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowDowngrade = false;
  autoUpdater.logger = console;

  autoUpdater.on('checking-for-update', () => {
    console.log('Lampa: checking for updates...');
  });

  autoUpdater.on('update-available', (info) => {
    console.log('Lampa update available:', info.version);
    setUpdateProgress('Подготовка загрузки обновления', 0, `Доступна версия ${info.version}`);
  });

  autoUpdater.on('update-not-available', (info) => {
    console.log('Lampa is up to date:', info.version);
  });

  autoUpdater.on('download-progress', (progress) => {
    const percent = Math.round(progress.percent);
    const transferred = (progress.transferred / 1024 / 1024).toFixed(1);
    const total = (progress.total / 1024 / 1024).toFixed(1);
    const speed = (progress.bytesPerSecond / 1024 / 1024).toFixed(1);
    console.log(`Lampa update download: ${percent}%`);
    setUpdateProgress('Загрузка обновления', percent, `${transferred} из ${total} МБ · ${speed} МБ/с`);
  });

  autoUpdater.on('update-downloaded', async (info) => {
    console.log('Lampa update downloaded:', info.version);
    setUpdateProgress('hide');

    try {
      const markerPath = path.join(app.getPath('userData'), 'last-version.json');
      fs.mkdirSync(path.dirname(markerPath), { recursive: true });
      fs.writeFileSync(markerPath, JSON.stringify({ version: app.getVersion() }, null, 2), 'utf8');
    } catch (error) {
      console.error('Unable to save the current version before updating:', error);
    }

    try {
      const choice = await showUpdateReadyWindow(info.version);

      if (choice === 'install') {
        app.isQuitting = true;
        autoUpdater.quitAndInstall(false, true);
      }
    } catch (error) {
      console.error('Unable to show update-ready window:', error);
    }
  });

  autoUpdater.on('error', (error) => {
    // Update checks are best-effort: an offline launch must not interrupt Lampa.
    setUpdateProgress('hide');
    console.error('Lampa auto-update error:', error);
  });

  const checkForUpdates = async () => {
    if (updateCheckRunning || !app.isReady() || app.isQuitting) return;

    updateCheckRunning = true;
    try {
      await autoUpdater.checkForUpdates();
    } catch (error) {
      console.error('Lampa update check failed:', error);
    } finally {
      updateCheckRunning = false;
    }
  };

  // Give the main window and Lampa startup time before checking GitHub.
  setTimeout(checkForUpdates, 10000);
  updateCheckTimer = setInterval(checkForUpdates, UPDATE_CHECK_INTERVAL);
}

function isTcpPortListening(port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: '127.0.0.1', port });
    let settled = false;

    const finish = (listening) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(listening);
    };

    socket.setTimeout(500);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

let currentTorrServerStatus = { text: 'Подготовка TorrServer...', pending: true };

function updateTorrServerStatus(win, text, pending = false) {
  currentTorrServerStatus = { text, pending };

  if (win && !win.isDestroyed()) {
    win.webContents.send('torrserver-status', currentTorrServerStatus);
  }
}

async function getFileSha256(filePath) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest('hex');
}

async function downloadTorrServer(destination, win) {
  const temporaryPath = destination + '.download';
  updateTorrServerStatus(win, 'Загрузка TorrServer', true);

  try {
    const response = await fetch(TORRSERVER_URL, {
      redirect: 'follow',
      signal: AbortSignal.timeout(10 * 60 * 1000)
    });

    if (!response.ok || !response.body) {
      throw new Error(`Download failed: HTTP ${response.status}`);
    }

    await pipeline(
      Readable.fromWeb(response.body),
      createWriteStream(temporaryPath)
    );

    const actualHash = await getFileSha256(temporaryPath);
    if (actualHash !== TORRSERVER_SHA256) {
      throw new Error('TorrServer SHA-256 verification failed');
    }

    await fspRename(temporaryPath, destination);
  } catch (error) {
    fs.rmSync(temporaryPath, { force: true });
    throw error;
  }
}

async function configureTorrServerDefaults(dataDirectory) {
  const markerPath = path.join(dataDirectory, '.avi-transcode-default-applied');

  // Apply this default only once. After that, the user's TorrServer setting is authoritative.
  if (fs.existsSync(markerPath)) return;

  try {
    const response = await fetch(`http://127.0.0.1:${TORRSERVER_PORT}/gst/settings`, {
      signal: AbortSignal.timeout(5000)
    });

    if (!response.ok) {
      throw new Error(`TorrServer settings request failed: HTTP ${response.status}`);
    }

    const settings = await response.json();
    if (settings.built_in !== true || !settings.config) {
      console.log('TorrServer GStreamer settings are unavailable; AVI default was not changed.');
      return;
    }

    if (settings.config.TranscodeAVI !== true) {
      const saveResponse = await fetch(`http://127.0.0.1:${TORRSERVER_PORT}/gst/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'set',
          config: { ...settings.config, TranscodeAVI: true }
        }),
        signal: AbortSignal.timeout(5000)
      });

      if (!saveResponse.ok) {
        throw new Error(`Unable to enable AVI transcoding: HTTP ${saveResponse.status}`);
      }

      console.log('TorrServer: AVI transcoding enabled as the initial default.');
    } else {
      console.log('TorrServer: AVI transcoding is already enabled.');
    }

    fs.writeFileSync(markerPath, new Date().toISOString(), 'utf8');
  } catch (error) {
    // Do not block Lampa startup if TorrServer settings cannot be updated.
    console.error('Unable to apply the initial TorrServer AVI setting:', error);
  }
}

async function startTorrServer(win) {
  updateTorrServerStatus(win, 'Подготовка TorrServer...', true);
  if (process.platform !== 'win32') {
    updateTorrServerStatus(win, 'TorrServer доступен только в Windows', false);
    return;
  }

  // This folder is writable and survives application updates/reinstalls.
  // A manually supplied binary here takes priority over the bundled copy.
  const dataDirectory = path.join(app.getPath('userData'), 'TorrServer');
  fs.mkdirSync(dataDirectory, { recursive: true });

  const manualExecutable = path.join(dataDirectory, TORRSERVER_EXE);
  const bundledExecutable = app.isPackaged
    ? path.join(process.resourcesPath, 'torrserver', TORRSERVER_EXE)
    : path.join(__dirname, '..', 'vendor', 'torrserver', TORRSERVER_EXE);

  let executable = [manualExecutable, bundledExecutable]
    .find((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile());

  if (!executable) {
    try {
      await downloadTorrServer(manualExecutable, win);
      executable = manualExecutable;
    } catch (error) {
      console.error('Failed to download TorrServer:', error);
      updateTorrServerStatus(win, 'Не удалось загрузить TorrServer', false);
      return;
    }
  }

  updateTorrServerStatus(win, 'Запуск TorrServer...', true);

  if (await isTcpPortListening(TORRSERVER_PORT)) {
    console.log('TorrServer port is already in use; leaving the existing process untouched.');
    updateTorrServerStatus(win, 'TorrServer уже запущен', false);
    return;
  }

  try {
    const server = spawn(
      executable,
      ['-p', String(TORRSERVER_PORT), '-d', dataDirectory],
      {
        cwd: dataDirectory,
        windowsHide: true,
        stdio: 'ignore',
        detached: false
      }
    );

    torrServerProcess = server;

    server.once('error', (error) => {
      console.error('Failed to start TorrServer:', error);
      updateTorrServerStatus(win, 'Не удалось запустить TorrServer', false);
      if (torrServerProcess === server) torrServerProcess = null;
    });

    server.once('exit', (code, signal) => {
      console.log('TorrServer exited:', { code, signal });
      if (torrServerProcess === server) torrServerProcess = null;
      if (!app.isQuitting) updateTorrServerStatus(win, 'TorrServer завершился', false);
    });

    for (let attempt = 0; attempt < 60; attempt++) {
      if (await isTcpPortListening(TORRSERVER_PORT)) {
        await configureTorrServerDefaults(dataDirectory);
        updateTorrServerStatus(win, 'TorrServer запущен', false);
        return;
      }
      if (server.pid === undefined || server.exitCode !== null || server.signalCode !== null) break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }

    updateTorrServerStatus(win, 'TorrServer не ответил за 15 секунд', false);
  } catch (error) {
    console.error('Failed to start TorrServer:', error);
    updateTorrServerStatus(win, 'Ошибка запуска TorrServer', false);
    torrServerProcess = null;
  }
}

function stopTorrServer() {
  const server = torrServerProcess;
  torrServerProcess = null;

  if (server && !server.killed) {
    try {
      server.kill();
    } catch (error) {
      console.error('Failed to stop TorrServer:', error);
    }
  }
}

function createYouTubeAuthWindow(parentWindow) {
  if (youtubeAuthWindow && !youtubeAuthWindow.isDestroyed()) {
    youtubeAuthWindow.focus();
    return youtubeAuthWindow;
  }

  youtubeAuthWindow = new BrowserWindow({
    width: 1100,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    show: false,
    autoHideMenuBar: true,
    title: 'YouTube — вход в аккаунт',
    backgroundColor: '#111111',
    parent: parentWindow,
    webPreferences: {
      session: session.defaultSession,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true
    }
  });

  youtubeAuthWindow.once('ready-to-show', () => {
    if (youtubeAuthWindow && !youtubeAuthWindow.isDestroyed()) {
      youtubeAuthWindow.show();
      youtubeAuthWindow.focus();
    }
  });

  // Keep Google/YouTube sign-in popups inside this same Electron session.
  youtubeAuthWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) return { action: 'allow' };
    return { action: 'deny' };
  });

  youtubeAuthWindow.on('closed', () => {
    youtubeAuthWindow = null;
  });

  youtubeAuthWindow.loadURL('https://www.youtube.com/').catch((error) => {
    console.error('Unable to open YouTube sign-in window:', error);
  });

  return youtubeAuthWindow;
}

function getLampaVersion() {
  try {
    const assemblyPath = path.join(__dirname, '..', 'build', 'github', 'lampa', 'assembly.json');
    const assembly = JSON.parse(fs.readFileSync(assemblyPath, 'utf8'));
    return typeof assembly.app_version === 'string' ? assembly.app_version : 'Неизвестно';
  } catch (error) {
    console.warn('Unable to read Lampa version:', error);
    return 'Неизвестно';
  }
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[character]);
}

function createWhatsNewWindow(parentWindow, previousVersion) {
  if (whatsNewWindow && !whatsNewWindow.isDestroyed()) {
    whatsNewWindow.focus();
    return whatsNewWindow;
  }

  const version = app.getVersion();
  let releaseNotes = [];

  try {
    const changelogPath = path.join(__dirname, '..', 'CHANGELOG.md');
    const lines = fs.readFileSync(changelogPath, 'utf8').split(/\r?\n/);
    const headingIndex = lines.findIndex((line) => line.startsWith('## [' + version + ']'));

    if (headingIndex !== -1) {
      for (const line of lines.slice(headingIndex + 1)) {
        if (line.startsWith('## ')) break;
        const item = line.match(/^\s*-\s+(.+)$/);
        if (item) releaseNotes.push(item[1]);
      }
    }
  } catch (error) {
    console.warn('Unable to read CHANGELOG.md:', error);
  }

  const notesHtml = releaseNotes.length
    ? '<ul>' + releaseNotes.map((note) => '<li>' + escapeHtml(note) + '</li>').join('') + '</ul>'
    : '<p class="empty">Список изменений для этой версии пока не добавлен.</p>';

  const win = new BrowserWindow({
    width: 560,
    height: 480,
    minWidth: 500,
    minHeight: 420,
    resizable: true,
    show: false,
    modal: Boolean(parentWindow),
    parent: parentWindow || undefined,
    center: true,
    title: 'Что нового в Lampa Windows',
    backgroundColor: '#1d1f20',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  whatsNewWindow = win;

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) win.show();
  });

  win.on('closed', () => {
    if (whatsNewWindow === win) whatsNewWindow = null;
  });

  const html = '<!doctype html>' +
    '<html lang="ru"><head><meta charset="UTF-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\';">' +
    '<title>Что нового</title><style>' +
    '*{box-sizing:border-box}html,body{width:100%;height:100%;margin:0}' +
    'body{color:#fff;background:#1d1f20;font:14px/1.6 "Segoe UI",sans-serif;-webkit-font-smoothing:antialiased}' +
    'main{min-height:100%;padding:30px 34px 28px;display:flex;flex-direction:column}' +
    '.eyebrow{color:rgba(255,255,255,.5);font-size:12px}h1{margin:5px 0 2px;font-size:25px;font-weight:500}' +
    '.subtitle{margin:0 0 24px;color:rgba(255,255,255,.58)}h2{margin:0 0 12px;font-size:15px;font-weight:600}' +
    'ul{margin:0;padding-left:21px;color:rgba(255,255,255,.82)}li{padding:0 0 10px 3px}' +
    '.empty{color:rgba(255,255,255,.62)}.footer{margin-top:auto;padding-top:24px;color:rgba(255,255,255,.4);font-size:12px}' +
    'a{color:#b8d8ff;text-decoration:none}a:hover{text-decoration:underline}</style></head><body><main>' +
    '<div class="eyebrow">Lampa Windows · обновление с версии ' + escapeHtml(previousVersion) + '</div>' +
    '<h1>Что нового</h1><p class="subtitle">Установлена версия ' + escapeHtml(version) + '</p>' +
    '<section><h2>Изменения в этой версии</h2>' + notesHtml + '</section>' +
    '<div class="footer">Полная история изменений доступна в <a href="https://github.com/TaronJar/lampa-windows/blob/main/CHANGELOG.md" target="_blank" rel="noreferrer">CHANGELOG.md</a>.</div>' +
    '</main></body></html>';

  win.loadURL('data:text/html;charset=UTF-8,' + encodeURIComponent(html)).catch((error) => {
    console.error('Unable to load What’s New window:', error);
  });

  return win;
}

function showWhatsNewIfUpdated(parentWindow) {
  const markerPath = path.join(app.getPath('userData'), 'last-version.json');
  const currentVersion = app.getVersion();

  try {
    fs.mkdirSync(path.dirname(markerPath), { recursive: true });

    if (!fs.existsSync(markerPath)) {
      fs.writeFileSync(markerPath, JSON.stringify({ version: currentVersion }, null, 2), 'utf8');
      return;
    }

    let previousVersion = null;
    try {
      previousVersion = JSON.parse(fs.readFileSync(markerPath, 'utf8')).version;
    } catch (error) {
      console.warn('Unable to read previous application version:', error);
    }

    if (typeof previousVersion === 'string' && previousVersion !== currentVersion) {
      createWhatsNewWindow(parentWindow, previousVersion);
    }

    fs.writeFileSync(markerPath, JSON.stringify({ version: currentVersion }, null, 2), 'utf8');
  } catch (error) {
    console.error('Unable to check application version history:', error);
  }
}

function createAboutWindow(parentWindow) {
  if (aboutWindow && !aboutWindow.isDestroyed()) {
    aboutWindow.focus();
    return aboutWindow;
  }

  const appVersion = app.getVersion();
  const electronVersion = process.versions.electron;
  const lampaVersion = getLampaVersion();

  aboutWindow = new BrowserWindow({
    width: 480,
    height: 390,
    minWidth: 480,
    minHeight: 390,
    maxWidth: 480,
    maxHeight: 390,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    show: false,
    modal: Boolean(parentWindow),
    parent: parentWindow || undefined,
    center: true,
    title: 'О Lampa Windows',
    backgroundColor: '#1d1f20',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  aboutWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  aboutWindow.once('ready-to-show', () => {
    if (aboutWindow && !aboutWindow.isDestroyed()) aboutWindow.show();
  });

  aboutWindow.on('closed', () => {
    aboutWindow = null;
  });

  const html = `<!doctype html>
<html lang="ru">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
<title>О Lampa Windows</title>
<style>
  * { box-sizing: border-box; }
  html, body { width: 100%; height: 100%; margin: 0; }
  body { color: #fff; background: #1d1f20; font: 14px/1.5 "Segoe UI", sans-serif; -webkit-font-smoothing: antialiased; }
  main { padding: 30px 32px; }
  h1 { margin: 0; font-size: 23px; font-weight: 500; }
  .subtitle { margin: 5px 0 24px; color: rgba(255,255,255,.58); }
  .versions { padding: 15px 17px; border-radius: 12px; background: rgba(255,255,255,.06); }
  .version { display: flex; justify-content: space-between; gap: 16px; padding: 7px 0; }
  .version + .version { border-top: 1px solid rgba(255,255,255,.08); }
  .name { color: rgba(255,255,255,.62); }
  .value { font-variant-numeric: tabular-nums; }
  .links { display: flex; gap: 18px; margin-top: 22px; }
  a { color: #b8d8ff; text-decoration: none; }
  a:hover { text-decoration: underline; }
  .footer { margin-top: 24px; color: rgba(255,255,255,.38); font-size: 11px; }
</style>
</head>
<body>
<main>
  <h1>Lampa Windows</h1>
  <p class="subtitle">Настольное приложение для Windows</p>
  <section class="versions">
    <div class="version"><span class="name">Версия приложения</span><span class="value">${appVersion}</span></div>
    <div class="version"><span class="name">Версия Lampa</span><span class="value">${lampaVersion}</span></div>
    <div class="version"><span class="name">Версия Electron</span><span class="value">${electronVersion}</span></div>
  </section>
  <nav class="links">
    <a href="https://github.com/TaronJar/lampa-windows" target="_blank" rel="noreferrer">GitHub</a>
    <a href="https://github.com/TaronJar/lampa-windows/blob/main/CHANGELOG.md" target="_blank" rel="noreferrer">История изменений</a>
  </nav>
  <div class="footer">Lampa Windows · Windows x64</div>
</main>
</body>
</html>`;

  aboutWindow.loadURL('data:text/html;charset=UTF-8,' + encodeURIComponent(html)).catch((error) => {
    console.error('Unable to load about window:', error);
  });

  return aboutWindow;
}

function configureApplicationMenu() {
  const menu = Menu.buildFromTemplate([
    {
      label: 'Справка',
      submenu: [
        {
          label: 'О Lampa Windows',
          click: () => {
            const parent = BrowserWindow.getAllWindows().find((window) =>
              !window.isDestroyed() && window !== aboutWindow
            );
            createAboutWindow(parent);
          }
        }
      ]
    }
  ]);

  Menu.setApplicationMenu(menu);
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    show: true,
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#00000000',
      symbolColor: '#ffffff',
      height: 36
    },
    backgroundColor: '#1d1f20',
    title: 'Lampa',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true
    }
  });

  let isClosing = false;

  win.webContents.on('before-input-event', (event, input) => {
    if (
      input.type === 'keyDown' &&
      input.control &&
      input.shift &&
      !input.alt &&
      !input.meta &&
      input.key.toLowerCase() === 'y'
    ) {
      event.preventDefault();
      createYouTubeAuthWindow(win);
    }
  });

  win.once('ready-to-show', () => {
    if (!isClosing && !win.isDestroyed()) win.show();
  });

  win.on('close', () => {
    isClosing = true;
  });

  win.webContents.on('dom-ready', () => {
    win.webContents.send('torrserver-status', currentTorrServerStatus);

    if (updateProgressState) {
      const state = updateProgressState;
      setUpdateProgress(state.status, state.percent, state.detail);
    }
    win.webContents.insertCSS(`
      .head { top: 36px !important; }

      body::before {
        content: '';
        position: fixed;
        top: 0;
        left: 0;
        right: 150px;
        height: 36px;
        z-index: 999999;
        -webkit-app-region: drag;
      }
    `);
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    const allowed = isDev
      ? url.startsWith(DEV_URL)
      : url.startsWith('file://');

    if (!allowed) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    }
  });

  const entry = isDev
    ? win.loadURL(DEV_URL)
    : win.loadFile(path.join(__dirname, '..', 'build', 'github', 'lampa', 'index.html'));

  entry.catch((error) => {
    if (isClosing || win.isDestroyed() || app.isQuitting) return;

    dialog.showErrorBox(
      'Lampa не удалось запустить',
      isDev
        ? 'Не найден локальный сервер разработки. Запустите npm run dev:desktop.\n\n' + error.message
        : 'Не найдена локальная сборка Lampa. Пересоберите приложение командой npm run build:desktop.\n\n' + error.message
    );
  });

  if (isDev) win.webContents.openDevTools({ mode: 'detach' });

  return win;
}

app.whenReady().then(async () => {
  app.setAppUserModelId('com.taron.lampa');
  configureApplicationMenu();
  await configureFastProxy();
  const win = createWindow();
  showWhatsNewIfUpdated(win);
  void startTorrServer(win);
  configureAutoUpdates();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => {
  if (fastProxyPacServer) fastProxyPacServer.close();
  if (updateCheckTimer) clearInterval(updateCheckTimer);
  stopTorrServer();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
