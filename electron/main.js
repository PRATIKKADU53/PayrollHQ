const { app, BrowserWindow, Tray, Menu, nativeImage, dialog, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const https = require('https');

function diag(msg) {
  try {
    const p = app.isPackaged ? app.getPath('userData') : path.join(__dirname, '..');
    fs.appendFileSync(path.join(p, 'startup.log'), `${new Date().toISOString()} ${msg}\n`);
  } catch {}
}

app.setAppUserModelId('com.payrollhq.app');
app.commandLine.appendSwitch('no-sandbox');

diag('App starting');

const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) { diag('Another instance running, quitting'); app.quit(); return; }
diag('Got singleton lock');

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

process.on('uncaughtException', (err) => {
  diag(`UNCAUGHT: ${err.stack || err.message}`);
});
process.on('unhandledRejection', (reason) => {
  diag(`UNHANDLED: ${reason}`);
});

let mainWindow = null;
let tray = null;
let serverInstance = null;

function loadIcon() {
  try {
    // logo/**/* is asarUnpack'ed, so the files live in app.asar.unpacked/logo,
    // NOT inside app.asar/logo (that virtual path resolves to nothing).
    const dirs = app.isPackaged
      ? [
          path.join(process.resourcesPath, 'app.asar.unpacked', 'logo'),
          path.join(process.resourcesPath, 'app', 'logo'),
        ]
      : [path.join(__dirname, '..', 'logo')];
    for (const dir of dirs) {
      const icoPath = path.join(dir, 'icon.ico');
      if (fs.existsSync(icoPath)) {
        const img = nativeImage.createFromPath(icoPath);
        if (!img.isEmpty()) { diag(`Icon loaded from ICO: ${icoPath}`); return img; }
      }
      const pngPath = path.join(dir, 'icon.png');
      if (fs.existsSync(pngPath)) {
        const img = nativeImage.createFromBuffer(fs.readFileSync(pngPath));
        if (!img.isEmpty()) { diag(`Icon loaded from PNG: ${pngPath}`); return img; }
      }
    }
    diag(`No icon found in: ${dirs.join(', ')}`);
  } catch (e) {
    diag(`Icon load error: ${e.message}`);
  }
  return nativeImage.createEmpty();
}

function createWindow(serverPort, isHttps, token) {
  diag('Creating window...');
  try {
    const display = screen.getPrimaryDisplay();
    diag(`Display: ${display.workAreaSize.width}x${display.workAreaSize.height}`);
    const protocol = isHttps ? 'https' : 'http';
    const url = `${protocol}://localhost:${serverPort}/?t=${token}`;
    diag(`Loading URL: ${url}`);

    const appIcon = loadIcon();
    const win = new BrowserWindow({
      width: Math.min(1400, display.workAreaSize.width),
      height: Math.min(900, display.workAreaSize.height),
      minWidth: 800,
      minHeight: 600,
      title: 'PayrollHQ',
      autoHideMenuBar: true,
      ...(appIcon.isEmpty() ? {} : { icon: appIcon }),
      webPreferences: { nodeIntegration: false, contextIsolation: true },
      show: true,
      backgroundColor: '#0b1120'
    });

    win.loadURL(url).then(() => {
      diag('Window URL loaded successfully');
    }).catch((err) => {
      diag(`Window URL load error: ${err.message}`);
    });

    win.webContents.on('console-message', (e, level, msg) => {
      try { fs.appendFileSync(path.join(app.getPath('userData'), 'renderer.log'), `[${level}] ${msg}\n`); } catch {}
    });

    win.on('close', (event) => {
      if (!app.isQuitting) {
        event.preventDefault();
        win.hide();
        diag('Window hidden to tray');
      }
    });

    win.on('show', () => diag('Window shown'));
    win.on('hide', () => diag('Window hidden'));

    mainWindow = win;
    diag('Window setup complete');
  } catch (e) {
    diag(`Window creation ERROR: ${e.stack || e.message}`);
  }
}

function createTray() {
  diag('Creating tray...');
  try {
    const trayIcon = loadIcon();
    if (trayIcon.isEmpty()) { diag('Tray icon empty'); }

    tray = new Tray(trayIcon);
    tray.setToolTip('PayrollHQ');

    const contextMenu = Menu.buildFromTemplate([
      { label: 'Show PayrollHQ', click: () => {
        if (mainWindow) { mainWindow.show(); mainWindow.focus(); }
      }},
      { type: 'separator' },
      { label: 'Quit', click: () => { app.isQuitting = true; app.quit(); } }
    ]);

    tray.setContextMenu(contextMenu);
    tray.on('click', () => {
      if (mainWindow) {
        if (mainWindow.isVisible()) { mainWindow.focus(); }
        else { mainWindow.show(); mainWindow.focus(); }
      }
    });
    diag('Tray created');
  } catch (e) {
    diag(`Tray creation ERROR: ${e.message}`);
  }
}

function startServer() {
  return new Promise((resolve, reject) => {
    try {
      diag('Starting server...');
      process.env.ELECTRON_RUN = '1';
      const serverPath = path.join(__dirname, '..', 'dist', 'index.js');
      diag(`Server module path: ${serverPath}, exists: ${fs.existsSync(serverPath)}`);
      const serverModule = require(serverPath);

      let resolved = false;

      serverInstance = serverModule.startServer(3000, (err, actualPort, isHttps) => {
        if (resolved) return;
        if (err) {
          diag(`Server error callback: ${err.message}`);
          reject(err);
          return;
        }
        resolved = true;
        diag(`Server ready on port ${actualPort}, https: ${isHttps}`);
        resolve({ port: actualPort, https: isHttps });
      });
    } catch (e) {
      diag(`Server start ERROR: ${e.stack || e.message}`);
      reject(e);
    }
  });
}

app.whenReady().then(async () => {
  diag('App ready');
  let serverPort, isHttps;
  try {
    const result = await startServer();
    serverPort = result.port;
    isHttps = result.https;
  } catch (e) {
    diag(`FATAL: Server failed to start, showing error dialog`);
    dialog.showErrorBox('Server Error', `Failed to start server: ${e.message}`);
    app.quit();
    return;
  }

  app.setLoginItemSettings({
    openAtLogin: true,
    path: app.getPath('exe')
  });

  // Remove the default File/Edit/View menu bar — the app is a standalone
  // desktop product, not a browser window.
  Menu.setApplicationMenu(null);

  // Local access token: only the app window may talk to the local server.
  // A browser hitting http://localhost:3000 gets 403 (no token).
  const localToken = require('../dist/localToken.js').getLocalToken();

  createWindow(serverPort, isHttps, localToken);
  createTray();
  diag('App fully started');
});

app.on('before-quit', () => {
  app.isQuitting = true;
});
