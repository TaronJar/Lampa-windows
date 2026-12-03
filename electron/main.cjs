const { app, BrowserWindow, shell, dialog } = require('electron');
const { autoUpdater } = require('electron-updater');
const path = require('node:path');

// Keep the Windows edition's profile separate from the original Lampa installation.
// Set this before app readiness so Chromium storage and all app data use the new folder.
const isPortableBuild = Boolean(process.env.PORTABLE_EXECUTABLE_DIR);
const userDataDirectory = isPortableBuild
  ? path.join(process.env.PORTABLE_EXECUTABLE_DIR, 'Lampa-Portable-Data')
  : path.join(app.getPath('appData'), 'Lampa-Windows');
app.setPath('userData', userDataDirectory);
const fs = require('node:fs');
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

let torrServerProcess = null;
let updateCheckTimer = null;
let updateCheckRunning = false;
let updateWindow = null;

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
        panel.innerHTML = '<div class="lup-head"><span class="lup-mark">L</span><div class="lup-titles"><div class="lup-title">Обновление Lampa</div><div class="lup-status"></div></div><div class="lup-percent">0%</div></div><div class="lup-track"><div class="lup-fill"></div></div><div class="lup-detail"></div>';
        const style = document.createElement('style');
        style.id = 'lampa-update-progress-style';
        style.textContent = \`
          #lampa-update-progress {
            position: fixed; z-index: 2147483646; top: 48px; right: 20px;
            width: 310px; padding: 14px 15px 12px; border: 1px solid #34434b;
            border-radius: 12px; color: #f2f6f8; background: rgba(17, 23, 30, .97);
            box-shadow: 0 12px 34px rgba(0,0,0,.38); font: 12px/1.4 "Segoe UI", Arial, sans-serif;
            pointer-events: none; backdrop-filter: blur(12px);
          }
          #lampa-update-progress .lup-head { display:flex; align-items:center; gap:10px; }
          #lampa-update-progress .lup-mark {
            width:30px; height:30px; flex:0 0 30px; display:grid; place-items:center;
            border-radius:9px; color:#10201e; font-size:17px; font-weight:800;
            background:linear-gradient(135deg,#8ce7d4,#58c7c4);
          }
          #lampa-update-progress .lup-titles { min-width:0; flex:1; }
          #lampa-update-progress .lup-title { font-size:12px; font-weight:650; }
          #lampa-update-progress .lup-status { margin-top:2px; color:#a7b4c0; font-size:11px; }
          #lampa-update-progress .lup-percent { color:#83dfd0; font-size:14px; font-weight:700; font-variant-numeric:tabular-nums; }
          #lampa-update-progress .lup-track { height:5px; margin-top:12px; overflow:hidden; border-radius:8px; background:#29343d; }
          #lampa-update-progress .lup-fill { width:0; height:100%; border-radius:8px; background:linear-gradient(90deg,#56bdb7,#91ead5); transition:width .2s ease; }
          #lampa-update-progress .lup-detail { margin-top:7px; color:#8493a2; font-size:10px; }\`;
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
    color: #f4f6fb; background: #11151d;
    font-family: "Segoe UI", Arial, sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  .window { width: 100%; height: 100%; padding: 28px 30px 25px; position: relative; }
  .top { display: flex; align-items: center; gap: 13px; margin-bottom: 22px; }
  .logo {
    width: 42px; height: 42px; border-radius: 13px;
    display: grid; place-items: center; font-size: 23px; font-weight: 700;
    color: #101820; background: linear-gradient(135deg, #8ce7d4, #4cb9c8);
    box-shadow: 0 5px 22px #49c8bb30;
  }
  .brand { font-size: 17px; font-weight: 650; letter-spacing: .1px; }
  .eyebrow { margin-top: 3px; color: #8994a7; font-size: 11px; letter-spacing: 1.2px; text-transform: uppercase; }
  h1 { margin: 0 0 9px; font-size: 21px; font-weight: 650; letter-spacing: -.35px; }
  .description { margin: 0; color: #aab3c2; font-size: 13px; line-height: 1.55; }
  .version {
    display: inline-flex; align-items: center; gap: 8px; margin-top: 18px;
    padding: 8px 11px; border: 1px solid #293746; border-radius: 8px;
    color: #dce6ed; background: #18232c; font-size: 12px;
  }
  .dot { width: 7px; height: 7px; border-radius: 50%; background: #65d6b5; box-shadow: 0 0 10px #65d6b580; }
  .actions { position: absolute; left: 30px; right: 30px; bottom: 25px; display: flex; justify-content: flex-end; gap: 10px; }
  a {
    height: 38px; display: inline-flex; align-items: center; justify-content: center;
    padding: 0 15px; border-radius: 8px; text-decoration: none;
    font-size: 12px; font-weight: 600; transition: filter .15s, background .15s;
  }
  a:hover { filter: brightness(1.12); }
  .later { color: #c5ccda; border: 1px solid #343d4b; background: #1b222d; }
  .install { color: #10201e; background: linear-gradient(135deg, #8ce7d4, #58c7c4); box-shadow: 0 4px 16px #52c8b52b; }
</style>
</head>
<body>
  <main class="window">
    <div class="top">
      <div class="logo">L</div>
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

function updateTorrServerStatus(win, text, pending = false) {
  if (win && !win.isDestroyed()) {
    win.webContents.send('torrserver-status', { text, pending });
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

  win.once('ready-to-show', () => {
    if (!isClosing && !win.isDestroyed()) win.show();
  });

  win.on('close', () => {
    isClosing = true;
  });

  win.webContents.on('dom-ready', () => {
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
  const win = createWindow();
  void startTorrServer(win);
  configureAutoUpdates();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => {
  if (updateCheckTimer) clearInterval(updateCheckTimer);
  stopTorrServer();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
