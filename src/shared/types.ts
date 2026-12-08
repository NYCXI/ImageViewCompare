export type ViewMode = 'single' | 'compare';
export type CompareLayout = 'side-by-side' | 'curtain';
export type InterpolationMethod = 'nearest' | 'bilinear' | 'bicubic' | 'box';
export type PairingMode = 'sequence' | 'stem';
export type Side = 'left' | 'right';
export type SampleType = 'uint8' | 'uint16' | 'float16' | 'float32';
export type RawBitDepth = 8 | 16 | 32;
export type Endianness = 'le' | 'be';
export type ColorModel = 'gray' | 'rgb' | 'rgba';
export type SliderCeiling = 1023 | 4095 | 16383 | 65535;
export type SliderRangeMode = 'fit' | 'ceiling';

export interface RawParseConfig {
  width: number;
  height: number;
  bitDepth: RawBitDepth;
  endian: Endianness;
  sampleType?: SampleType;
}

export interface DecodedImageFrame {
  filePath: string;
  fileName: string;
  format: string; // 'png' | 'jpg' | 'bmp' | 'webp' | 'raw' | 'mp4' | 'mkv' | ...
  isRaw: boolean;
  isVideo?: boolean;
  videoCodec?: string;
  videoFps?: number;
  videoPixFmt?: string;
  width: number;
  height: number;
  channels: 1 | 3 | 4;
  colorModel: ColorModel;
  bitDepth: RawBitDepth;
  sampleType?: SampleType;
  data: Uint8Array | Uint16Array | Float32Array; // Unmapped raw pixel values
  actualMin: number; // Exact finite min across color channels (excluding alpha)
  actualMax: number; // Exact finite max across color channels (excluding alpha)
  frameIndex: number; // 0-based
  totalFrames: number; // >= 1
  hasTrailingBytes?: boolean;
  remainderBytes?: number;
}

export interface RawReadError {
  code: 'INVALID_DIMENSIONS' | 'FILE_TOO_SMALL' | 'IO_ERROR';
  message: string;
  fileSize: number;
  expectedBytes: number;
  suggestedResolutions: Array<{ width: number; height: number; bitDepth: RawBitDepth }>;
}

export type RawReadResult =
  | {
      ok: true;
      data: Uint8Array | Uint16Array | Float32Array;
      totalFrames: number;
      frameIndex: number;
      hasTrailingBytes: boolean;
      remainderBytes: number;
      fileSize: number;
    }
  | {
      ok: false;
      error: RawReadError;
    };

export interface VideoReadError {
  code: 'FFMPEG_NOT_FOUND' | 'NO_VIDEO_STREAM' | 'DECODE_ERROR' | 'IO_ERROR';
  message: string;
}

export type VideoFrameResult =
  | {
      ok: true;
      width: number;
      height: number;
      channels: 1 | 3;
      bitDepth: 8 | 16;
      sampleType: 'uint8' | 'uint16';
      data: Uint8Array | Uint16Array;
      frameIndex: number;
      totalFrames: number;
      codec: string;
      fps: number;
      pixFmt: string;
    }
  | {
      ok: false;
      error: VideoReadError;
    };

export interface DirectoryEntryNode {
  name: string;
  path: string;
  isDirectory: boolean;
  extension?: string;
}

export interface DirectoryListing {
  dirPath: string;
  dirs: DirectoryEntryNode[];
  files: DirectoryEntryNode[];
}

export interface DroppedPathInfo {
  path: string;
  isDirectory: boolean;
  parentDir: string;
}

export type MinMaxScope = 'frame' | 'sequence';

export interface MinMaxWindow {
  min: number;
  max: number;
  sliderCeiling: SliderCeiling;
  isManualLocked: boolean;
}

export interface RawGlobalScanProgress {
  scanId: string;
  loadedBytes: number;
  totalBytes: number;
  progress: number;
  currentMin: number;
  currentMax: number;
}

export type RawGlobalMinMaxResult =
  | {
      ok: true;
      min: number;
      max: number;
      totalFrames: number;
    }
  | {
      ok: false;
      cancelled?: boolean;
      error?: RawReadError;
    };

export type ThemeMode = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

export type WindowControlAction =
  | 'minimize'
  | 'toggle-maximize'
  | 'close'
  | 'double-click-titlebar';

export interface WindowStateInfo {
  platform: string;
  isMaximized: boolean;
  isFullScreen: boolean;
  shouldUseDarkColors?: boolean;
}

export interface SmokeReport {
  ok: boolean;
  webgl2: boolean;
  floatBufferExt: boolean;
  shadersCompiled: boolean;
  curtainOverlapVerified?: boolean;
  darkThemeActive?: boolean;
  png16Decoded?: {
    width: number;
    height: number;
    bitDepth: number;
    actualMin: number;
    actualMax: number;
  };
  rawMultiFrameRead?: {
    totalFrames: number;
    frame1FirstPixel: number;
  };
  videoDecoded?: {
    width: number;
    height: number;
    totalFrames: number;
    frame1Red: number;
  };
  error?: string;
}

export interface ElectronAPI {
  getPathForFile: (file: File) => string;
  inspectPaths: (paths: string[]) => Promise<DroppedPathInfo[]>;
  readDirectory: (dirPath: string) => Promise<DirectoryListing>;
  findFirstImageInDirectory: (dirPath: string) => Promise<string | null>;
  readFileBytes: (filePath: string) => Promise<Uint8Array>;
  readRawFrame: (
    filePath: string,
    config: RawParseConfig,
    frameIndex: number
  ) => Promise<RawReadResult>;
  readVideoFrame: (filePath: string, frameIndex: number) => Promise<VideoFrameResult>;
  scanRawGlobalMinMax: (
    scanId: string,
    filePath: string,
    config: RawParseConfig
  ) => Promise<RawGlobalMinMaxResult>;
  cancelRawGlobalMinMax: (scanId: string) => Promise<void>;
  onRawGlobalScanProgress: (listener: (progress: RawGlobalScanProgress) => void) => () => void;
  openFileDialog: (options: { directory?: boolean; multiple?: boolean }) => Promise<string[]>;
  reportSmokeResult: (report: SmokeReport) => Promise<void>;
  isSmokeMode: () => Promise<boolean>;
  getWindowState: () => Promise<WindowStateInfo>;
  windowControl: (action: WindowControlAction) => Promise<WindowStateInfo>;
  onWindowStateChange: (listener: (state: WindowStateInfo) => void) => () => void;
  setThemeMode: (mode: ThemeMode) => Promise<ResolvedTheme>;
}
