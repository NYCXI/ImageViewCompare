import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type {
  ElectronAPI,
  RawGlobalScanProgress,
  RawParseConfig,
  SmokeReport,
  ThemeMode,
  WindowControlAction,
  WindowStateInfo
} from '../shared/types';

const electronAPI: ElectronAPI = {
  getPathForFile: (file: File): string => {
    return webUtils.getPathForFile(file);
  },
  inspectPaths: (paths: string[]) => {
    return ipcRenderer.invoke('fs:inspectPaths', paths);
  },
  readDirectory: (dirPath: string) => {
    return ipcRenderer.invoke('fs:readDirectory', dirPath);
  },
  findFirstImageInDirectory: (dirPath: string) => {
    return ipcRenderer.invoke('fs:findFirstImage', dirPath);
  },
  readFileBytes: (filePath: string) => {
    return ipcRenderer.invoke('fs:readFileBytes', filePath);
  },
  readRawFrame: (filePath: string, config: RawParseConfig, frameIndex: number) => {
    return ipcRenderer.invoke('raw:readFrame', filePath, config, frameIndex);
  },
  readVideoFrame: (filePath: string, frameIndex: number) => {
    return ipcRenderer.invoke('video:readFrame', filePath, frameIndex);
  },
  scanRawGlobalMinMax: (scanId: string, filePath: string, config: RawParseConfig) => {
    return ipcRenderer.invoke('raw:scanGlobalMinMax', scanId, filePath, config);
  },
  cancelRawGlobalMinMax: (scanId: string) => {
    return ipcRenderer.invoke('raw:cancelGlobalMinMax', scanId);
  },
  onRawGlobalScanProgress: (listener: (progress: RawGlobalScanProgress) => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      progress: RawGlobalScanProgress
    ) => {
      listener(progress);
    };
    ipcRenderer.on('raw:globalScanProgress', handler);
    return () => {
      ipcRenderer.removeListener('raw:globalScanProgress', handler);
    };
  },
  openFileDialog: (options: { directory?: boolean; multiple?: boolean }) => {
    return ipcRenderer.invoke('dialog:open', options);
  },
  reportSmokeResult: (report: SmokeReport) => {
    return ipcRenderer.invoke('app:smokeReport', report);
  },
  isSmokeMode: () => {
    return ipcRenderer.invoke('app:isSmokeMode');
  },
  getWindowState: () => {
    return ipcRenderer.invoke('win:getState');
  },
  windowControl: (action: WindowControlAction) => {
    return ipcRenderer.invoke('win:control', action);
  },
  onWindowStateChange: (listener: (state: WindowStateInfo) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, state: WindowStateInfo) => {
      listener(state);
    };
    ipcRenderer.on('win:state-changed', handler);
    return () => {
      ipcRenderer.removeListener('win:state-changed', handler);
    };
  },
  setThemeMode: (mode: ThemeMode) => {
    return ipcRenderer.invoke('win:setTheme', mode);
  }
};

contextBridge.exposeInMainWorld('electronAPI', electronAPI);
