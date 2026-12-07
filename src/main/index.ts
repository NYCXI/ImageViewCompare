import fs from 'node:fs';
import path from 'node:path';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  nativeTheme,
  systemPreferences
} from 'electron';
import {
  findFirstImageInDirectory,
  inspectPaths,
  readDirectory,
  readFileBytes
} from './fsService';
import { readRawFrameFromFile, scanRawGlobalMinMaxFromFile } from './rawReader';
import { readVideoFrameFromFile } from './videoReader';
import type {
  RawParseConfig,
  ResolvedTheme,
  SmokeReport,
  ThemeMode,
  WindowControlAction,
  WindowStateInfo
} from '../shared/types';

const isSmokeMode = process.argv.includes('--smoke-test');
const SMOKE_TIMEOUT_MS = 15_000;
const WIN_OVERLAY_HEIGHT = 36;

let mainWindow: BrowserWindow | null = null;
let smokeTimer: NodeJS.Timeout | null = null;
let smokeFinished = false;
const activeRawScans = new Map<string, { cancelled: boolean }>();

function resolvePreloadPath(): string {
  const jsPath = path.join(__dirname, '../preload/index.js');
  if (fs.existsSync(jsPath)) {
    return jsPath;
  }
  return path.join(__dirname, '../preload/index.mjs');
}

function finishSmokeTest(report: SmokeReport): void {
  if (!isSmokeMode || smokeFinished) {
    return;
  }
  smokeFinished = true;
  if (smokeTimer) {
    clearTimeout(smokeTimer);
    smokeTimer = null;
  }
  console.log(JSON.stringify(report));
  app.exit(report.ok ? 0 : 1);
}

function getWindowState(win: BrowserWindow | null): WindowStateInfo {
  return {
    platform: process.platform,
    isMaximized: Boolean(win && !win.isDestroyed() && win.isMaximized()),
    isFullScreen: Boolean(win && !win.isDestroyed() && win.isFullScreen()),
    shouldUseDarkColors: nativeTheme.shouldUseDarkColors
  };
}

function syncWindowsOverlayTheme(win: BrowserWindow | null): void {
  if (process.platform !== 'win32' || !win || win.isDestroyed()) {
    return;
  }
  const isDark = nativeTheme.shouldUseDarkColors;
  win.setTitleBarOverlay({
    color: '#00000000',
    symbolColor: isDark ? '#e4e4e7' : '#18181b',
    height: WIN_OVERLAY_HEIGHT
  });
}

function createWindow(): BrowserWindow {
  const isDark = nativeTheme.shouldUseDarkColors;
  const platformTitleBarOptions: Partial<Electron.BrowserWindowConstructorOptions> =
    process.platform === 'darwin'
      ? {
          titleBarStyle: 'hiddenInset',
          trafficLightPosition: { x: 16, y: 12 },
          ...(isSmokeMode
            ? { backgroundColor: isDark ? '#14161a' : '#f3f4f6' }
            : {
                vibrancy: 'under-window',
                visualEffectState: 'active',
                backgroundColor: '#00000000'
              })
        }
      : process.platform === 'win32'
        ? {
            titleBarStyle: 'hidden',
            backgroundColor: isDark ? '#0f1115' : '#eff1f4',
            titleBarOverlay: {
              color: '#00000000',
              symbolColor: isDark ? '#e4e4e7' : '#18181b',
              height: WIN_OVERLAY_HEIGHT
            }
          }
        : {
            frame: false,
            backgroundColor: isDark ? '#16181d' : '#f4f4f6'
          };

  const win = new BrowserWindow({
    width: isSmokeMode ? 800 : 1440,
    height: isSmokeMode ? 600 : 920,
    minWidth: isSmokeMode ? undefined : 960,
    minHeight: isSmokeMode ? undefined : 640,
    show: false,
    ...platformTitleBarOptions,
    webPreferences: {
      preload: resolvePreloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  const emitWindowState = () => {
    if (!win.isDestroyed()) {
      win.webContents.send('win:state-changed', getWindowState(win));
    }
  };
  win.on('maximize', () => {
    syncWindowsOverlayTheme(win);
    emitWindowState();
  });
  win.on('unmaximize', () => {
    syncWindowsOverlayTheme(win);
    emitWindowState();
  });
  win.on('enter-full-screen', emitWindowState);
  win.on('leave-full-screen', emitWindowState);

  if (!isSmokeMode) {
    win.once('ready-to-show', () => {
      win.show();
    });
  }

  // Prevent dropping files or external links from navigating the Electron window
  win.webContents.on('will-navigate', (event) => {
    event.preventDefault();
  });

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  if (isSmokeMode) {
    win.webContents.on(
      'did-fail-load',
      (_event, errorCode, errorDescription, validatedURL) => {
        finishSmokeTest({
          ok: false,
          webgl2: false,
          floatBufferExt: false,
          shadersCompiled: false,
          error: `Renderer failed to load (${errorCode}: ${errorDescription}) at ${validatedURL}`
        });
      }
    );

    win.webContents.on('render-process-gone', (_event, details) => {
      finishSmokeTest({
        ok: false,
        webgl2: false,
        floatBufferExt: false,
        shadersCompiled: false,
        error: `Renderer process gone: ${details.reason}`
      });
    });
  }

  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null;
    }
  });

  const rendererUrl = process.env['ELECTRON_RENDERER_URL'];
  if (rendererUrl) {
    void win.loadURL(rendererUrl);
  } else {
    void win.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  return win;
}

function registerIpcHandlers(): void {
  ipcMain.handle('fs:inspectPaths', async (_event, paths: string[]) => {
    return inspectPaths(Array.isArray(paths) ? paths : []);
  });

  ipcMain.handle('fs:readDirectory', async (_event, dirPath: string) => {
    return readDirectory(dirPath);
  });

  ipcMain.handle('fs:findFirstImage', async (_event, dirPath: string) => {
    return findFirstImageInDirectory(dirPath);
  });

  ipcMain.handle('fs:readFileBytes', async (_event, filePath: string) => {
    return readFileBytes(filePath);
  });

  ipcMain.handle(
    'raw:readFrame',
    async (
      _event,
      filePath: string,
      config: RawParseConfig,
      frameIndex: number
    ) => {
      return readRawFrameFromFile(filePath, config, frameIndex);
    }
  );

  ipcMain.handle(
    'raw:scanGlobalMinMax',
    async (event, scanId: string, filePath: string, config: RawParseConfig) => {
      const token = { cancelled: false };
      activeRawScans.set(scanId, token);
      try {
        return await scanRawGlobalMinMaxFromFile(filePath, config, {
          isCancelled: () => token.cancelled,
          onProgress: (info) => {
            if (!token.cancelled && !event.sender.isDestroyed()) {
              event.sender.send('raw:globalScanProgress', { scanId, ...info });
            }
          }
        });
      } finally {
        activeRawScans.delete(scanId);
      }
    }
  );

  ipcMain.handle('raw:cancelGlobalMinMax', (_event, scanId: string) => {
    const token = activeRawScans.get(scanId);
    if (token) {
      token.cancelled = true;
    }
  });

  ipcMain.handle(
    'video:readFrame',
    (_event, filePath: string, frameIndex: number) =>
      readVideoFrameFromFile(filePath, frameIndex)
  );

  ipcMain.handle(
    'dialog:open',
    async (
      _event,
      options?: { directory?: boolean; multiple?: boolean }
    ): Promise<string[]> => {
      const properties: Array<'openFile' | 'openDirectory' | 'multiSelections'> =
        options?.directory ? ['openDirectory'] : ['openFile'];

      if (options?.multiple) {
        properties.push('multiSelections');
      }

      const parent = BrowserWindow.getFocusedWindow() ?? mainWindow;
      const dialogOptions: Electron.OpenDialogOptions = {
        properties,
        ...(options?.directory
          ? {}
          : {
              filters: [
                {
                  name: 'Supported Images & Videos',
                  extensions: [
                    'png',
                    'jpg',
                    'jpeg',
                    'bmp',
                    'webp',
                    'bin',
                    'yuv',
                    'raw',
                    'mp4',
                    'mkv',
                    'mov',
                    'avi',
                    'webm',
                    'm4v',
                    'y4m'
                  ]
                },
                { name: 'All Files', extensions: ['*'] }
              ]
            })
      };

      const result = parent
        ? await dialog.showOpenDialog(parent, dialogOptions)
        : await dialog.showOpenDialog(dialogOptions);

      return result.canceled ? [] : result.filePaths;
    }
  );

  ipcMain.handle('app:isSmokeMode', () => {
    return isSmokeMode;
  });

  ipcMain.handle('app:smokeReport', (_event, report: SmokeReport) => {
    finishSmokeTest(report);
  });

  ipcMain.handle('win:getState', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender) ?? mainWindow;
    return getWindowState(win);
  });

  ipcMain.handle('win:control', (event, action: WindowControlAction) => {
    const win = BrowserWindow.fromWebContents(event.sender) ?? mainWindow;
    if (!win || win.isDestroyed()) {
      return getWindowState(null);
    }

    switch (action) {
      case 'minimize':
        win.minimize();
        break;
      case 'toggle-maximize':
        if (win.isMaximized()) {
          win.unmaximize();
        } else {
          win.maximize();
        }
        break;
      case 'close':
        win.close();
        break;
      case 'double-click-titlebar':
        if (process.platform === 'darwin') {
          const pref = systemPreferences.getUserDefault('AppleActionOnDoubleClick', 'string');
          if (pref === 'Minimize') {
            win.minimize();
          } else if (pref !== 'None') {
            if (win.isMaximized()) {
              win.unmaximize();
            } else {
              win.maximize();
            }
          }
        } else if (win.isMaximized()) {
          win.unmaximize();
        } else {
          win.maximize();
        }
        break;
    }

    return getWindowState(win);
  });

  ipcMain.handle('win:setTheme', (_event, mode: ThemeMode): ResolvedTheme => {
    nativeTheme.themeSource = mode;
    syncWindowsOverlayTheme(mainWindow);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('win:state-changed', getWindowState(mainWindow));
    }
    return nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
  });
}

app.whenReady().then(() => {
  nativeTheme.themeSource = 'system';
  registerIpcHandlers();
  mainWindow = createWindow();

  nativeTheme.on('updated', () => {
    syncWindowsOverlayTheme(mainWindow);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('win:state-changed', getWindowState(mainWindow));
    }
  });

  if (isSmokeMode) {
    smokeTimer = setTimeout(() => {
      finishSmokeTest({
        ok: false,
        webgl2: false,
        floatBufferExt: false,
        shadersCompiled: false,
        error: `Smoke test timed out after ${SMOKE_TIMEOUT_MS}ms`
      });
    }, SMOKE_TIMEOUT_MS);
  }

  app.on('activate', () => {
    if (!isSmokeMode && BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (isSmokeMode) {
    finishSmokeTest({
      ok: false,
      webgl2: false,
      floatBufferExt: false,
      shadersCompiled: false,
      error: 'Smoke window closed before reporting result'
    });
    return;
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
