const { app, BrowserWindow, shell, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const net = require('node:net');
const { spawn } = require('node:child_process');

const isDev = !app.isPackaged;
const DEV_URL = 'http://localhost:3000';
const TORRSERVER_PORT = 8090;
const TORRSERVER_EXE = 'TorrServer-gst-windows-amd64.exe';

let torrServerProcess = null;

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

  if (!executable && !app.isPackaged) {
    // In development the GST binary is downloaded in parallel with the Lampa build.
    // Keep waiting in the background without delaying the Electron window.
    updateTorrServerStatus(win, 'Загрузка TorrServer GST...', true);
    for (let attempt = 0; attempt < 600 && !executable; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      executable = [manualExecutable, bundledExecutable]
        .find((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
    }
  }

  if (!executable) {
    console.error('TorrServer executable not found. Manual install location:', manualExecutable);
    updateTorrServerStatus(
      win,
      'TorrServer не найден. Поместите ' + TORRSERVER_EXE + ' в папку: ' + dataDirectory,
      false
    );
    return;
  }

  // The binary is ready (or was already present), so the download step is skipped.
  updateTorrServerStatus(win, 'Запуск TorrServer...', true);

  // Do not start a second server or take ownership of a server started elsewhere.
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

    // Wait until the server actually accepts connections before marking it ready.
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

  // Only stop the process created by this Lampa instance.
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

  // Keep Lampa's fixed header below the native title bar and make the empty
  // title-bar area draggable without covering the native window controls.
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
    // Closing the window can abort loadURL/loadFile. Do not show an error dialog
    // for that expected shutdown path.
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

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', stopTorrServer);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
