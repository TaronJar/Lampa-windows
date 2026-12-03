const { app, BrowserWindow, shell, dialog } = require('electron');
const { autoUpdater } = require('electron-updater');
const path = require('node:path');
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

function configureAutoUpdates() {
  // Development builds and non-Windows platforms must never query production releases.
  if (!app.isPackaged || process.platform !== 'win32') return;

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowDowngrade = false;
  autoUpdater.logger = console;

  autoUpdater.on('checking-for-update', () => {
    console.log('Lampa: checking for updates...');
  });

  autoUpdater.on('update-available', (info) => {
    console.log('Lampa update available:', info.version);
  });

  autoUpdater.on('update-not-available', (info) => {
    console.log('Lampa is up to date:', info.version);
  });

  autoUpdater.on('download-progress', (progress) => {
    console.log(`Lampa update download: ${Math.round(progress.percent)}%`);
  });

  autoUpdater.on('update-downloaded', async (info) => {
    console.log('Lampa update downloaded:', info.version);

    const parent = BrowserWindow.getAllWindows()[0];
    const options = {
      type: 'info',
      title: 'Обновление Lampa готово',
      message: `Версия ${info.version} загружена.`,
      detail: 'Перезапустите Lampa, чтобы установить обновление. Можно сделать это сейчас или позже: при следующем закрытии приложения обновление установится автоматически.',
      buttons: ['Перезапустить сейчас', 'Позже'],
      defaultId: 0,
      cancelId: 1,
      noLink: true
    };

    try {
      const result = parent && !parent.isDestroyed()
        ? await dialog.showMessageBox(parent, options)
        : await dialog.showMessageBox(options);

      if (result.response === 0) {
        app.isQuitting = true;
        autoUpdater.quitAndInstall(false, true);
      }
    } catch (error) {
      console.error('Unable to show update-ready dialog:', error);
    }
  });

  autoUpdater.on('error', (error) => {
    // Update checks are best-effort: an offline launch must not interrupt Lampa.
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
