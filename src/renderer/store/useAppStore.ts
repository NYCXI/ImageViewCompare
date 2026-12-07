import { create } from 'zustand';
import {
  CompareLayout,
  DecodedImageFrame,
  DirectoryEntryNode,
  DirectoryListing,
  DroppedPathInfo,
  ElectronAPI,
  InterpolationMethod,
  MinMaxScope,
  MinMaxWindow,
  PairingMode,
  RawGlobalMinMaxResult,
  RawGlobalScanProgress,
  RawParseConfig,
  RawReadError,
  ResolvedTheme,
  Side,
  SliderCeiling,
  ThemeMode,
  ViewMode
} from '@shared/types';
import { DEFAULT_RAW_CONFIG, isRawExtension } from '@shared/constants';
import { inferRawConfigFromFilename } from '@shared/rawInference';
import { computePairedStep } from '@shared/pairing';
import { decodeImageFile } from '@renderer/services/decoder';
import { computeTargetSize, PixelInspectionResult } from '@renderer/engine/pixelInspector';

export interface GlobalMinMaxState {
  status: 'idle' | 'scanning' | 'ready' | 'error';
  progress: number;
  min: number;
  max: number;
  scanKey: string | null;
}

export interface SideSlotState {
  frame: DecodedImageFrame | null;
  filePath: string | null;
  rawError: RawReadError | null;
  rawConfig: RawParseConfig;
  rawConfigEditedByUser: boolean;
  rootDirPath: string | null;
  dirFiles: DirectoryEntryNode[];
  currentFileIndex: number;
  minMax: MinMaxWindow;
  globalMinMax: GlobalMinMaxState;
  loading: boolean;
}

export interface ToastMessage {
  text: string;
  type: 'info' | 'warning' | 'error';
}

export interface ViewportState {
  zoom: number;
  panX: number;
  panY: number;
}

export interface AppState {
  viewMode: ViewMode;
  compareLayout: CompareLayout;
  curtainSplit: number;
  interpolation: InterpolationMethod;
  pairingMode: PairingMode;
  sidebarOpen: boolean;
  sidebarWidth: number;
  themeMode: ThemeMode;
  resolvedTheme: ResolvedTheme;
  showFloatingHud: boolean;
  linkMinMax: boolean;
  minMaxScope: MinMaxScope;
  viewport: ViewportState;
  stageSize: { width: number; height: number };
  hoverInspection: PixelInspectionResult | null;
  hoverClientPos: { x: number; y: number } | null;
  toastMessage: ToastMessage | null;
  left: SideSlotState;
  right: SideSlotState;
}

export interface AppActions {
  setViewMode: (mode: ViewMode) => void;
  setCompareLayout: (layout: CompareLayout) => void;
  setCurtainSplit: (split: number) => void;
  setInterpolation: (interpolation: InterpolationMethod) => void;
  setPairingMode: (mode: PairingMode) => void;
  toggleSidebar: () => void;
  setSidebarOpen: (open: boolean) => void;
  setSidebarWidth: (width: number) => void;
  setThemeMode: (mode: ThemeMode) => void;
  cycleThemeMode: () => void;
  setResolvedTheme: (resolved: ResolvedTheme) => void;
  toggleFloatingHud: () => void;
  toggleLinkMinMax: () => void;
  setMinMaxScope: (scope: MinMaxScope) => void;
  setStageSize: (width: number, height: number) => void;
  fitViewport: () => void;
  setZoomOneToOne: () => void;
  zoomAtPoint: (factor: number, clientOffsetX: number, clientOffsetY: number) => void;
  zoomAtCenter: (factor: number) => void;
  panBy: (deltaX: number, deltaY: number) => void;
  setHoverInspection: (
    inspection: PixelInspectionResult | null,
    clientPos: { x: number; y: number } | null
  ) => void;
  showToast: (text: string, type?: ToastMessage['type']) => void;
  clearToast: () => void;
  loadFileOnSide: (
    side: Side,
    filePath: string,
    options?: { preserveRootDir?: boolean; skipFit?: boolean }
  ) => Promise<void>;
  setFrameIndex: (side: Side, nextFrameIndex: number) => Promise<void>;
  applyRawConfig: (side: Side, config: RawParseConfig) => Promise<void>;
  setMinMax: (side: Side, min: number, max: number) => void;
  setSliderCeiling: (side: Side, ceiling: SliderCeiling) => void;
  resetAutoMinMax: (side?: Side) => void;
  stepFiles: (delta: -1 | 1) => Promise<void>;
  stepFramesOrFiles: (delta: -1 | 1) => Promise<void>;
  handleDroppedPaths: (paths: string[], targetSide?: Side) => Promise<void>;
  openFilesViaDialog: (side?: Side) => Promise<void>;
  openFolderViaDialog: (side: Side) => Promise<void>;
  readDirectoryListing: (dirPath: string) => Promise<DirectoryListing>;
  getPathForFile: (file: File) => string;
  resetStore: () => void;
}

export type AppStore = AppState & AppActions;

export interface AppServices {
  decodeImageFile: typeof decodeImageFile;
  scanRawGlobalMinMax: (
    scanId: string,
    filePath: string,
    config: RawParseConfig,
    onProgress?: (progress: RawGlobalScanProgress) => void
  ) => Promise<RawGlobalMinMaxResult>;
  cancelRawGlobalMinMax: (scanId: string) => Promise<void>;
  inspectPaths: (paths: string[]) => Promise<DroppedPathInfo[]>;
  readDirectory: (dirPath: string) => Promise<DirectoryListing>;
  findFirstImageInDirectory: (dirPath: string) => Promise<string | null>;
  openFileDialog: (options: { directory?: boolean; multiple?: boolean }) => Promise<string[]>;
  getPathForFile: (file: File) => string;
}

function getGlobalElectronAPI(): ElectronAPI | undefined {
  const g = globalThis as unknown as { window?: { electronAPI?: ElectronAPI } };
  return g.window?.electronAPI;
}

function createDefaultServices(): AppServices {
  return {
    decodeImageFile,
    scanRawGlobalMinMax: async (scanId, filePath, config, onProgress) => {
      const api = getGlobalElectronAPI();
      if (!api) return { ok: false, cancelled: true };
      const unsubscribe = api.onRawGlobalScanProgress((progress) => {
        if (progress.scanId === scanId) {
          onProgress?.(progress);
        }
      });
      try {
        return await api.scanRawGlobalMinMax(scanId, filePath, config);
      } finally {
        unsubscribe();
      }
    },
    cancelRawGlobalMinMax: async (scanId) => {
      const api = getGlobalElectronAPI();
      if (!api) return;
      await api.cancelRawGlobalMinMax(scanId);
    },
    inspectPaths: async (paths) => {
      const api = getGlobalElectronAPI();
      if (!api) return [];
      return api.inspectPaths(paths);
    },
    readDirectory: async (dirPath) => {
      const api = getGlobalElectronAPI();
      if (!api) return { dirPath, dirs: [], files: [] };
      return api.readDirectory(dirPath);
    },
    findFirstImageInDirectory: async (dirPath) => {
      const api = getGlobalElectronAPI();
      if (!api) return null;
      return api.findFirstImageInDirectory(dirPath);
    },
    openFileDialog: async (options) => {
      const api = getGlobalElectronAPI();
      if (!api) return [];
      return api.openFileDialog(options);
    },
    getPathForFile: (file) => {
      const api = getGlobalElectronAPI();
      if (api) return api.getPathForFile(file);
      return (file as File & { path?: string }).path ?? '';
    }
  };
}

let activeServices: AppServices = createDefaultServices();

export function setAppServices(overrides: Partial<AppServices>): void {
  activeServices = { ...activeServices, ...overrides };
}

export function resetAppServices(): void {
  activeServices = createDefaultServices();
}

// Pure path utilities safe for both renderer and Node tests
export function getBaseName(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/');
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

export function getParentDir(filePath: string): string {
  const sep = filePath.includes('\\') && !filePath.includes('/') ? '\\' : '/';
  const normalized = filePath.replace(/\\/g, '/');
  const trimmed = normalized.length > 1 ? normalized.replace(/\/+$/, '') : normalized;
  const idx = trimmed.lastIndexOf('/');
  if (idx < 0) return '.';
  if (idx === 0) return '/';
  const parent = trimmed.slice(0, idx);
  if (/^[A-Za-z]:$/.test(parent)) {
    return `${parent}${sep}`;
  }
  return sep === '\\' ? parent.replace(/\//g, '\\') : parent;
}

export function getFileExtension(filePath: string): string {
  const base = getBaseName(filePath);
  const dotIdx = base.lastIndexOf('.');
  if (dotIdx <= 0) return '';
  return base.slice(dotIdx).toLowerCase();
}

export function chooseCeiling(maxVal: number): SliderCeiling {
  if (maxVal <= 1023) return 1023;
  if (maxVal <= 4095) return 4095;
  if (maxVal <= 16383) return 16383;
  return 65535;
}

export function normalizeAutoRange(min: number, max: number): { min: number; max: number } {
  if (min === max) {
    return max > 0 ? { min: 0, max } : { min: 0, max: 65535 };
  }
  return { min, max };
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function createInitialMinMax(): MinMaxWindow {
  return {
    min: 0,
    max: 65535,
    sliderCeiling: 65535,
    isManualLocked: false
  };
}

function createInitialGlobalMinMax(): GlobalMinMaxState {
  return {
    status: 'idle',
    progress: 0,
    min: 0,
    max: 65535,
    scanKey: null
  };
}

function createInitialSideSlot(): SideSlotState {
  return {
    frame: null,
    filePath: null,
    rawError: null,
    rawConfig: { ...DEFAULT_RAW_CONFIG },
    rawConfigEditedByUser: false,
    rootDirPath: null,
    dirFiles: [],
    currentFileIndex: -1,
    minMax: createInitialMinMax(),
    globalMinMax: createInitialGlobalMinMax(),
    loading: false
  };
}

function loadSavedThemeMode(): ThemeMode {
  try {
    if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
      const saved = window.localStorage.getItem('ivc.theme');
      if (saved === 'light' || saved === 'dark' || saved === 'system') {
        return saved;
      }
    }
  } catch {
    // Ignore storage unavailability
  }
  return 'system';
}

function saveThemeMode(mode: ThemeMode): void {
  try {
    if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
      window.localStorage.setItem('ivc.theme', mode);
    }
  } catch {
    // Ignore storage unavailability
  }
}

function detectInitialResolvedTheme(mode: ThemeMode): ResolvedTheme {
  if (mode === 'light' || mode === 'dark') return mode;
  try {
    const g = globalThis as unknown as {
      window?: { matchMedia?: (q: string) => { matches: boolean } };
    };
    if (g.window?.matchMedia?.('(prefers-color-scheme: dark)')?.matches) {
      return 'dark';
    }
  } catch {
    // Ignore in Node
  }
  return 'dark';
}

function createInitialState(): AppState {
  const initialThemeMode = loadSavedThemeMode();
  return {
    viewMode: 'single',
    compareLayout: 'side-by-side',
    curtainSplit: 0.5,
    interpolation: 'bilinear',
    pairingMode: 'sequence',
    sidebarOpen: true,
    sidebarWidth: 236,
    themeMode: initialThemeMode,
    resolvedTheme: detectInitialResolvedTheme(initialThemeMode),
    showFloatingHud: true,
    linkMinMax: true,
    minMaxScope: 'frame',
    viewport: { zoom: 1, panX: 0, panY: 0 },
    stageSize: { width: 1200, height: 800 },
    hoverInspection: null,
    hoverClientPos: null,
    toastMessage: null,
    left: createInitialSideSlot(),
    right: createInitialSideSlot()
  };
}

export function buildRawScanKey(filePath: string, config: RawParseConfig): string {
  return `${filePath}|${config.width}x${config.height}|${config.bitDepth}|${config.endian}`;
}

export function getEffectiveAutoBounds(
  slot: SideSlotState,
  scope: MinMaxScope
): { min: number; max: number } | null {
  if (!slot.frame) return null;
  if (slot.frame.bitDepth === 8) {
    return { min: 0, max: 255 };
  }
  if (
    scope === 'sequence' &&
    slot.frame.totalFrames > 1 &&
    slot.filePath &&
    slot.globalMinMax.status === 'ready' &&
    slot.globalMinMax.scanKey === buildRawScanKey(slot.filePath, slot.rawConfig)
  ) {
    return { min: slot.globalMinMax.min, max: slot.globalMinMax.max };
  }
  return { min: slot.frame.actualMin, max: slot.frame.actualMax };
}

function computeAutoMinMaxFromBounds(
  bitDepth: 8 | 16,
  rawMin: number,
  rawMax: number
): MinMaxWindow {
  if (bitDepth === 8) {
    return {
      min: 0,
      max: 255,
      sliderCeiling: 1023,
      isManualLocked: false
    };
  }
  const { min, max } = normalizeAutoRange(rawMin, rawMax);
  return {
    min,
    max,
    sliderCeiling: chooseCeiling(max),
    isManualLocked: false
  };
}

function computeAutoMinMaxForSlot(slot: SideSlotState, scope: MinMaxScope): MinMaxWindow {
  const frame = slot.frame;
  if (!frame) return createInitialMinMax();
  const bounds = getEffectiveAutoBounds(slot, scope);
  if (!bounds) return createInitialMinMax();
  return computeAutoMinMaxFromBounds(frame.bitDepth, bounds.min, bounds.max);
}

function computeUnionAutoMinMaxForSlots(
  leftSlot: SideSlotState,
  rightSlot: SideSlotState,
  scope: MinMaxScope
): MinMaxWindow {
  const leftBounds = getEffectiveAutoBounds(leftSlot, scope);
  const rightBounds = getEffectiveAutoBounds(rightSlot, scope);
  if (!leftBounds || !rightBounds) {
    return createInitialMinMax();
  }
  const rawMin = Math.min(leftBounds.min, rightBounds.min);
  const rawMax = Math.max(leftBounds.max, rightBounds.max);
  return computeAutoMinMaxFromBounds(16, rawMin, rawMax);
}

function isLinked16BitPair(state: AppState): boolean {
  return (
    state.viewMode === 'compare' &&
    state.linkMinMax &&
    state.left.frame?.bitDepth === 16 &&
    state.right.frame?.bitDepth === 16
  );
}

function computeFitViewport(state: AppState): ViewportState {
  const targetSize = computeTargetSize(state.viewMode, state.left.frame, state.right.frame);
  if (!targetSize || targetSize.width <= 0 || targetSize.height <= 0) {
    return { zoom: 1, panX: 0, panY: 0 };
  }

  const isSideBySide = state.viewMode === 'compare' && state.compareLayout === 'side-by-side';
  const availW = Math.max(
    32,
    isSideBySide ? Math.floor(state.stageSize.width / 2) - 24 : state.stageSize.width - 32
  );
  const availH = Math.max(32, state.stageSize.height - 32);

  const rawZoom = Math.min(availW / targetSize.width, availH / targetSize.height, 16);
  const zoom = clamp(rawZoom, 0.02, 64);

  return { zoom, panX: 0, panY: 0 };
}

function otherSideOf(side: Side): Side {
  return side === 'left' ? 'right' : 'left';
}

function applyAutoMinMaxAcrossState(s: AppState): AppState {
  const nextState: AppState = { ...s };
  if (isLinked16BitPair(nextState) && nextState.left.frame && nextState.right.frame) {
    if (!nextState.left.minMax.isManualLocked && !nextState.right.minMax.isManualLocked) {
      const union = computeUnionAutoMinMaxForSlots(
        nextState.left,
        nextState.right,
        nextState.minMaxScope
      );
      nextState.left = { ...nextState.left, minMax: union };
      nextState.right = { ...nextState.right, minMax: union };
    }
    return nextState;
  }

  for (const target of ['left', 'right'] as const) {
    const slot = nextState[target];
    if (slot.frame && !slot.minMax.isManualLocked) {
      nextState[target] = {
        ...slot,
        minMax: computeAutoMinMaxForSlot(slot, nextState.minMaxScope)
      };
    }
  }
  return nextState;
}

export const useAppStore = create<AppStore>((set, get) => {
  const fileLoadSeq: Record<Side, number> = { left: 0, right: 0 };
  const frameLoadSeq: Record<Side, number> = { left: 0, right: 0 };
  const globalScanSeq: Record<Side, number> = { left: 0, right: 0 };
  const activeScanIds: Record<Side, string | null> = { left: null, right: null };

  const cancelScanForSide = (side: Side): void => {
    globalScanSeq[side]++;
    const activeId = activeScanIds[side];
    if (activeId) {
      activeScanIds[side] = null;
      void activeServices.cancelRawGlobalMinMax(activeId);
    }
  };

  const ensureGlobalScanForSide = async (side: Side): Promise<void> => {
    const slot = get()[side];
    if (!slot.filePath || !slot.frame || slot.frame.bitDepth !== 16 || slot.frame.totalFrames <= 1) {
      return;
    }

    const scanKey = buildRawScanKey(slot.filePath, slot.rawConfig);
    if (slot.globalMinMax.status === 'ready' && slot.globalMinMax.scanKey === scanKey) {
      return;
    }
    if (slot.globalMinMax.status === 'scanning' && slot.globalMinMax.scanKey === scanKey) {
      return;
    }

    cancelScanForSide(side);
    const seq = ++globalScanSeq[side];
    const scanId = `${side}-${seq}-${Date.now()}`;
    activeScanIds[side] = scanId;

    const fallbackMin = slot.frame.actualMin;
    const fallbackMax = slot.frame.actualMax;

    set((s) => ({
      [side]: {
        ...s[side],
        globalMinMax: {
          status: 'scanning',
          progress: 0,
          min: fallbackMin,
          max: fallbackMax,
          scanKey
        }
      }
    }));

    const res = await activeServices.scanRawGlobalMinMax(
      scanId,
      slot.filePath,
      slot.rawConfig,
      (progress) => {
        if (activeScanIds[side] !== scanId) return;
        set((s) => {
          const current = s[side];
          if (current.globalMinMax.scanKey !== scanKey || current.globalMinMax.status !== 'scanning') {
            return s;
          }
          return {
            [side]: {
              ...current,
              globalMinMax: {
                ...current.globalMinMax,
                progress: clamp(progress.progress, 0, 1)
              }
            }
          };
        });
      }
    );

    if (activeScanIds[side] !== scanId) {
      return;
    }
    activeScanIds[side] = null;

    if (!res.ok) {
      if (res.cancelled) return;
      set((s) => ({
        [side]: {
          ...s[side],
          globalMinMax: {
            ...s[side].globalMinMax,
            status: 'error',
            progress: 0
          }
        },
        ...(res.error ? { toastMessage: { text: res.error.message, type: 'error' as const } } : {})
      }));
      return;
    }

    set((s) => {
      const current = s[side];
      if (!current.filePath || buildRawScanKey(current.filePath, current.rawConfig) !== scanKey) {
        return s;
      }
      const updatedState: AppState = {
        ...s,
        [side]: {
          ...current,
          globalMinMax: {
            status: 'ready',
            progress: 1,
            min: res.min,
            max: res.max,
            scanKey
          }
        }
      };
      if (updatedState.minMaxScope === 'sequence') {
        return applyAutoMinMaxAcrossState(updatedState);
      }
      return updatedState;
    });
  };

  const loadSingleFrameOnSide = async (
    side: Side,
    nextFrameIndex: number,
    options?: { resetMinMaxIfUnlocked?: boolean; fitIfChanged?: boolean }
  ): Promise<void> => {
    const state = get();
    const slot = state[side];
    if (!slot.filePath) return;

    const total = slot.frame?.totalFrames ?? 1;
    const clampedIndex = clamp(Math.round(nextFrameIndex), 0, Math.max(0, total - 1));
    const seq = ++frameLoadSeq[side];

    set((s) => ({
      [side]: { ...s[side], loading: true }
    }));

    const res = await activeServices.decodeImageFile(slot.filePath, slot.rawConfig, clampedIndex);
    if (frameLoadSeq[side] !== seq) return;

    if (!res.ok) {
      if ('rawError' in res) {
        set((s) => ({
          [side]: { ...s[side], frame: null, rawError: res.rawError, loading: false }
        }));
      } else {
        set((s) => ({
          [side]: { ...s[side], loading: false },
          toastMessage: { text: res.error, type: 'error' }
        }));
      }
      return;
    }

    const prevFrame = get()[side].frame;
    const dimsChanged =
      !prevFrame ||
      prevFrame.width !== res.frame.width ||
      prevFrame.height !== res.frame.height;

    set((s) => {
      const currentSlot = s[side];
      const nextSlot: SideSlotState = {
        ...currentSlot,
        frame: res.frame,
        rawError: null,
        loading: false
      };

      // Intra-file frame switch: preserve manual lock if locked; otherwise update auto
      if (!currentSlot.minMax.isManualLocked || options?.resetMinMaxIfUnlocked) {
        nextSlot.minMax = computeAutoMinMaxForSlot(nextSlot, s.minMaxScope);
      }

      const nextState: AppState = {
        ...s,
        [side]: nextSlot
      };

      const other = s[otherSideOf(side)];
      if (!other.loading && isLinked16BitPair(nextState)) {
        const leftLocked = nextState.left.minMax.isManualLocked;
        const rightLocked = nextState.right.minMax.isManualLocked;
        if (!leftLocked && !rightLocked && nextState.left.frame && nextState.right.frame) {
          const union = computeUnionAutoMinMaxForSlots(
            nextState.left,
            nextState.right,
            nextState.minMaxScope
          );
          nextState.left = { ...nextState.left, minMax: union };
          nextState.right = { ...nextState.right, minMax: union };
        }
      }

      if (options?.fitIfChanged && dimsChanged) {
        nextState.viewport = computeFitViewport(nextState);
      }

      return nextState;
    });
  };

  return {
    ...createInitialState(),

    setViewMode: (mode) => {
      set((s) => {
        const nextState: AppState = { ...s, viewMode: mode };
        if (isLinked16BitPair(nextState) && nextState.left.frame && nextState.right.frame) {
          if (!nextState.left.minMax.isManualLocked && !nextState.right.minMax.isManualLocked) {
            const union = computeUnionAutoMinMaxForSlots(
              nextState.left,
              nextState.right,
              nextState.minMaxScope
            );
            nextState.left = { ...nextState.left, minMax: union };
            nextState.right = { ...nextState.right, minMax: union };
          } else if (nextState.left.minMax.isManualLocked) {
            nextState.right = { ...nextState.right, minMax: { ...nextState.left.minMax } };
          } else {
            nextState.left = { ...nextState.left, minMax: { ...nextState.right.minMax } };
          }
        }
        nextState.viewport = computeFitViewport(nextState);
        return nextState;
      });
      if (mode === 'compare' && get().minMaxScope === 'sequence') {
        void ensureGlobalScanForSide('right');
      }
    },

    setCompareLayout: (layout) => {
      set((s) => {
        const nextState: AppState = { ...s, compareLayout: layout };
        nextState.viewport = computeFitViewport(nextState);
        return nextState;
      });
    },

    setCurtainSplit: (split) => {
      set({ curtainSplit: clamp(split, 0.0, 1.0) });
    },

    setInterpolation: (interpolation) => {
      set({ interpolation });
    },

    setPairingMode: (pairingMode) => {
      set({ pairingMode });
    },

    toggleSidebar: () => {
      set((s) => ({ sidebarOpen: !s.sidebarOpen }));
    },

    setSidebarOpen: (sidebarOpen) => {
      set({ sidebarOpen });
    },

    setSidebarWidth: (width) => {
      set({ sidebarWidth: clamp(Math.round(width), 180, 360) });
    },

    setThemeMode: (themeMode) => {
      saveThemeMode(themeMode);
      set((s) => ({
        themeMode,
        resolvedTheme:
          themeMode === 'system' ? detectInitialResolvedTheme('system') : themeMode
      }));
    },

    cycleThemeMode: () => {
      const order: ThemeMode[] = ['system', 'light', 'dark'];
      const current = get().themeMode;
      const next = order[(order.indexOf(current) + 1) % order.length];
      get().setThemeMode(next);
    },

    setResolvedTheme: (resolvedTheme) => {
      set({ resolvedTheme });
    },

    toggleFloatingHud: () => {
      set((s) => ({ showFloatingHud: !s.showFloatingHud }));
    },

    toggleLinkMinMax: () => {
      set((s) => {
        const nextLink = !s.linkMinMax;
        const nextState: AppState = { ...s, linkMinMax: nextLink };
        if (nextLink && isLinked16BitPair(nextState) && nextState.left.frame && nextState.right.frame) {
          if (!nextState.left.minMax.isManualLocked && !nextState.right.minMax.isManualLocked) {
            const union = computeUnionAutoMinMaxForSlots(
              nextState.left,
              nextState.right,
              nextState.minMaxScope
            );
            nextState.left = { ...nextState.left, minMax: union };
            nextState.right = { ...nextState.right, minMax: union };
          } else if (nextState.left.minMax.isManualLocked) {
            nextState.right = { ...nextState.right, minMax: { ...nextState.left.minMax } };
          } else {
            nextState.left = { ...nextState.left, minMax: { ...nextState.right.minMax } };
          }
        }
        return nextState;
      });
    },

    setMinMaxScope: (minMaxScope) => {
      set((s) => {
        const clearedState: AppState = {
          ...s,
          minMaxScope,
          left:
            s.left.frame?.bitDepth === 16
              ? { ...s.left, minMax: { ...s.left.minMax, isManualLocked: false } }
              : s.left,
          right:
            s.right.frame?.bitDepth === 16
              ? { ...s.right, minMax: { ...s.right.minMax, isManualLocked: false } }
              : s.right
        };
        return applyAutoMinMaxAcrossState(clearedState);
      });

      if (minMaxScope === 'sequence') {
        const state = get();
        void ensureGlobalScanForSide('left');
        if (state.viewMode === 'compare') {
          void ensureGlobalScanForSide('right');
        }
      }
    },

    setStageSize: (width, height) => {
      const safeW = Math.max(1, Math.round(width));
      const safeH = Math.max(1, Math.round(height));
      set((s) => {
        if (s.stageSize.width === safeW && s.stageSize.height === safeH) {
          return s;
        }
        return { stageSize: { width: safeW, height: safeH } };
      });
    },

    fitViewport: () => {
      set((s) => ({ viewport: computeFitViewport(s) }));
    },

    setZoomOneToOne: () => {
      set({ viewport: { zoom: 1, panX: 0, panY: 0 } });
    },

    zoomAtPoint: (factor, clientOffsetX, clientOffsetY) => {
      set((s) => {
        const { zoom, panX, panY } = s.viewport;
        const nextZoom = clamp(zoom * factor, 0.02, 64);
        if (nextZoom === zoom) return s;

        const isSideBySide = s.viewMode === 'compare' && s.compareLayout === 'side-by-side';
        let halfCenterX = s.stageSize.width / 2;
        if (isSideBySide) {
          const halfW = Math.floor(s.stageSize.width / 2);
          const rightW = s.stageSize.width - halfW;
          halfCenterX = clientOffsetX >= halfW ? halfW + rightW / 2 : halfW / 2;
        }
        const halfCenterY = s.stageSize.height / 2;

        const dx = clientOffsetX - halfCenterX;
        const dy = clientOffsetY - halfCenterY;
        const ratio = nextZoom / zoom;

        return {
          viewport: {
            zoom: nextZoom,
            panX: dx - (dx - panX) * ratio,
            panY: dy - (dy - panY) * ratio
          }
        };
      });
    },

    zoomAtCenter: (factor) => {
      set((s) => {
        const { zoom, panX, panY } = s.viewport;
        const nextZoom = clamp(zoom * factor, 0.02, 64);
        if (nextZoom === zoom) return s;
        const ratio = nextZoom / zoom;
        return {
          viewport: {
            zoom: nextZoom,
            panX: panX * ratio,
            panY: panY * ratio
          }
        };
      });
    },

    panBy: (deltaX, deltaY) => {
      set((s) => ({
        viewport: {
          ...s.viewport,
          panX: s.viewport.panX + deltaX,
          panY: s.viewport.panY + deltaY
        }
      }));
    },

    setHoverInspection: (hoverInspection, hoverClientPos) => {
      set({ hoverInspection, hoverClientPos });
    },

    showToast: (text, type = 'info') => {
      set({ toastMessage: { text, type } });
    },

    clearToast: () => {
      set({ toastMessage: null });
    },

    loadFileOnSide: async (side, filePath, options) => {
      const seq = ++fileLoadSeq[side];
      frameLoadSeq[side]++; // invalidate any in-flight frame loads for this side
      cancelScanForSide(side);

      const state = get();
      const slot = state[side];
      const fileName = getBaseName(filePath);
      const ext = getFileExtension(filePath);
      const parentDir = getParentDir(filePath);
      const prevParentDir = slot.filePath ? getParentDir(slot.filePath) : null;

      let nextRawConfig = slot.rawConfig;
      if (isRawExtension(ext)) {
        const inferred = inferRawConfigFromFilename(fileName, slot.rawConfig);
        nextRawConfig = inferred.config;
      }

      // Reset manual Min/Max lock and global scan cache on cross-file switch
      set((s) => ({
        [side]: {
          ...s[side],
          filePath,
          rawError: null,
          rawConfig: nextRawConfig,
          rawConfigEditedByUser: false,
          rootDirPath: options?.preserveRootDir && s[side].rootDirPath ? s[side].rootDirPath : parentDir,
          minMax: {
            ...s[side].minMax,
            isManualLocked: false
          },
          globalMinMax: createInitialGlobalMinMax(),
          loading: true
        }
      }));

      // Refresh dirFiles if parent directory changed or file is not in current dirFiles
      let dirFiles = slot.dirFiles;
      let currentFileIndex = dirFiles.findIndex((f) => f.path === filePath);
      if (parentDir !== prevParentDir || dirFiles.length === 0 || currentFileIndex < 0) {
        try {
          const listing = await activeServices.readDirectory(parentDir);
          if (fileLoadSeq[side] !== seq) return;
          dirFiles = listing.files;
          currentFileIndex = dirFiles.findIndex((f) => f.path === filePath);
        } catch {
          // Keep existing listing fallback if directory read fails
        }
      }

      const decodeResult = await activeServices.decodeImageFile(filePath, nextRawConfig, 0);
      if (fileLoadSeq[side] !== seq) return;

      if (!decodeResult.ok) {
        if ('rawError' in decodeResult) {
          set((s) => ({
            [side]: {
              ...s[side],
              frame: null,
              rawError: decodeResult.rawError,
              dirFiles,
              currentFileIndex,
              loading: false
            }
          }));
        } else {
          set((s) => ({
            [side]: {
              ...s[side],
              frame: null,
              rawError: null,
              dirFiles,
              currentFileIndex,
              loading: false
            },
            toastMessage: { text: decodeResult.error, type: 'error' }
          }));
        }
        return;
      }

      set((s) => {
        const nextSlot: SideSlotState = {
          ...s[side],
          frame: decodeResult.frame,
          filePath,
          rawError: null,
          rawConfig: nextRawConfig,
          dirFiles,
          currentFileIndex,
          minMax: computeAutoMinMaxFromBounds(
            decodeResult.frame.bitDepth,
            decodeResult.frame.actualMin,
            decodeResult.frame.actualMax
          ),
          loading: false
        };

        const nextState: AppState = {
          ...s,
          [side]: nextSlot
        };

        const other = s[otherSideOf(side)];
        if (!other.loading && isLinked16BitPair(nextState) && nextState.left.frame && nextState.right.frame) {
          const union = computeUnionAutoMinMaxForSlots(
            nextState.left,
            nextState.right,
            nextState.minMaxScope
          );
          nextState.left = { ...nextState.left, minMax: union, loading: false };
          nextState.right = { ...nextState.right, minMax: union, loading: false };
        }

        if (!options?.skipFit) {
          nextState.viewport = computeFitViewport(nextState);
        }

        return nextState;
      });

      if (
        get().minMaxScope === 'sequence' &&
        decodeResult.frame.bitDepth === 16 &&
        decodeResult.frame.totalFrames > 1
      ) {
        void ensureGlobalScanForSide(side);
      }
    },

    setFrameIndex: async (side, nextFrameIndex) => {
      const state = get();
      const leftMulti = Boolean(state.left.frame && state.left.frame.totalFrames > 1);
      const rightMulti = Boolean(state.right.frame && state.right.frame.totalFrames > 1);

      if (state.viewMode === 'compare' && leftMulti && rightMulti) {
        const leftTarget = clamp(Math.round(nextFrameIndex), 0, state.left.frame!.totalFrames - 1);
        const rightTarget = clamp(Math.round(nextFrameIndex), 0, state.right.frame!.totalFrames - 1);
        const tasks: Array<Promise<void>> = [];
        if (leftTarget !== state.left.frame!.frameIndex) {
          tasks.push(loadSingleFrameOnSide('left', leftTarget));
        }
        if (rightTarget !== state.right.frame!.frameIndex) {
          tasks.push(loadSingleFrameOnSide('right', rightTarget));
        }
        await Promise.all(tasks);
        return;
      }

      const slot = state[side];
      if (!slot.frame) return;
      const target = clamp(Math.round(nextFrameIndex), 0, slot.frame.totalFrames - 1);
      if (target === slot.frame.frameIndex) return;
      await loadSingleFrameOnSide(side, target);
    },

    applyRawConfig: async (side, config) => {
      const state = get();
      const slot = state[side];
      const prevBitDepth = slot.frame?.bitDepth;
      const bitDepthChanged = prevBitDepth !== undefined && prevBitDepth !== config.bitDepth;
      const prevScanKey = slot.filePath ? buildRawScanKey(slot.filePath, slot.rawConfig) : null;
      const nextScanKey = slot.filePath ? buildRawScanKey(slot.filePath, config) : null;
      const scanKeyChanged = prevScanKey !== nextScanKey;

      if (scanKeyChanged) {
        cancelScanForSide(side);
      }

      set((s) => ({
        [side]: {
          ...s[side],
          rawConfig: { ...config },
          rawConfigEditedByUser: true,
          ...(scanKeyChanged ? { globalMinMax: createInitialGlobalMinMax() } : {})
        }
      }));

      if (!slot.filePath) return;

      const targetFrameIndex = slot.frame ? slot.frame.frameIndex : 0;
      await loadSingleFrameOnSide(side, targetFrameIndex, {
        resetMinMaxIfUnlocked: true,
        fitIfChanged: true
      });

      if (bitDepthChanged) {
        // Bit depth changed: force auto minMax for the new bit depth
        set((s) => {
          const updatedSlot = s[side];
          if (!updatedSlot.frame) return s;
          const nextState: AppState = {
            ...s,
            [side]: {
              ...updatedSlot,
              minMax: computeAutoMinMaxForSlot(updatedSlot, s.minMaxScope)
            }
          };
          if (isLinked16BitPair(nextState) && nextState.left.frame && nextState.right.frame) {
            const union = computeUnionAutoMinMaxForSlots(
              nextState.left,
              nextState.right,
              nextState.minMaxScope
            );
            nextState.left = { ...nextState.left, minMax: union };
            nextState.right = { ...nextState.right, minMax: union };
          }
          return nextState;
        });
      }

      const refreshed = get()[side];
      if (
        get().minMaxScope === 'sequence' &&
        refreshed.frame?.bitDepth === 16 &&
        refreshed.frame.totalFrames > 1
      ) {
        void ensureGlobalScanForSide(side);
      }
    },

    setMinMax: (side, min, max) => {
      set((s) => {
        const slot = s[side];
        const clampedMin = clamp(Math.round(min), 0, 65535);
        const clampedMax = clamp(Math.round(max), clampedMin, 65535);
        const ceiling = Math.max(
          slot.minMax.sliderCeiling,
          chooseCeiling(clampedMax)
        ) as SliderCeiling;

        const nextWindow: MinMaxWindow = {
          min: clampedMin,
          max: clampedMax,
          sliderCeiling: ceiling,
          isManualLocked: true
        };

        if (isLinked16BitPair(s)) {
          return {
            left: { ...s.left, minMax: { ...nextWindow } },
            right: { ...s.right, minMax: { ...nextWindow } }
          };
        }

        return {
          [side]: {
            ...slot,
            minMax: nextWindow
          }
        };
      });
    },

    setSliderCeiling: (side, ceiling) => {
      set((s) => {
        const slot = s[side];
        const clampedMax = Math.min(slot.minMax.max, ceiling);
        const clampedMin = Math.min(slot.minMax.min, clampedMax);
        const nextWindow: MinMaxWindow = {
          min: clampedMin,
          max: clampedMax,
          sliderCeiling: ceiling,
          isManualLocked: true
        };

        if (isLinked16BitPair(s)) {
          return {
            left: { ...s.left, minMax: { ...nextWindow } },
            right: { ...s.right, minMax: { ...nextWindow } }
          };
        }

        return {
          [side]: {
            ...slot,
            minMax: nextWindow
          }
        };
      });
    },

    resetAutoMinMax: (side) => {
      set((s) => {
        if (isLinked16BitPair(s) && s.left.frame && s.right.frame) {
          const union = computeUnionAutoMinMaxForSlots(s.left, s.right, s.minMaxScope);
          return {
            left: { ...s.left, minMax: union },
            right: { ...s.right, minMax: union }
          };
        }

        const sidesToReset: Side[] = side ? [side] : ['left', 'right'];
        const nextState: Partial<AppState> = {};
        for (const target of sidesToReset) {
          const slot = s[target];
          if (slot.frame) {
            nextState[target] = {
              ...slot,
              minMax: computeAutoMinMaxForSlot(slot, s.minMaxScope)
            };
          }
        }
        return nextState;
      });
      if (get().minMaxScope === 'sequence') {
        if (!side || side === 'left') void ensureGlobalScanForSide('left');
        if ((!side || side === 'right') && get().viewMode === 'compare') {
          void ensureGlobalScanForSide('right');
        }
      }
    },

    stepFiles: async (delta) => {
      const state = get();
      if (state.viewMode === 'single') {
        const { dirFiles, currentFileIndex } = state.left;
        if (dirFiles.length === 0 || currentFileIndex < 0) return;
        const nextIdx = currentFileIndex + delta;
        if (nextIdx < 0 || nextIdx >= dirFiles.length) return;
        await get().loadFileOnSide('left', dirFiles[nextIdx].path, { preserveRootDir: true });
        return;
      }

      const stepResult = computePairedStep(
        state.left.dirFiles,
        state.right.dirFiles,
        state.left.currentFileIndex,
        state.right.currentFileIndex,
        delta,
        state.pairingMode
      );

      if (!stepResult.moved) {
        if (stepResult.reason === 'missing_stem') {
          get().showToast(
            `配对切换失败：未找到同名文件 "${stepResult.missingStem ?? ''}"`,
            'warning'
          );
        }
        return;
      }

      const tasks: Array<Promise<void>> = [];
      if (stepResult.nextLeftIndex !== state.left.currentFileIndex) {
        const target = state.left.dirFiles[stepResult.nextLeftIndex];
        if (target) {
          tasks.push(
            get().loadFileOnSide('left', target.path, { preserveRootDir: true, skipFit: true })
          );
        }
      }
      if (stepResult.nextRightIndex !== state.right.currentFileIndex) {
        const target = state.right.dirFiles[stepResult.nextRightIndex];
        if (target) {
          tasks.push(
            get().loadFileOnSide('right', target.path, { preserveRootDir: true, skipFit: true })
          );
        }
      }

      if (tasks.length > 0) {
        await Promise.all(tasks);
        get().fitViewport();
      }
    },

    stepFramesOrFiles: async (delta) => {
      const state = get();
      const displayedSides: Side[] = state.viewMode === 'single' ? ['left'] : ['left', 'right'];
      const multiFrameSides = displayedSides.filter((side) => {
        const f = state[side].frame;
        return Boolean(f && f.totalFrames > 1);
      });

      if (multiFrameSides.length > 0) {
        const tasks: Array<Promise<void>> = [];
        for (const side of multiFrameSides) {
          const frame = state[side].frame!;
          const targetIdx = clamp(frame.frameIndex + delta, 0, frame.totalFrames - 1);
          if (targetIdx !== frame.frameIndex) {
            tasks.push(loadSingleFrameOnSide(side, targetIdx));
          }
        }
        await Promise.all(tasks);
        return;
      }

      await get().stepFiles(delta);
    },

    handleDroppedPaths: async (paths, targetSide) => {
      if (paths.length === 0) return;
      const inspected = await activeServices.inspectPaths(paths);
      if (inspected.length === 0) return;

      const openInfoOnSide = async (
        side: Side,
        info: DroppedPathInfo,
        skipFit: boolean
      ): Promise<void> => {
        if (info.isDirectory) {
          set((s) => ({
            [side]: { ...s[side], rootDirPath: info.path }
          }));
          const firstImg = await activeServices.findFirstImageInDirectory(info.path);
          if (firstImg) {
            await get().loadFileOnSide(side, firstImg, { preserveRootDir: true, skipFit });
          } else {
            const listing = await activeServices.readDirectory(info.path);
            set((s) => ({
              [side]: {
                ...s[side],
                filePath: null,
                frame: null,
                rawError: null,
                dirFiles: listing.files,
                currentFileIndex: -1,
                loading: false
              },
              toastMessage: { text: `目录 "${getBaseName(info.path)}" 中未找到支持的图像`, type: 'info' }
            }));
          }
        } else {
          await get().loadFileOnSide(side, info.path, { skipFit });
        }
      };

      if (inspected.length >= 2) {
        set({ viewMode: 'compare' });
        await Promise.all([
          openInfoOnSide('left', inspected[0], true),
          openInfoOnSide('right', inspected[1], true)
        ]);
        get().fitViewport();
        return;
      }

      const side: Side = get().viewMode === 'single' ? 'left' : (targetSide ?? 'left');
      await openInfoOnSide(side, inspected[0], false);
    },

    openFilesViaDialog: async (side) => {
      const paths = await activeServices.openFileDialog({ directory: false, multiple: true });
      if (paths.length > 0) {
        await get().handleDroppedPaths(paths, side);
      }
    },

    openFolderViaDialog: async (side) => {
      const paths = await activeServices.openFileDialog({ directory: true, multiple: false });
      if (paths.length > 0) {
        await get().handleDroppedPaths([paths[0]], side);
      }
    },

    readDirectoryListing: async (dirPath) => {
      return activeServices.readDirectory(dirPath);
    },

    getPathForFile: (file) => {
      return activeServices.getPathForFile(file);
    },

    resetStore: () => {
      fileLoadSeq.left++;
      fileLoadSeq.right++;
      frameLoadSeq.left++;
      frameLoadSeq.right++;
      cancelScanForSide('left');
      cancelScanForSide('right');
      set(createInitialState());
    }
  };
});
