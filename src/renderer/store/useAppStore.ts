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
  SampleType,
  Side,
  SliderCeiling,
  SliderRangeMode,
  ThemeMode,
  ViewMode
} from '@shared/types';
import {
  DEFAULT_RAW_CONFIG,
  isFloatSampleType,
  isRawExtension,
  resolveSampleType
} from '@shared/constants';
import { inferRawConfigFromFilename } from '@shared/rawInference';
import { computePairedStep } from '@shared/pairing';
import { decodeImageFile } from '@renderer/services/decoder';
import { computeTargetSize, PixelInspectionResult } from '@renderer/engine/pixelInspector';
import {
  clampPercentileValue,
  computeAdaptiveTrackBounds,
  computePercentileRange
} from '@renderer/engine/histogram';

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
  sliderRangeMode: SliderRangeMode;
  fitAnchorBounds: { min: number; max: number } | null;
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
  percentileClip: number;
  frameOffset: number;
  pinFrameOffset: boolean;
  syncFrameCursor: number;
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
  setSyncFrameCursor: (cursor: number) => Promise<void>;
  setFrameOffset: (offset: number) => Promise<void>;
  togglePinFrameOffset: () => void;
  applyRawConfig: (side: Side, config: RawParseConfig) => Promise<void>;
  setMinMax: (side: Side, min: number, max: number) => void;
  setSliderCeiling: (side: Side, ceiling: SliderCeiling) => void;
  setSliderRangeMode: (side: Side, mode: 'fit' | SliderCeiling) => void;
  setPercentileClip: (percent: number) => void;
  applyPercentileMinMax: (side?: Side, percentOverride?: number) => void;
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

export function normalizeFloatAutoRange(min: number, max: number): { min: number; max: number } {
  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    return { min: 0, max: 1 };
  }
  if (min === max) {
    if (max > 0) return { min: 0, max };
    if (max < 0) return { min: max, max: 0 };
    return { min: 0, max: 1 };
  }
  return min <= max ? { min, max } : { min: max, max: min };
}

export function getFrameSampleType(frame: DecodedImageFrame | null | undefined): SampleType | null {
  if (!frame) return null;
  return (
    frame.sampleType ??
    (frame.data instanceof Float32Array
      ? 'float32'
      : frame.bitDepth === 8
        ? 'uint8'
        : frame.bitDepth === 32
          ? 'float32'
          : 'uint16')
  );
}

export function isFloatFrame(frame: DecodedImageFrame | null | undefined): boolean {
  const st = getFrameSampleType(frame);
  return st === 'float16' || st === 'float32';
}

export function isDynamicRangeFrame(frame: DecodedImageFrame | null | undefined): boolean {
  const st = getFrameSampleType(frame);
  return st !== null && st !== 'uint8';
}

export interface SyncedFrameTargets {
  minCursor: number;
  maxCursor: number;
  clampedCursor: number;
  leftIndex: number;
  rightIndex: number;
  leftClamped: boolean;
  rightClamped: boolean;
}

export function computeSyncedFrameTargets(
  leftTotal: number,
  rightTotal: number,
  cursor: number,
  offset: number
): SyncedFrameTargets {
  const safeOffset = Number.isFinite(offset) ? Math.trunc(offset) : 0;
  const minCursor = Math.min(0, -safeOffset);
  const maxCursor = Math.max(
    Math.max(0, leftTotal - 1),
    Math.max(0, rightTotal - 1) - safeOffset
  );
  const roundedCursor = Number.isFinite(cursor) ? Math.round(cursor) : 0;
  const clampedCursor = clamp(roundedCursor, minCursor, maxCursor);
  const leftIndex = clamp(clampedCursor, 0, Math.max(0, leftTotal - 1));
  const rightIndex = clamp(clampedCursor + safeOffset, 0, Math.max(0, rightTotal - 1));
  const leftClamped = clampedCursor < 0 || clampedCursor >= leftTotal;
  const rightClamped = clampedCursor + safeOffset < 0 || clampedCursor + safeOffset >= rightTotal;
  return {
    minCursor,
    maxCursor,
    clampedCursor,
    leftIndex,
    rightIndex,
    leftClamped,
    rightClamped
  };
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
    sliderRangeMode: 'fit',
    fitAnchorBounds: null,
    globalMinMax: createInitialGlobalMinMax(),
    loading: false
  };
}

function loadSavedPercentileClip(): number {
  try {
    if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
      const saved = window.localStorage.getItem('ivc.percentileClip');
      if (saved !== null) {
        const parsed = Number(saved);
        if (Number.isFinite(parsed)) {
          return clampPercentileValue(parsed);
        }
      }
    }
  } catch {
    // Ignore storage unavailability
  }
  return 99.5;
}

function savePercentileClip(percent: number): void {
  try {
    if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
      window.localStorage.setItem('ivc.percentileClip', String(percent));
    }
  } catch {
    // Ignore storage unavailability
  }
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
    percentileClip: loadSavedPercentileClip(),
    frameOffset: 0,
    pinFrameOffset: false,
    syncFrameCursor: 0,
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
  return `${filePath}|${config.width}x${config.height}|${resolveSampleType(config)}|${config.endian}`;
}

export function getEffectiveAutoBounds(
  slot: SideSlotState,
  scope: MinMaxScope
): { min: number; max: number } | null {
  if (!slot.frame) return null;
  if (getFrameSampleType(slot.frame) === 'uint8') {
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

function computeAutoMinMaxFromSampleType(
  sampleType: SampleType,
  rawMin: number,
  rawMax: number
): MinMaxWindow {
  if (sampleType === 'uint8') {
    return {
      min: 0,
      max: 255,
      sliderCeiling: 1023,
      isManualLocked: false
    };
  }
  if (isFloatSampleType(sampleType)) {
    const { min, max } = normalizeFloatAutoRange(rawMin, rawMax);
    return {
      min,
      max,
      sliderCeiling: 65535,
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

function isSixteenBitVideoFrame(frame: DecodedImageFrame | null | undefined): boolean {
  return Boolean(frame && frame.isVideo && !isFloatFrame(frame) && frame.bitDepth === 16);
}

function computeAutoMinMaxFromFrame(frame: DecodedImageFrame): MinMaxWindow {
  if (isSixteenBitVideoFrame(frame)) {
    return {
      min: 0,
      max: 65535,
      sliderCeiling: 65535,
      isManualLocked: true
    };
  }
  const sampleType = getFrameSampleType(frame) ?? 'uint8';
  return computeAutoMinMaxFromSampleType(sampleType, frame.actualMin, frame.actualMax);
}

function computeAutoMinMaxForSlot(slot: SideSlotState, scope: MinMaxScope): MinMaxWindow {
  const frame = slot.frame;
  if (!frame) return createInitialMinMax();
  const bounds = getEffectiveAutoBounds(slot, scope);
  if (!bounds) return createInitialMinMax();
  const sampleType = getFrameSampleType(frame) ?? 'uint8';
  return computeAutoMinMaxFromSampleType(sampleType, bounds.min, bounds.max);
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
  const sampleType: SampleType =
    isFloatFrame(leftSlot.frame) && isFloatFrame(rightSlot.frame) ? 'float32' : 'uint16';
  return computeAutoMinMaxFromSampleType(sampleType, rawMin, rawMax);
}

export function isLinkedDynamicPair(state: AppState): boolean {
  if (state.viewMode !== 'compare' || !state.linkMinMax) return false;
  const leftType = getFrameSampleType(state.left.frame);
  const rightType = getFrameSampleType(state.right.frame);
  if (!leftType || !rightType) return false;
  if (leftType === 'uint16' && rightType === 'uint16') return true;
  return isFloatFrame(state.left.frame) && isFloatFrame(state.right.frame);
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
  if (isLinkedDynamicPair(nextState) && nextState.left.frame && nextState.right.frame) {
    if (!nextState.left.minMax.isManualLocked && !nextState.right.minMax.isManualLocked) {
      const union = computeUnionAutoMinMaxForSlots(
        nextState.left,
        nextState.right,
        nextState.minMaxScope
      );
      nextState.left = {
        ...nextState.left,
        minMax: union,
        sliderRangeMode: 'fit',
        fitAnchorBounds: null
      };
      nextState.right = {
        ...nextState.right,
        minMax: union,
        sliderRangeMode: 'fit',
        fitAnchorBounds: null
      };
    }
    return nextState;
  }

  for (const target of ['left', 'right'] as const) {
    const slot = nextState[target];
    if (slot.frame && !slot.minMax.isManualLocked) {
      nextState[target] = {
        ...slot,
        minMax: computeAutoMinMaxForSlot(slot, nextState.minMaxScope),
        sliderRangeMode: 'fit',
        fitAnchorBounds: null
      };
    }
  }
  return nextState;
}

export const useAppStore = create<AppStore>((set, get) => {
  type PendingFrameRequest = {
    nextFrameIndex: number;
    options?: { resetMinMaxIfUnlocked?: boolean; fitIfChanged?: boolean };
    fileSeq: number;
  };

  const fileLoadSeq: Record<Side, number> = { left: 0, right: 0 };
  const frameLoadSeq: Record<Side, number> = { left: 0, right: 0 };
  const globalScanSeq: Record<Side, number> = { left: 0, right: 0 };
  const activeScanIds: Record<Side, string | null> = { left: null, right: null };
  const inFlightFramePump: Record<Side, Promise<void> | null> = { left: null, right: null };
  const pendingFrameRequest: Record<Side, PendingFrameRequest | null> = { left: null, right: null };
  const activeFrameTarget: Record<Side, number | null> = { left: null, right: null };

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
    if (
      !slot.filePath ||
      !slot.frame ||
      slot.frame.isVideo ||
      !isDynamicRangeFrame(slot.frame) ||
      slot.frame.totalFrames <= 1
    ) {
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

  const loadSingleFrameOnSide = (
    side: Side,
    nextFrameIndex: number,
    options?: { resetMinMaxIfUnlocked?: boolean; fitIfChanged?: boolean }
  ): Promise<void> => {
    const slot = get()[side];
    if (!slot.filePath) {
      return inFlightFramePump[side] ?? Promise.resolve();
    }

    const currentFileSeq = fileLoadSeq[side];
    const prevPending = pendingFrameRequest[side];
    const mergedOptions =
      prevPending && prevPending.fileSeq === currentFileSeq
        ? {
            resetMinMaxIfUnlocked:
              Boolean(prevPending.options?.resetMinMaxIfUnlocked) ||
              Boolean(options?.resetMinMaxIfUnlocked),
            fitIfChanged:
              Boolean(prevPending.options?.fitIfChanged) || Boolean(options?.fitIfChanged)
          }
        : options;

    pendingFrameRequest[side] = {
      nextFrameIndex,
      options: mergedOptions,
      fileSeq: currentFileSeq
    };

    if (inFlightFramePump[side]) {
      return inFlightFramePump[side];
    }

    const hasPendingForCurrentFile = (): boolean => {
      const next = pendingFrameRequest[side];
      return next !== null && next.fileSeq === currentFileSeq;
    };

    let pump!: Promise<void>;
    pump = (async () => {
      try {
        while (hasPendingForCurrentFile()) {
          const req = pendingFrameRequest[side]!;
          pendingFrameRequest[side] = null;

          if (req.fileSeq !== fileLoadSeq[side]) {
            break;
          }

          const currentSlot = get()[side];
          if (!currentSlot.filePath) {
            break;
          }

          const total = currentSlot.frame?.totalFrames ?? 1;
          const clampedIndex = clamp(Math.round(req.nextFrameIndex), 0, Math.max(0, total - 1));
          const seq = ++frameLoadSeq[side];
          activeFrameTarget[side] = clampedIndex;

          set((s) => ({
            [side]: { ...s[side], loading: true }
          }));

          const res = await activeServices.decodeImageFile(
            currentSlot.filePath,
            currentSlot.rawConfig,
            clampedIndex
          );

          if (req.fileSeq !== fileLoadSeq[side] || frameLoadSeq[side] !== seq) {
            break;
          }

          const hasMorePending = hasPendingForCurrentFile();

          if (!res.ok) {
            if ('rawError' in res) {
              set((s) => ({
                [side]: {
                  ...s[side],
                  frame: null,
                  rawError: res.rawError,
                  loading: hasMorePending
                }
              }));
            } else {
              set((s) => ({
                [side]: { ...s[side], loading: hasMorePending },
                toastMessage: { text: res.error, type: 'error' }
              }));
            }
            continue;
          }

          const prevFrame = get()[side].frame;
          const dimsChanged =
            !prevFrame ||
            prevFrame.width !== res.frame.width ||
            prevFrame.height !== res.frame.height;

          set((s) => {
            const latestSlot = s[side];
            const nextSlot: SideSlotState = {
              ...latestSlot,
              frame: res.frame,
              rawError: null,
              loading: hasMorePending
            };

            // Intra-file frame switch: preserve manual lock if locked; otherwise update auto
            if (!latestSlot.minMax.isManualLocked || req.options?.resetMinMaxIfUnlocked) {
              nextSlot.minMax = computeAutoMinMaxForSlot(nextSlot, s.minMaxScope);
              nextSlot.fitAnchorBounds = null;
            }

            const nextState: AppState = {
              ...s,
              [side]: nextSlot
            };

            const other = s[otherSideOf(side)];
            if (!other.loading && isLinkedDynamicPair(nextState)) {
              const leftLocked = nextState.left.minMax.isManualLocked;
              const rightLocked = nextState.right.minMax.isManualLocked;
              if (!leftLocked && !rightLocked && nextState.left.frame && nextState.right.frame) {
                const union = computeUnionAutoMinMaxForSlots(
                  nextState.left,
                  nextState.right,
                  nextState.minMaxScope
                );
                nextState.left = { ...nextState.left, minMax: union, fitAnchorBounds: null };
                nextState.right = { ...nextState.right, minMax: union, fitAnchorBounds: null };
              }
            }

            if (req.options?.fitIfChanged && dimsChanged) {
              nextState.viewport = computeFitViewport(nextState);
            }

            return nextState;
          });
        }
      } finally {
        if (inFlightFramePump[side] === pump) {
          activeFrameTarget[side] = null;
          inFlightFramePump[side] = null;
        }
      }
    })();

    inFlightFramePump[side] = pump;
    return pump;
  };

  return {
    ...createInitialState(),

    setViewMode: (mode) => {
      set((s) => {
        const nextState: AppState = { ...s, viewMode: mode };
        if (isLinkedDynamicPair(nextState) && nextState.left.frame && nextState.right.frame) {
          if (!nextState.left.minMax.isManualLocked && !nextState.right.minMax.isManualLocked) {
            const union = computeUnionAutoMinMaxForSlots(
              nextState.left,
              nextState.right,
              nextState.minMaxScope
            );
            nextState.left = {
              ...nextState.left,
              minMax: union,
              sliderRangeMode: 'fit',
              fitAnchorBounds: null
            };
            nextState.right = {
              ...nextState.right,
              minMax: union,
              sliderRangeMode: 'fit',
              fitAnchorBounds: null
            };
          } else if (nextState.left.minMax.isManualLocked) {
            nextState.right = {
              ...nextState.right,
              minMax: { ...nextState.left.minMax },
              sliderRangeMode: nextState.left.sliderRangeMode,
              fitAnchorBounds: nextState.left.fitAnchorBounds
                ? { ...nextState.left.fitAnchorBounds }
                : null
            };
          } else {
            nextState.left = {
              ...nextState.left,
              minMax: { ...nextState.right.minMax },
              sliderRangeMode: nextState.right.sliderRangeMode,
              fitAnchorBounds: nextState.right.fitAnchorBounds
                ? { ...nextState.right.fitAnchorBounds }
                : null
            };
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
        if (
          nextLink &&
          isLinkedDynamicPair(nextState) &&
          nextState.left.frame &&
          nextState.right.frame
        ) {
          if (!nextState.left.minMax.isManualLocked && !nextState.right.minMax.isManualLocked) {
            const union = computeUnionAutoMinMaxForSlots(
              nextState.left,
              nextState.right,
              nextState.minMaxScope
            );
            nextState.left = {
              ...nextState.left,
              minMax: union,
              sliderRangeMode: 'fit',
              fitAnchorBounds: null
            };
            nextState.right = {
              ...nextState.right,
              minMax: union,
              sliderRangeMode: 'fit',
              fitAnchorBounds: null
            };
          } else if (nextState.left.minMax.isManualLocked) {
            nextState.right = {
              ...nextState.right,
              minMax: { ...nextState.left.minMax },
              sliderRangeMode: nextState.left.sliderRangeMode,
              fitAnchorBounds: nextState.left.fitAnchorBounds
                ? { ...nextState.left.fitAnchorBounds }
                : null
            };
          } else {
            nextState.left = {
              ...nextState.left,
              minMax: { ...nextState.right.minMax },
              sliderRangeMode: nextState.right.sliderRangeMode,
              fitAnchorBounds: nextState.right.fitAnchorBounds
                ? { ...nextState.right.fitAnchorBounds }
                : null
            };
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
            isDynamicRangeFrame(s.left.frame) && !s.left.frame?.isVideo
              ? {
                  ...s.left,
                  minMax: { ...s.left.minMax, isManualLocked: false },
                  fitAnchorBounds: null
                }
              : s.left,
          right:
            isDynamicRangeFrame(s.right.frame) && !s.right.frame?.isVideo
              ? {
                  ...s.right,
                  minMax: { ...s.right.minMax, isManualLocked: false },
                  fitAnchorBounds: null
                }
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
      pendingFrameRequest[side] = null;
      activeFrameTarget[side] = null;
      inFlightFramePump[side] = null;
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

      const initialFrameIndex =
        state.pinFrameOffset && state.viewMode === 'compare' && side === 'right'
          ? Math.max(0, state.frameOffset)
          : 0;

      // Reset manual Min/Max lock and global scan cache on cross-file switch
      set((s) => ({
        ...(s.pinFrameOffset ? { syncFrameCursor: 0 } : { frameOffset: 0, syncFrameCursor: 0 }),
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

      const decodeResult = await activeServices.decodeImageFile(
        filePath,
        nextRawConfig,
        initialFrameIndex
      );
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
        const initialRangeMode: SliderRangeMode = isSixteenBitVideoFrame(decodeResult.frame)
          ? 'ceiling'
          : 'fit';
        const nextSlot: SideSlotState = {
          ...s[side],
          frame: decodeResult.frame,
          filePath,
          rawError: null,
          rawConfig: nextRawConfig,
          dirFiles,
          currentFileIndex,
          minMax: computeAutoMinMaxFromFrame(decodeResult.frame),
          sliderRangeMode: initialRangeMode,
          fitAnchorBounds: null,
          loading: false
        };

        const nextState: AppState = {
          ...s,
          [side]: nextSlot
        };

        const other = s[otherSideOf(side)];
        if (!other.loading && isLinkedDynamicPair(nextState) && nextState.left.frame && nextState.right.frame) {
          const leftLocked = nextState.left.minMax.isManualLocked;
          const rightLocked = nextState.right.minMax.isManualLocked;
          if (!leftLocked && !rightLocked) {
            const union = computeUnionAutoMinMaxForSlots(
              nextState.left,
              nextState.right,
              nextState.minMaxScope
            );
            nextState.left = {
              ...nextState.left,
              minMax: union,
              sliderRangeMode: 'fit',
              fitAnchorBounds: null,
              loading: false
            };
            nextState.right = {
              ...nextState.right,
              minMax: union,
              sliderRangeMode: 'fit',
              fitAnchorBounds: null,
              loading: false
            };
          } else if (nextSlot.minMax.isManualLocked) {
            nextState[otherSideOf(side)] = {
              ...nextState[otherSideOf(side)],
              minMax: { ...nextSlot.minMax },
              sliderRangeMode: nextSlot.sliderRangeMode,
              fitAnchorBounds: nextSlot.fitAnchorBounds ? { ...nextSlot.fitAnchorBounds } : null
            };
          } else {
            nextState[side] = {
              ...nextSlot,
              minMax: { ...other.minMax },
              sliderRangeMode: other.sliderRangeMode,
              fitAnchorBounds: other.fitAnchorBounds ? { ...other.fitAnchorBounds } : null
            };
          }
        }

        if (!options?.skipFit) {
          nextState.viewport = computeFitViewport(nextState);
        }

        return nextState;
      });

      if (
        get().minMaxScope === 'sequence' &&
        isDynamicRangeFrame(decodeResult.frame) &&
        decodeResult.frame.totalFrames > 1
      ) {
        void ensureGlobalScanForSide(side);
      }
    },

    setSyncFrameCursor: async (cursor) => {
      const state = get();
      const leftFrame = state.left.frame;
      const rightFrame = state.right.frame;
      if (!leftFrame || !rightFrame) return;

      const targets = computeSyncedFrameTargets(
        leftFrame.totalFrames,
        rightFrame.totalFrames,
        cursor,
        state.frameOffset
      );

      set({ syncFrameCursor: targets.clampedCursor });

      const effectiveLeft =
        pendingFrameRequest.left?.nextFrameIndex ?? activeFrameTarget.left ?? leftFrame.frameIndex;
      const effectiveRight =
        pendingFrameRequest.right?.nextFrameIndex ??
        activeFrameTarget.right ??
        rightFrame.frameIndex;

      const tasks: Array<Promise<void>> = [];
      if (targets.leftIndex !== effectiveLeft) {
        tasks.push(loadSingleFrameOnSide('left', targets.leftIndex));
      }
      if (targets.rightIndex !== effectiveRight) {
        tasks.push(loadSingleFrameOnSide('right', targets.rightIndex));
      }
      await Promise.all(tasks);
    },

    setFrameOffset: async (nextOffset) => {
      const normalized = Number.isFinite(nextOffset) ? Math.trunc(nextOffset) : 0;
      const state = get();
      const leftFrame = state.left.frame;
      const rightFrame = state.right.frame;

      if (
        state.viewMode !== 'compare' ||
        !leftFrame ||
        !rightFrame ||
        leftFrame.totalFrames <= 1 ||
        rightFrame.totalFrames <= 1
      ) {
        set({ frameOffset: normalized });
        return;
      }

      const targets = computeSyncedFrameTargets(
        leftFrame.totalFrames,
        rightFrame.totalFrames,
        state.syncFrameCursor,
        normalized
      );

      set({
        frameOffset: normalized,
        syncFrameCursor: targets.clampedCursor
      });

      const effectiveLeft =
        pendingFrameRequest.left?.nextFrameIndex ?? activeFrameTarget.left ?? leftFrame.frameIndex;
      const effectiveRight =
        pendingFrameRequest.right?.nextFrameIndex ??
        activeFrameTarget.right ??
        rightFrame.frameIndex;

      const tasks: Array<Promise<void>> = [];
      if (targets.leftIndex !== effectiveLeft) {
        tasks.push(loadSingleFrameOnSide('left', targets.leftIndex));
      }
      if (targets.rightIndex !== effectiveRight) {
        tasks.push(loadSingleFrameOnSide('right', targets.rightIndex));
      }
      await Promise.all(tasks);
    },

    togglePinFrameOffset: () => {
      set((s) => ({ pinFrameOffset: !s.pinFrameOffset }));
    },

    setFrameIndex: async (side, nextFrameIndex) => {
      const state = get();
      const leftMulti = Boolean(state.left.frame && state.left.frame.totalFrames > 1);
      const rightMulti = Boolean(state.right.frame && state.right.frame.totalFrames > 1);

      if (state.viewMode === 'compare' && leftMulti && rightMulti) {
        const cursor = side === 'left' ? nextFrameIndex : nextFrameIndex - state.frameOffset;
        await get().setSyncFrameCursor(cursor);
        return;
      }

      const slot = state[side];
      if (!slot.frame) return;
      const target = clamp(Math.round(nextFrameIndex), 0, slot.frame.totalFrames - 1);
      const effectiveCurrent =
        pendingFrameRequest[side]?.nextFrameIndex ??
        activeFrameTarget[side] ??
        slot.frame.frameIndex;
      if (target === effectiveCurrent) return;
      await loadSingleFrameOnSide(side, target);
    },

    applyRawConfig: async (side, config) => {
      const state = get();
      const slot = state[side];
      const prevSampleType = slot.frame
        ? getFrameSampleType(slot.frame)
        : resolveSampleType(slot.rawConfig);
      const nextSampleType = resolveSampleType(config);
      const sampleTypeChanged = prevSampleType !== null && prevSampleType !== nextSampleType;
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

      if (sampleTypeChanged) {
        // Sample type / bit depth changed: force auto minMax for the new type
        set((s) => {
          const updatedSlot = s[side];
          if (!updatedSlot.frame) return s;
          const nextState: AppState = {
            ...s,
            [side]: {
              ...updatedSlot,
              minMax: computeAutoMinMaxForSlot(updatedSlot, s.minMaxScope),
              sliderRangeMode: 'fit',
              fitAnchorBounds: null
            }
          };
          if (isLinkedDynamicPair(nextState) && nextState.left.frame && nextState.right.frame) {
            const union = computeUnionAutoMinMaxForSlots(
              nextState.left,
              nextState.right,
              nextState.minMaxScope
            );
            nextState.left = {
              ...nextState.left,
              minMax: union,
              sliderRangeMode: 'fit',
              fitAnchorBounds: null
            };
            nextState.right = {
              ...nextState.right,
              minMax: union,
              sliderRangeMode: 'fit',
              fitAnchorBounds: null
            };
          }
          return nextState;
        });
      }

      const refreshed = get()[side];
      if (
        get().minMaxScope === 'sequence' &&
        isDynamicRangeFrame(refreshed.frame) &&
        refreshed.frame &&
        refreshed.frame.totalFrames > 1
      ) {
        void ensureGlobalScanForSide(side);
      }
    },

    setMinMax: (side, min, max) => {
      if (!Number.isFinite(min) || !Number.isFinite(max)) return;
      set((s) => {
        const slot = s[side];
        const linked = isLinkedDynamicPair(s);
        const targetIsFloat = linked
          ? isFloatFrame(s.left.frame) && isFloatFrame(s.right.frame)
          : isFloatFrame(slot.frame);

        let nextWindow: MinMaxWindow;
        if (targetIsFloat) {
          const safeMin = min;
          const safeMax = Math.max(safeMin, max);
          nextWindow = {
            min: safeMin,
            max: safeMax,
            sliderCeiling: slot.minMax.sliderCeiling,
            isManualLocked: true
          };
        } else {
          const clampedMin = clamp(Math.round(min), 0, 65535);
          const clampedMax = clamp(Math.round(max), clampedMin, 65535);
          const ceiling = Math.max(
            slot.minMax.sliderCeiling,
            chooseCeiling(clampedMax)
          ) as SliderCeiling;
          nextWindow = {
            min: clampedMin,
            max: clampedMax,
            sliderCeiling: ceiling,
            isManualLocked: true
          };
        }

        if (linked) {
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

        if (isLinkedDynamicPair(s)) {
          return {
            left: {
              ...s.left,
              minMax: { ...nextWindow },
              sliderRangeMode: 'ceiling',
              fitAnchorBounds: null
            },
            right: {
              ...s.right,
              minMax: { ...nextWindow },
              sliderRangeMode: 'ceiling',
              fitAnchorBounds: null
            }
          };
        }

        return {
          [side]: {
            ...slot,
            minMax: nextWindow,
            sliderRangeMode: 'ceiling',
            fitAnchorBounds: null
          }
        };
      });
    },

    setSliderRangeMode: (side, mode) => {
      if (mode !== 'fit') {
        get().setSliderCeiling(side, mode);
        return;
      }

      set((s) => {
        if (isLinkedDynamicPair(s) && s.left.frame && s.right.frame) {
          const pairIsFloat = isFloatFrame(s.left.frame) && isFloatFrame(s.right.frame);
          const leftBounds = getEffectiveAutoBounds(s.left, s.minMaxScope);
          const rightBounds = getEffectiveAutoBounds(s.right, s.minMaxScope);

          let nextLeftMinMax = s.left.minMax;
          let nextRightMinMax = s.right.minMax;

          if (!pairIsFloat && leftBounds && rightBounds) {
            const anchorBounds = {
              min: Math.min(leftBounds.min, rightBounds.min),
              max: Math.max(leftBounds.max, rightBounds.max)
            };
            const baseTrack = computeAdaptiveTrackBounds(anchorBounds, anchorBounds, false);
            const curMin = Math.min(s.left.minMax.min, s.right.minMax.min);
            const curMax = Math.max(s.left.minMax.max, s.right.minMax.max);
            if (curMin < baseTrack.min || curMax > baseTrack.max) {
              const converged = normalizeAutoRange(anchorBounds.min, anchorBounds.max);
              const convergedCeiling = chooseCeiling(converged.max);
              nextLeftMinMax = {
                ...s.left.minMax,
                min: converged.min,
                max: converged.max,
                sliderCeiling: convergedCeiling
              };
              nextRightMinMax = {
                ...s.right.minMax,
                min: converged.min,
                max: converged.max,
                sliderCeiling: convergedCeiling
              };
            }
          }

          return {
            left: {
              ...s.left,
              minMax: nextLeftMinMax,
              sliderRangeMode: 'fit',
              fitAnchorBounds: null
            },
            right: {
              ...s.right,
              minMax: nextRightMinMax,
              sliderRangeMode: 'fit',
              fitAnchorBounds: null
            }
          };
        }

        const slot = s[side];
        let nextMinMax = slot.minMax;
        if (slot.frame && !isFloatFrame(slot.frame) && getFrameSampleType(slot.frame) === 'uint16') {
          const anchorBounds = getEffectiveAutoBounds(slot, s.minMaxScope);
          if (anchorBounds) {
            const baseTrack = computeAdaptiveTrackBounds(anchorBounds, anchorBounds, false);
            if (slot.minMax.min < baseTrack.min || slot.minMax.max > baseTrack.max) {
              const converged = normalizeAutoRange(anchorBounds.min, anchorBounds.max);
              nextMinMax = {
                ...slot.minMax,
                min: converged.min,
                max: converged.max,
                sliderCeiling: chooseCeiling(converged.max)
              };
            }
          }
        }

        return {
          [side]: {
            ...slot,
            minMax: nextMinMax,
            sliderRangeMode: 'fit',
            fitAnchorBounds: null
          }
        };
      });
    },

    setPercentileClip: (percent) => {
      const clamped = clampPercentileValue(percent);
      savePercentileClip(clamped);
      set({ percentileClip: clamped });
    },

    applyPercentileMinMax: (side, percentOverride) => {
      const hasOverride = percentOverride !== undefined;
      const pct = clampPercentileValue(hasOverride ? percentOverride : get().percentileClip);
      if (hasOverride) {
        savePercentileClip(pct);
      }

      set((s) => {
        const baseUpdate: Partial<AppState> = hasOverride ? { percentileClip: pct } : {};

        if (isLinkedDynamicPair(s) && s.left.frame && s.right.frame) {
          const leftRange = computePercentileRange(s.left.frame, pct);
          const rightRange = computePercentileRange(s.right.frame, pct);
          const min = Math.min(leftRange.min, rightRange.min);
          const max = Math.max(leftRange.max, rightRange.max);
          const pairIsFloat = isFloatFrame(s.left.frame) && isFloatFrame(s.right.frame);
          const nextWindow: MinMaxWindow = pairIsFloat
            ? {
                min,
                max,
                sliderCeiling: s.left.minMax.sliderCeiling,
                isManualLocked: true
              }
            : {
                min,
                max,
                sliderCeiling: chooseCeiling(max),
                isManualLocked: true
              };
          const anchor = { min, max };

          return {
            ...baseUpdate,
            left: {
              ...s.left,
              minMax: { ...nextWindow },
              sliderRangeMode: 'fit',
              fitAnchorBounds: { ...anchor }
            },
            right: {
              ...s.right,
              minMax: { ...nextWindow },
              sliderRangeMode: 'fit',
              fitAnchorBounds: { ...anchor }
            }
          };
        }

        const sidesToApply: Side[] = side ? [side] : ['left', 'right'];
        const nextState: Partial<AppState> = { ...baseUpdate };
        for (const target of sidesToApply) {
          const slot = s[target];
          if (!slot.frame || !isDynamicRangeFrame(slot.frame)) continue;
          const range = computePercentileRange(slot.frame, pct);
          const targetIsFloat = isFloatFrame(slot.frame);
          const nextWindow: MinMaxWindow = targetIsFloat
            ? {
                min: range.min,
                max: range.max,
                sliderCeiling: slot.minMax.sliderCeiling,
                isManualLocked: true
              }
            : {
                min: range.min,
                max: range.max,
                sliderCeiling: chooseCeiling(range.max),
                isManualLocked: true
              };
          nextState[target] = {
            ...slot,
            minMax: nextWindow,
            sliderRangeMode: 'fit',
            fitAnchorBounds: { min: range.min, max: range.max }
          };
        }
        return nextState;
      });
    },

    resetAutoMinMax: (side) => {
      set((s) => {
        if (isLinkedDynamicPair(s) && s.left.frame && s.right.frame) {
          const union = computeUnionAutoMinMaxForSlots(s.left, s.right, s.minMaxScope);
          return {
            left: {
              ...s.left,
              minMax: union,
              sliderRangeMode: 'fit',
              fitAnchorBounds: null
            },
            right: {
              ...s.right,
              minMax: union,
              sliderRangeMode: 'fit',
              fitAnchorBounds: null
            }
          };
        }

        const sidesToReset: Side[] = side ? [side] : ['left', 'right'];
        const nextState: Partial<AppState> = {};
        for (const target of sidesToReset) {
          const slot = s[target];
          if (slot.frame) {
            const sampleType = getFrameSampleType(slot.frame) ?? 'uint8';
            nextState[target] = {
              ...slot,
              minMax: slot.frame.isVideo
                ? computeAutoMinMaxFromSampleType(
                    sampleType,
                    slot.frame.actualMin,
                    slot.frame.actualMax
                  )
                : computeAutoMinMaxForSlot(slot, s.minMaxScope),
              sliderRangeMode: 'fit',
              fitAnchorBounds: null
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
      const leftMulti = Boolean(state.left.frame && state.left.frame.totalFrames > 1);
      const rightMulti = Boolean(state.right.frame && state.right.frame.totalFrames > 1);

      if (state.viewMode === 'compare' && leftMulti && rightMulti) {
        await get().setSyncFrameCursor(state.syncFrameCursor + delta);
        return;
      }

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
      pendingFrameRequest.left = null;
      pendingFrameRequest.right = null;
      activeFrameTarget.left = null;
      activeFrameTarget.right = null;
      inFlightFramePump.left = null;
      inFlightFramePump.right = null;
      cancelScanForSide('left');
      cancelScanForSide('right');
      set({
        ...createInitialState(),
        percentileClip: 99.5
      });
    }
  };
});
