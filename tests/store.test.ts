import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  DecodedImageFrame,
  DirectoryEntryNode,
  DirectoryListing,
  DroppedPathInfo,
  RawGlobalMinMaxResult,
  RawGlobalScanProgress,
  RawParseConfig
} from '@shared/types';
import {
  buildRawScanKey,
  chooseCeiling,
  computeSyncedFrameTargets,
  normalizeAutoRange,
  normalizeFloatAutoRange,
  resetAppServices,
  setAppServices,
  useAppStore
} from '@renderer/store/useAppStore';

function makeFrame(overrides: Partial<DecodedImageFrame>): DecodedImageFrame {
  const width = overrides.width ?? 100;
  const height = overrides.height ?? 100;
  const bitDepth = overrides.bitDepth ?? 16;
  const channels = overrides.channels ?? 1;
  const data =
    overrides.data ??
    (bitDepth === 16 ? new Uint16Array(width * height * channels) : new Uint8Array(width * height * channels));

  return {
    filePath: '/dir/sample.png',
    fileName: 'sample.png',
    format: 'png',
    isRaw: false,
    width,
    height,
    channels,
    colorModel: channels === 1 ? 'gray' : channels === 4 ? 'rgba' : 'rgb',
    bitDepth,
    data,
    actualMin: 100,
    actualMax: 1000,
    frameIndex: 0,
    totalFrames: 1,
    ...overrides
  };
}

function makeEntry(path: string, isDirectory = false): DirectoryEntryNode {
  const name = path.split('/').pop() ?? path;
  const dotIdx = name.lastIndexOf('.');
  return {
    name,
    path,
    isDirectory,
    extension: !isDirectory && dotIdx > 0 ? name.slice(dotIdx).toLowerCase() : undefined
  };
}

describe('useAppStore state machine', () => {
  let framesByKey: Record<string, DecodedImageFrame>;
  let dirsByPath: Record<string, DirectoryListing>;
  let inspectedByPath: Record<string, DroppedPathInfo>;
  let firstImageByDir: Record<string, string | null>;
  let scanMock: ReturnType<typeof vi.fn>;
  let cancelMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    useAppStore.getState().resetStore();
    useAppStore.getState().setStageSize(1200, 800);

    framesByKey = {};
    dirsByPath = {};
    inspectedByPath = {};
    firstImageByDir = {};

    scanMock = vi.fn(
      async (
        scanId: string,
        _filePath: string,
        _rawConfig: RawParseConfig,
        onProgress?: (p: RawGlobalScanProgress) => void
      ): Promise<RawGlobalMinMaxResult> => {
        onProgress?.({
          scanId,
          loadedBytes: 100,
          totalBytes: 100,
          progress: 1,
          currentMin: 0,
          currentMax: 65535
        });
        return { ok: true, min: 0, max: 65535, totalFrames: 1 };
      }
    );
    cancelMock = vi.fn(async () => {});

    setAppServices({
      decodeImageFile: vi.fn(async (filePath: string, _rawConfig: RawParseConfig, frameIndex = 0) => {
        const keyWithFrame = `${filePath}#${frameIndex}`;
        const frame = framesByKey[keyWithFrame] ?? framesByKey[filePath];
        if (!frame) {
          return { ok: false as const, error: `Missing mock frame for ${keyWithFrame}` };
        }
        return { ok: true as const, frame };
      }),
      scanRawGlobalMinMax: scanMock,
      cancelRawGlobalMinMax: cancelMock,
      readDirectory: vi.fn(async (dirPath: string) => {
        return dirsByPath[dirPath] ?? { dirPath, dirs: [], files: [] };
      }),
      inspectPaths: vi.fn(async (paths: string[]) => {
        return paths.map((p) => {
          if (inspectedByPath[p]) return inspectedByPath[p];
          const idx = p.lastIndexOf('/');
          return {
            path: p,
            isDirectory: false,
            parentDir: idx > 0 ? p.slice(0, idx) : '/'
          };
        });
      }),
      findFirstImageInDirectory: vi.fn(async (dirPath: string) => {
        return firstImageByDir[dirPath] ?? null;
      }),
      openFileDialog: vi.fn(async () => []),
      getPathForFile: (file: File) => file.name
    });
  });

  afterEach(() => {
    resetAppServices();
  });

  it('computes ceiling presets and degenerate auto ranges accurately', () => {
    expect(chooseCeiling(0)).toBe(1023);
    expect(chooseCeiling(1023)).toBe(1023);
    expect(chooseCeiling(1024)).toBe(4095);
    expect(chooseCeiling(4095)).toBe(4095);
    expect(chooseCeiling(4096)).toBe(16383);
    expect(chooseCeiling(16383)).toBe(16383);
    expect(chooseCeiling(16384)).toBe(65535);

    expect(normalizeAutoRange(200, 200)).toEqual({ min: 0, max: 200 });
    expect(normalizeAutoRange(0, 0)).toEqual({ min: 0, max: 65535 });
    expect(normalizeAutoRange(50, 900)).toEqual({ min: 50, max: 900 });
  });

  it('1. computes 16-bit Auto Min/Max on initial open and applies union when both sides are 16-bit in compare mode', async () => {
    const leftPath = '/left/a.png';
    const rightPath = '/right/b.png';
    dirsByPath['/left'] = { dirPath: '/left', dirs: [], files: [makeEntry(leftPath)] };
    dirsByPath['/right'] = { dirPath: '/right', dirs: [], files: [makeEntry(rightPath)] };

    framesByKey[leftPath] = makeFrame({
      filePath: leftPath,
      fileName: 'a.png',
      bitDepth: 16,
      actualMin: 120,
      actualMax: 950
    });
    framesByKey[rightPath] = makeFrame({
      filePath: rightPath,
      fileName: 'b.png',
      bitDepth: 16,
      actualMin: 80,
      actualMax: 3200
    });

    await useAppStore.getState().loadFileOnSide('left', leftPath);
    expect(useAppStore.getState().left.minMax).toEqual({
      min: 120,
      max: 950,
      sliderCeiling: 1023,
      isManualLocked: false
    });

    useAppStore.getState().setViewMode('compare');
    await useAppStore.getState().loadFileOnSide('right', rightPath);

    // Linked union [min(120,80), max(950,3200)] = [80, 3200], ceiling 4095
    expect(useAppStore.getState().left.minMax).toEqual({
      min: 80,
      max: 3200,
      sliderCeiling: 4095,
      isManualLocked: false
    });
    expect(useAppStore.getState().right.minMax).toEqual({
      min: 80,
      max: 3200,
      sliderCeiling: 4095,
      isManualLocked: false
    });
  });

  it('2. preserves manual Min/Max and viewport zoom/pan when switching frames inside a multi-frame RAW', async () => {
    const yuvPath = '/seq/video_640x480_16bit.yuv';
    dirsByPath['/seq'] = { dirPath: '/seq', dirs: [], files: [makeEntry(yuvPath)] };

    framesByKey[`${yuvPath}#0`] = makeFrame({
      filePath: yuvPath,
      fileName: 'video_640x480_16bit.yuv',
      format: 'raw',
      isRaw: true,
      width: 640,
      height: 480,
      bitDepth: 16,
      actualMin: 100,
      actualMax: 2000,
      frameIndex: 0,
      totalFrames: 3
    });
    framesByKey[`${yuvPath}#1`] = makeFrame({
      filePath: yuvPath,
      fileName: 'video_640x480_16bit.yuv',
      format: 'raw',
      isRaw: true,
      width: 640,
      height: 480,
      bitDepth: 16,
      actualMin: 300,
      actualMax: 8000,
      frameIndex: 1,
      totalFrames: 3
    });
    framesByKey[`${yuvPath}#2`] = makeFrame({
      filePath: yuvPath,
      fileName: 'video_640x480_16bit.yuv',
      format: 'raw',
      isRaw: true,
      width: 640,
      height: 480,
      bitDepth: 16,
      actualMin: 500,
      actualMax: 12000,
      frameIndex: 2,
      totalFrames: 3
    });

    await useAppStore.getState().loadFileOnSide('left', yuvPath);

    // Zoom & pan manually
    useAppStore.getState().setZoomOneToOne();
    useAppStore.getState().zoomAtPoint(2, 600, 400);
    useAppStore.getState().panBy(42, -18);
    const savedViewport = { ...useAppStore.getState().viewport };

    // Frame switch while unlocked: updates auto range, preserves viewport!
    await useAppStore.getState().setFrameIndex('left', 1);
    expect(useAppStore.getState().left.frame?.frameIndex).toBe(1);
    expect(useAppStore.getState().viewport).toEqual(savedViewport);
    expect(useAppStore.getState().left.minMax).toEqual({
      min: 300,
      max: 8000,
      sliderCeiling: 16383,
      isManualLocked: false
    });

    // Lock manual Min/Max
    useAppStore.getState().setMinMax('left', 400, 1500);
    expect(useAppStore.getState().left.minMax.isManualLocked).toBe(true);

    // Frame switch while locked: preserves BOTH manual [min, max] AND viewport zoom/pan!
    await useAppStore.getState().setFrameIndex('left', 2);
    expect(useAppStore.getState().left.frame?.frameIndex).toBe(2);
    expect(useAppStore.getState().viewport).toEqual(savedViewport);
    expect(useAppStore.getState().left.minMax.min).toBe(400);
    expect(useAppStore.getState().left.minMax.max).toBe(1500);
    expect(useAppStore.getState().left.minMax.isManualLocked).toBe(true);
  });

  it('3. cross-file switch resets isManualLocked, recomputes Auto Min/Max, infers RAW config, and resets viewport to Fit', async () => {
    const file1 = '/dir/frame1_640x480_16bit_le.raw';
    const file2 = '/dir/frame2_320x240.raw';
    dirsByPath['/dir'] = {
      dirPath: '/dir',
      dirs: [],
      files: [makeEntry(file1), makeEntry(file2)]
    };

    framesByKey[file1] = makeFrame({
      filePath: file1,
      fileName: 'frame1_640x480_16bit_le.raw',
      format: 'raw',
      isRaw: true,
      width: 640,
      height: 480,
      bitDepth: 16,
      actualMin: 10,
      actualMax: 1000
    });
    framesByKey[file2] = makeFrame({
      filePath: file2,
      fileName: 'frame2_320x240.raw',
      format: 'raw',
      isRaw: true,
      width: 320,
      height: 240,
      bitDepth: 16,
      actualMin: 50,
      actualMax: 5000
    });

    await useAppStore.getState().loadFileOnSide('left', file1);
    useAppStore.getState().setMinMax('left', 200, 500);
    useAppStore.getState().panBy(150, -90);
    useAppStore.getState().zoomAtCenter(4);

    expect(useAppStore.getState().left.minMax.isManualLocked).toBe(true);
    expect(useAppStore.getState().viewport.panX).not.toBe(0);

    await useAppStore.getState().stepFiles(1);

    const state = useAppStore.getState();
    expect(state.left.filePath).toBe(file2);
    // Inferred 320x240 from file2 while preserving bitDepth=16 & endian='le' from slot fallback
    expect(state.left.rawConfig).toEqual({
      width: 320,
      height: 240,
      bitDepth: 16,
      endian: 'le'
    });
    expect(state.left.minMax).toEqual({
      min: 50,
      max: 5000,
      sliderCeiling: 16383,
      isManualLocked: false
    });
    // Viewport reset to Fit (panX=0, panY=0, fitted zoom)
    expect(state.viewport.panX).toBe(0);
    expect(state.viewport.panY).toBe(0);
    // Stage is 1200x800 => availW = 1168, availH = 768 => min(1168/320, 768/240) = 3.2
    expect(state.viewport.zoom).toBeCloseTo(3.2, 5);
  });

  it('4. handles 8-bit vs 16-bit mixed compare cleanly without leaking 16-bit window to 8-bit side', async () => {
    const left8 = '/mix/left8.png';
    const right16 = '/mix/right16.png';
    dirsByPath['/mix'] = {
      dirPath: '/mix',
      dirs: [],
      files: [makeEntry(left8), makeEntry(right16)]
    };

    framesByKey[left8] = makeFrame({
      filePath: left8,
      fileName: 'left8.png',
      bitDepth: 8,
      actualMin: 12,
      actualMax: 210
    });
    framesByKey[right16] = makeFrame({
      filePath: right16,
      fileName: 'right16.png',
      bitDepth: 16,
      actualMin: 200,
      actualMax: 3000
    });

    useAppStore.getState().setViewMode('compare');
    await useAppStore.getState().loadFileOnSide('left', left8);
    await useAppStore.getState().loadFileOnSide('right', right16);

    expect(useAppStore.getState().left.minMax).toEqual({
      min: 0,
      max: 255,
      sliderCeiling: 1023,
      isManualLocked: false
    });
    expect(useAppStore.getState().right.minMax).toEqual({
      min: 200,
      max: 3000,
      sliderCeiling: 4095,
      isManualLocked: false
    });

    // Manual edit on 16-bit right side must not overwrite 8-bit left side even with linkMinMax=true
    useAppStore.getState().setMinMax('right', 500, 2500);
    expect(useAppStore.getState().right.minMax.min).toBe(500);
    expect(useAppStore.getState().right.minMax.max).toBe(2500);
    expect(useAppStore.getState().left.minMax.min).toBe(0);
    expect(useAppStore.getState().left.minMax.max).toBe(255);
  });

  it('5. stepFramesOrFiles steps frames synchronously when multi-frame and steps files when single-frame', async () => {
    const multiL = '/l/seqL.yuv';
    const multiR = '/r/seqR.yuv';
    const single1 = '/l/img1.png';
    const single2 = '/l/img2.png';

    dirsByPath['/l'] = {
      dirPath: '/l',
      dirs: [],
      files: [makeEntry(multiL), makeEntry(single1), makeEntry(single2)]
    };
    dirsByPath['/r'] = {
      dirPath: '/r',
      dirs: [],
      files: [makeEntry(multiR)]
    };

    framesByKey[`${multiL}#0`] = makeFrame({ filePath: multiL, frameIndex: 0, totalFrames: 3 });
    framesByKey[`${multiL}#1`] = makeFrame({ filePath: multiL, frameIndex: 1, totalFrames: 3 });
    framesByKey[`${multiR}#0`] = makeFrame({ filePath: multiR, frameIndex: 0, totalFrames: 2 });
    framesByKey[`${multiR}#1`] = makeFrame({ filePath: multiR, frameIndex: 1, totalFrames: 2 });
    framesByKey[single1] = makeFrame({ filePath: single1, frameIndex: 0, totalFrames: 1 });
    framesByKey[single2] = makeFrame({ filePath: single2, frameIndex: 0, totalFrames: 1 });

    // Multi-frame compare mode: stepFramesOrFiles advances BOTH frames synchronously
    useAppStore.getState().setViewMode('compare');
    await useAppStore.getState().loadFileOnSide('left', multiL);
    await useAppStore.getState().loadFileOnSide('right', multiR);

    await useAppStore.getState().stepFramesOrFiles(1);
    expect(useAppStore.getState().left.frame?.frameIndex).toBe(1);
    expect(useAppStore.getState().right.frame?.frameIndex).toBe(1);
    expect(useAppStore.getState().left.filePath).toBe(multiL);

    // Single-frame mode: stepFramesOrFiles advances directory file
    useAppStore.getState().setViewMode('single');
    await useAppStore.getState().loadFileOnSide('left', single1);
    await useAppStore.getState().stepFramesOrFiles(1);
    expect(useAppStore.getState().left.filePath).toBe(single2);
  });

  it('5b. shows warning toast when stem pairing cannot find matching stem on right side', async () => {
    const l1 = '/l/cat.png';
    const l2 = '/l/dog.png';
    const r1 = '/r/cat.jpg';
    dirsByPath['/l'] = { dirPath: '/l', dirs: [], files: [makeEntry(l1), makeEntry(l2)] };
    dirsByPath['/r'] = { dirPath: '/r', dirs: [], files: [makeEntry(r1)] };
    framesByKey[l1] = makeFrame({ filePath: l1, bitDepth: 8 });
    framesByKey[l2] = makeFrame({ filePath: l2, bitDepth: 8 });
    framesByKey[r1] = makeFrame({ filePath: r1, bitDepth: 8 });

    useAppStore.getState().setViewMode('compare');
    useAppStore.getState().setPairingMode('stem');
    await useAppStore.getState().loadFileOnSide('left', l1);
    await useAppStore.getState().loadFileOnSide('right', r1);

    await useAppStore.getState().stepFiles(1);
    expect(useAppStore.getState().left.filePath).toBe(l1);
    expect(useAppStore.getState().toastMessage?.type).toBe('warning');
    expect(useAppStore.getState().toastMessage?.text).toContain('dog');
  });

  it('6. handleDroppedPaths with 2 paths switches to compare mode and loads Left and Right', async () => {
    const leftFile = '/dropL/one.png';
    const rightDir = '/dropR';
    const rightFirstFile = '/dropR/first.png';

    dirsByPath['/dropL'] = { dirPath: '/dropL', dirs: [], files: [makeEntry(leftFile)] };
    dirsByPath[rightDir] = { dirPath: rightDir, dirs: [], files: [makeEntry(rightFirstFile)] };

    inspectedByPath[leftFile] = { path: leftFile, isDirectory: false, parentDir: '/dropL' };
    inspectedByPath[rightDir] = { path: rightDir, isDirectory: true, parentDir: '/' };
    firstImageByDir[rightDir] = rightFirstFile;

    framesByKey[leftFile] = makeFrame({
      filePath: leftFile,
      fileName: 'one.png',
      bitDepth: 16,
      actualMin: 10,
      actualMax: 500
    });
    framesByKey[rightFirstFile] = makeFrame({
      filePath: rightFirstFile,
      fileName: 'first.png',
      bitDepth: 16,
      actualMin: 5,
      actualMax: 1500
    });

    expect(useAppStore.getState().viewMode).toBe('single');
    await useAppStore.getState().handleDroppedPaths([leftFile, rightDir]);

    const state = useAppStore.getState();
    expect(state.viewMode).toBe('compare');
    expect(state.left.filePath).toBe(leftFile);
    expect(state.right.filePath).toBe(rightFirstFile);
    expect(state.right.rootDirPath).toBe(rightDir);
    expect(state.left.minMax).toEqual({
      min: 5,
      max: 1500,
      sliderCeiling: 4095,
      isManualLocked: false
    });
    expect(state.right.minMax).toEqual(state.left.minMax);
  });

  it('7. zoomAtPoint keeps the logical pixel under the cursor stationary', () => {
    useAppStore.getState().setStageSize(1000, 800);
    useAppStore.getState().setViewMode('single');
    useAppStore.getState().setZoomOneToOne();

    const offsetX = 720;
    const offsetY = 260;
    const before = useAppStore.getState().viewport;
    const lxBefore = (offsetX - (500 + before.panX)) / before.zoom;
    const lyBefore = (offsetY - (400 + before.panY)) / before.zoom;

    useAppStore.getState().zoomAtPoint(2.5, offsetX, offsetY);

    const after = useAppStore.getState().viewport;
    const lxAfter = (offsetX - (500 + after.panX)) / after.zoom;
    const lyAfter = (offsetY - (400 + after.panY)) / after.zoom;

    expect(after.zoom).toBeCloseTo(2.5, 6);
    expect(lxAfter).toBeCloseTo(lxBefore, 6);
    expect(lyAfter).toBeCloseTo(lyBefore, 6);
  });

  it('8. toggles between per-frame and global sequence Min/Max with progress, caching, and linked compare union', async () => {
    const leftSeq = '/seq/left_320x240_16bit.raw';
    const rightSeq = '/seq/right_320x240_16bit.raw';
    dirsByPath['/seq'] = {
      dirPath: '/seq',
      dirs: [],
      files: [makeEntry(leftSeq), makeEntry(rightSeq)]
    };

    framesByKey[`${leftSeq}#0`] = makeFrame({
      filePath: leftSeq,
      fileName: 'left_320x240_16bit.raw',
      format: 'raw',
      isRaw: true,
      width: 320,
      height: 240,
      bitDepth: 16,
      actualMin: 200,
      actualMax: 1200,
      frameIndex: 0,
      totalFrames: 3
    });
    framesByKey[`${leftSeq}#1`] = makeFrame({
      filePath: leftSeq,
      fileName: 'left_320x240_16bit.raw',
      format: 'raw',
      isRaw: true,
      width: 320,
      height: 240,
      bitDepth: 16,
      actualMin: 350,
      actualMax: 2400,
      frameIndex: 1,
      totalFrames: 3
    });
    framesByKey[`${rightSeq}#0`] = makeFrame({
      filePath: rightSeq,
      fileName: 'right_320x240_16bit.raw',
      format: 'raw',
      isRaw: true,
      width: 320,
      height: 240,
      bitDepth: 16,
      actualMin: 150,
      actualMax: 1800,
      frameIndex: 0,
      totalFrames: 3
    });
    framesByKey[`${rightSeq}#1`] = makeFrame({
      filePath: rightSeq,
      fileName: 'right_320x240_16bit.raw',
      format: 'raw',
      isRaw: true,
      width: 320,
      height: 240,
      bitDepth: 16,
      actualMin: 300,
      actualMax: 3000,
      frameIndex: 1,
      totalFrames: 3
    });

    let resolveLeftScan!: (res: RawGlobalMinMaxResult) => void;
    let resolveRightScan!: (res: RawGlobalMinMaxResult) => void;
    const progressObserved: number[] = [];

    scanMock.mockImplementation(
      (
        scanId: string,
        filePath: string,
        _rawConfig: RawParseConfig,
        onProgress?: (p: RawGlobalScanProgress) => void
      ) => {
        if (filePath === leftSeq) {
          onProgress?.({
            scanId,
            loadedBytes: 50,
            totalBytes: 100,
            progress: 0.5,
            currentMin: 100,
            currentMax: 3500
          });
          progressObserved.push(useAppStore.getState().left.globalMinMax.progress);
          return new Promise<RawGlobalMinMaxResult>((resolve) => {
            resolveLeftScan = resolve;
          });
        }
        return new Promise<RawGlobalMinMaxResult>((resolve) => {
          resolveRightScan = resolve;
        });
      }
    );

    useAppStore.getState().setViewMode('compare');
    await useAppStore.getState().loadFileOnSide('left', leftSeq);
    await useAppStore.getState().loadFileOnSide('right', rightSeq);

    // Default 'frame' scope: union of frame 0 => [min(200,150), max(1200,1800)] = [150, 1800]
    expect(useAppStore.getState().minMaxScope).toBe('frame');
    expect(useAppStore.getState().left.minMax.min).toBe(150);
    expect(useAppStore.getState().left.minMax.max).toBe(1800);

    // Switch to 'sequence' scope: triggers scans and enters scanning state with progress
    useAppStore.getState().setMinMaxScope('sequence');
    expect(useAppStore.getState().left.globalMinMax.status).toBe('scanning');
    expect(useAppStore.getState().right.globalMinMax.status).toBe('scanning');
    expect(progressObserved[0]).toBe(0.5);

    resolveLeftScan({ ok: true, min: 90, max: 4200, totalFrames: 3 });
    await Promise.resolve();
    await Promise.resolve();

    resolveRightScan({ ok: true, min: 50, max: 6000, totalFrames: 3 });
    await Promise.resolve();
    await Promise.resolve();

    // Linked union of global [90..4200] & [50..6000] => [50, 6000]
    expect(useAppStore.getState().left.globalMinMax.status).toBe('ready');
    expect(useAppStore.getState().right.globalMinMax.status).toBe('ready');
    expect(useAppStore.getState().left.minMax).toEqual({
      min: 50,
      max: 6000,
      sliderCeiling: 16383,
      isManualLocked: false
    });
    expect(useAppStore.getState().right.minMax).toEqual(useAppStore.getState().left.minMax);

    // Stepping frames in 'sequence' mode keeps global range steady
    await useAppStore.getState().setFrameIndex('left', 1);
    expect(useAppStore.getState().left.frame?.frameIndex).toBe(1);
    expect(useAppStore.getState().left.minMax.min).toBe(50);
    expect(useAppStore.getState().left.minMax.max).toBe(6000);

    // Toggle back to 'frame' (immediately applies frame 1 union [300, 3000])
    useAppStore.getState().setMinMaxScope('frame');
    expect(useAppStore.getState().left.minMax.min).toBe(300);
    expect(useAppStore.getState().left.minMax.max).toBe(3000);

    // Toggle back to 'sequence': uses cached scanKey without re-scanning!
    expect(scanMock).toHaveBeenCalledTimes(2);
    useAppStore.getState().setMinMaxScope('sequence');
    expect(scanMock).toHaveBeenCalledTimes(2);
    expect(useAppStore.getState().left.minMax.min).toBe(50);
    expect(useAppStore.getState().left.minMax.max).toBe(6000);
  });

  it('9. supports float16/float32 Auto Min/Max, unrounded float setMinMax, and distinct scan keys', async () => {
    expect(normalizeFloatAutoRange(0, 0)).toEqual({ min: 0, max: 1 });
    expect(normalizeFloatAutoRange(-2.5, -2.5)).toEqual({ min: -2.5, max: 0 });
    expect(normalizeFloatAutoRange(0.75, 0.75)).toEqual({ min: 0, max: 0.75 });
    expect(normalizeFloatAutoRange(-0.5, 1.25)).toEqual({ min: -0.5, max: 1.25 });

    const fp16Path = '/flt/hdr_64x64_fp16.raw';
    dirsByPath['/flt'] = { dirPath: '/flt', dirs: [], files: [makeEntry(fp16Path)] };

    framesByKey[fp16Path] = makeFrame({
      filePath: fp16Path,
      fileName: 'hdr_64x64_fp16.raw',
      format: 'raw',
      isRaw: true,
      width: 64,
      height: 64,
      bitDepth: 16,
      sampleType: 'float16',
      data: new Float32Array(64 * 64),
      actualMin: -0.5,
      actualMax: 1.25
    });

    await useAppStore.getState().loadFileOnSide('left', fp16Path);
    expect(useAppStore.getState().left.minMax.min).toBe(-0.5);
    expect(useAppStore.getState().left.minMax.max).toBe(1.25);
    expect(useAppStore.getState().left.minMax.isManualLocked).toBe(false);

    // Unrounded negative & fractional manual setMinMax
    useAppStore.getState().setMinMax('left', -0.125, 0.875);
    expect(useAppStore.getState().left.minMax.min).toBe(-0.125);
    expect(useAppStore.getState().left.minMax.max).toBe(0.875);
    expect(useAppStore.getState().left.minMax.isManualLocked).toBe(true);

    // buildRawScanKey distinguishes uint16 vs float16
    const uint16Key = buildRawScanKey(fp16Path, {
      width: 64,
      height: 64,
      bitDepth: 16,
      endian: 'le'
    });
    const fp16Key = buildRawScanKey(fp16Path, {
      width: 64,
      height: 64,
      bitDepth: 16,
      endian: 'le',
      sampleType: 'float16'
    });
    expect(uint16Key).not.toBe(fp16Key);

    // Switching sampleType from float16 to uint16 resets manual lock cleanly
    framesByKey[fp16Path] = makeFrame({
      filePath: fp16Path,
      fileName: 'hdr_64x64_fp16.raw',
      format: 'raw',
      isRaw: true,
      width: 64,
      height: 64,
      bitDepth: 16,
      sampleType: 'uint16',
      data: new Uint16Array(64 * 64),
      actualMin: 100,
      actualMax: 4000
    });
    await useAppStore.getState().applyRawConfig('left', {
      width: 64,
      height: 64,
      bitDepth: 16,
      endian: 'le'
    });
    expect(useAppStore.getState().left.minMax).toEqual({
      min: 100,
      max: 4000,
      sliderCeiling: 4095,
      isManualLocked: false
    });
  });

  it('10. links float16 + float32 pairs in compare mode but isolates uint16 + float32 pairs', async () => {
    const fp16Path = '/cmp/a_64x64_fp16.raw';
    const fp32Path = '/cmp/b_64x64_fp32.raw';
    const u16Path = '/cmp/c_64x64_16bit.raw';
    dirsByPath['/cmp'] = {
      dirPath: '/cmp',
      dirs: [],
      files: [makeEntry(fp16Path), makeEntry(fp32Path), makeEntry(u16Path)]
    };

    framesByKey[fp16Path] = makeFrame({
      filePath: fp16Path,
      fileName: 'a_64x64_fp16.raw',
      format: 'raw',
      isRaw: true,
      width: 64,
      height: 64,
      bitDepth: 16,
      sampleType: 'float16',
      data: new Float32Array(64 * 64),
      actualMin: -0.5,
      actualMax: 1.25
    });
    framesByKey[fp32Path] = makeFrame({
      filePath: fp32Path,
      fileName: 'b_64x64_fp32.raw',
      format: 'raw',
      isRaw: true,
      width: 64,
      height: 64,
      bitDepth: 32,
      sampleType: 'float32',
      data: new Float32Array(64 * 64),
      actualMin: 0.1,
      actualMax: 2.5
    });
    framesByKey[u16Path] = makeFrame({
      filePath: u16Path,
      fileName: 'c_64x64_16bit.raw',
      format: 'raw',
      isRaw: true,
      width: 64,
      height: 64,
      bitDepth: 16,
      sampleType: 'uint16',
      data: new Uint16Array(64 * 64),
      actualMin: 200,
      actualMax: 50000
    });

    useAppStore.getState().setViewMode('compare');
    await useAppStore.getState().loadFileOnSide('left', fp16Path);
    await useAppStore.getState().loadFileOnSide('right', fp32Path);

    // float16 + float32 linked union: [-0.5, 2.5]
    expect(useAppStore.getState().left.minMax.min).toBe(-0.5);
    expect(useAppStore.getState().left.minMax.max).toBe(2.5);
    expect(useAppStore.getState().right.minMax.min).toBe(-0.5);
    expect(useAppStore.getState().right.minMax.max).toBe(2.5);

    // Manual edit propagates across linked float pair
    useAppStore.getState().setMinMax('left', -0.25, 1.5);
    expect(useAppStore.getState().right.minMax.min).toBe(-0.25);
    expect(useAppStore.getState().right.minMax.max).toBe(1.5);

    // Loading uint16 on left while right is float32 must NOT link or crush [0, 1] by [200, 50000]
    await useAppStore.getState().loadFileOnSide('left', u16Path);
    expect(useAppStore.getState().left.minMax.min).toBe(200);
    expect(useAppStore.getState().left.minMax.max).toBe(50000);
    expect(useAppStore.getState().right.minMax.min).toBe(-0.25);
    expect(useAppStore.getState().right.minMax.max).toBe(1.5);

    useAppStore.getState().setMinMax('right', 0, 1);
    expect(useAppStore.getState().right.minMax.min).toBe(0);
    expect(useAppStore.getState().right.minMax.max).toBe(1);
    expect(useAppStore.getState().left.minMax.min).toBe(200);
    expect(useAppStore.getState().left.minMax.max).toBe(50000);
  });

  it('11. runs global sequence Min/Max scan for multi-frame float RAW sequences', async () => {
    const seqF32 = '/fseq/seq_32x32_fp32.raw';
    dirsByPath['/fseq'] = { dirPath: '/fseq', dirs: [], files: [makeEntry(seqF32)] };

    framesByKey[`${seqF32}#0`] = makeFrame({
      filePath: seqF32,
      fileName: 'seq_32x32_fp32.raw',
      format: 'raw',
      isRaw: true,
      width: 32,
      height: 32,
      bitDepth: 32,
      sampleType: 'float32',
      data: new Float32Array(32 * 32),
      actualMin: -0.2,
      actualMax: 0.8,
      frameIndex: 0,
      totalFrames: 3
    });
    framesByKey[`${seqF32}#1`] = makeFrame({
      filePath: seqF32,
      fileName: 'seq_32x32_fp32.raw',
      format: 'raw',
      isRaw: true,
      width: 32,
      height: 32,
      bitDepth: 32,
      sampleType: 'float32',
      data: new Float32Array(32 * 32),
      actualMin: 0.1,
      actualMax: 1.4,
      frameIndex: 1,
      totalFrames: 3
    });

    scanMock.mockResolvedValueOnce({ ok: true, min: -1.75, max: 3.25, totalFrames: 3 });

    await useAppStore.getState().loadFileOnSide('left', seqF32);
    expect(useAppStore.getState().left.minMax.min).toBe(-0.2);
    expect(useAppStore.getState().left.minMax.max).toBe(0.8);

    useAppStore.getState().setMinMaxScope('sequence');
    await Promise.resolve();
    await Promise.resolve();

    expect(scanMock).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().left.globalMinMax.status).toBe('ready');
    expect(useAppStore.getState().left.minMax.min).toBe(-1.75);
    expect(useAppStore.getState().left.minMax.max).toBe(3.25);

    await useAppStore.getState().setFrameIndex('left', 1);
    expect(useAppStore.getState().left.minMax.min).toBe(-1.75);
    expect(useAppStore.getState().left.minMax.max).toBe(3.25);
  });

  it('12. aligns multi-frame sequences with frameOffset, avoids boundary phase drift, and supports pinFrameOffset across files', async () => {
    // Pure helper verification
    expect(computeSyncedFrameTargets(10, 10, 0, 5)).toEqual({
      minCursor: -5,
      maxCursor: 9,
      clampedCursor: 0,
      leftIndex: 0,
      rightIndex: 5,
      leftClamped: false,
      rightClamped: false
    });
    expect(computeSyncedFrameTargets(10, 10, -5, 5)).toEqual({
      minCursor: -5,
      maxCursor: 9,
      clampedCursor: -5,
      leftIndex: 0,
      rightIndex: 0,
      leftClamped: true,
      rightClamped: false
    });
    expect(computeSyncedFrameTargets(10, 10, 7, 5)).toEqual({
      minCursor: -5,
      maxCursor: 9,
      clampedCursor: 7,
      leftIndex: 7,
      rightIndex: 9,
      leftClamped: false,
      rightClamped: true
    });
    expect(computeSyncedFrameTargets(10, 10, 0, -2)).toEqual({
      minCursor: 0,
      maxCursor: 11,
      clampedCursor: 0,
      leftIndex: 0,
      rightIndex: 0,
      leftClamped: false,
      rightClamped: true
    });

    const left1 = '/alignL/seq1.yuv';
    const left2 = '/alignL/seq2.yuv';
    const right1 = '/alignR/seq1.yuv';
    const right2 = '/alignR/seq2.yuv';

    dirsByPath['/alignL'] = {
      dirPath: '/alignL',
      dirs: [],
      files: [makeEntry(left1), makeEntry(left2)]
    };
    dirsByPath['/alignR'] = {
      dirPath: '/alignR',
      dirs: [],
      files: [makeEntry(right1), makeEntry(right2)]
    };

    for (let i = 0; i < 10; i++) {
      for (const p of [left1, left2, right1, right2]) {
        framesByKey[`${p}#${i}`] = makeFrame({
          filePath: p,
          frameIndex: i,
          totalFrames: 10
        });
      }
    }

    useAppStore.getState().setViewMode('compare');
    await useAppStore.getState().loadFileOnSide('left', left1);
    await useAppStore.getState().loadFileOnSide('right', right1);

    // Set frameOffset = +5 while Left is at 0 => Right shifts immediately to 5
    await useAppStore.getState().setFrameOffset(5);
    expect(useAppStore.getState().frameOffset).toBe(5);
    expect(useAppStore.getState().syncFrameCursor).toBe(0);
    expect(useAppStore.getState().left.frame?.frameIndex).toBe(0);
    expect(useAppStore.getState().right.frame?.frameIndex).toBe(5);

    // Step forward past Right's end (cursor = 7 => Left=7, Right=9 clamped), then step back 3 (cursor = 4 => Left=4, Right=9, no drift!)
    await useAppStore.getState().setSyncFrameCursor(7);
    expect(useAppStore.getState().left.frame?.frameIndex).toBe(7);
    expect(useAppStore.getState().right.frame?.frameIndex).toBe(9);

    await useAppStore.getState().stepFramesOrFiles(-3);
    expect(useAppStore.getState().syncFrameCursor).toBe(4);
    expect(useAppStore.getState().left.frame?.frameIndex).toBe(4);
    expect(useAppStore.getState().right.frame?.frameIndex).toBe(9);

    await useAppStore.getState().stepFramesOrFiles(-1);
    expect(useAppStore.getState().syncFrameCursor).toBe(3);
    expect(useAppStore.getState().left.frame?.frameIndex).toBe(3);
    expect(useAppStore.getState().right.frame?.frameIndex).toBe(8);

    // Negative offset = -2: from cursor=3 => Left=3, Right=1; at cursor=0 => Left=0, Right=0 (clamped)
    await useAppStore.getState().setFrameOffset(-2);
    expect(useAppStore.getState().left.frame?.frameIndex).toBe(3);
    expect(useAppStore.getState().right.frame?.frameIndex).toBe(1);

    await useAppStore.getState().setSyncFrameCursor(0);
    expect(useAppStore.getState().left.frame?.frameIndex).toBe(0);
    expect(useAppStore.getState().right.frame?.frameIndex).toBe(0);

    // Reverse mapping via setFrameIndex('right', 5) with offset=-2 => cursor = 5 - (-2) = 7 => Left=7, Right=5
    await useAppStore.getState().setFrameIndex('right', 5);
    expect(useAppStore.getState().syncFrameCursor).toBe(7);
    expect(useAppStore.getState().left.frame?.frameIndex).toBe(7);
    expect(useAppStore.getState().right.frame?.frameIndex).toBe(5);

    // pinFrameOffset = false (default): stepFiles resets frameOffset to 0
    await useAppStore.getState().stepFiles(1);
    expect(useAppStore.getState().left.filePath).toBe(left2);
    expect(useAppStore.getState().right.filePath).toBe(right2);
    expect(useAppStore.getState().frameOffset).toBe(0);
    expect(useAppStore.getState().syncFrameCursor).toBe(0);
    expect(useAppStore.getState().left.frame?.frameIndex).toBe(0);
    expect(useAppStore.getState().right.frame?.frameIndex).toBe(0);

    // pinFrameOffset = true: keeps frameOffset across stepFiles and loads right at Math.max(0, offset)
    await useAppStore.getState().setFrameOffset(4);
    useAppStore.getState().togglePinFrameOffset();
    expect(useAppStore.getState().pinFrameOffset).toBe(true);

    await useAppStore.getState().stepFiles(-1);
    expect(useAppStore.getState().left.filePath).toBe(left1);
    expect(useAppStore.getState().right.filePath).toBe(right1);
    expect(useAppStore.getState().frameOffset).toBe(4);
    expect(useAppStore.getState().syncFrameCursor).toBe(0);
    expect(useAppStore.getState().left.frame?.frameIndex).toBe(0);
    expect(useAppStore.getState().right.frame?.frameIndex).toBe(4);
  });

  it('13. initializes 10-bit video to full-range [0, 65535] locked, skips RAW global scan, preserves range across frame stepping, and stretches on Auto', async () => {
    const vid10L = '/vid/clip10_left.mp4';
    const vid10R = '/vid/clip10_right.mkv';
    dirsByPath['/vid'] = {
      dirPath: '/vid',
      dirs: [],
      files: [makeEntry(vid10L), makeEntry(vid10R)]
    };

    framesByKey[`${vid10L}#0`] = makeFrame({
      filePath: vid10L,
      fileName: 'clip10_left.mp4',
      format: 'mp4',
      isRaw: false,
      isVideo: true,
      videoCodec: 'hevc',
      videoFps: 24,
      bitDepth: 16,
      sampleType: 'uint16',
      channels: 3,
      colorModel: 'rgb',
      data: new Uint16Array(100 * 100 * 3),
      actualMin: 4000,
      actualMax: 42000,
      frameIndex: 0,
      totalFrames: 3
    });
    framesByKey[`${vid10L}#1`] = makeFrame({
      filePath: vid10L,
      fileName: 'clip10_left.mp4',
      format: 'mp4',
      isRaw: false,
      isVideo: true,
      videoCodec: 'hevc',
      videoFps: 24,
      bitDepth: 16,
      sampleType: 'uint16',
      channels: 3,
      colorModel: 'rgb',
      data: new Uint16Array(100 * 100 * 3),
      actualMin: 5000,
      actualMax: 50000,
      frameIndex: 1,
      totalFrames: 3
    });
    framesByKey[`${vid10R}#0`] = makeFrame({
      filePath: vid10R,
      fileName: 'clip10_right.mkv',
      format: 'mkv',
      isRaw: false,
      isVideo: true,
      videoCodec: 'hevc',
      videoFps: 24,
      bitDepth: 16,
      sampleType: 'uint16',
      channels: 3,
      colorModel: 'rgb',
      data: new Uint16Array(100 * 100 * 3),
      actualMin: 3500,
      actualMax: 39000,
      frameIndex: 0,
      totalFrames: 3
    });

    await useAppStore.getState().loadFileOnSide('left', vid10L);
    expect(useAppStore.getState().left.minMax).toEqual({
      min: 0,
      max: 65535,
      sliderCeiling: 65535,
      isManualLocked: true
    });
    expect(scanMock).not.toHaveBeenCalled();

    // Even if minMaxScope is switched to sequence, compressed video must never trigger RAW global scan
    useAppStore.getState().setMinMaxScope('sequence');
    await Promise.resolve();
    expect(scanMock).not.toHaveBeenCalled();
    expect(useAppStore.getState().left.globalMinMax.status).toBe('idle');

    // Frame stepping preserves nominal [0, 65535] full-range lock (no auto-contrast flicker)
    await useAppStore.getState().setFrameIndex('left', 1);
    expect(useAppStore.getState().left.frame?.frameIndex).toBe(1);
    expect(useAppStore.getState().left.minMax).toEqual({
      min: 0,
      max: 65535,
      sliderCeiling: 65535,
      isManualLocked: true
    });

    // Explicit Auto button stretches to current frame [actualMin, actualMax]
    useAppStore.getState().resetAutoMinMax('left');
    expect(useAppStore.getState().left.minMax).toEqual({
      min: 5000,
      max: 50000,
      sliderCeiling: 65535,
      isManualLocked: false
    });
    expect(scanMock).not.toHaveBeenCalled();

    // Compare mode with two 10-bit videos keeps [0, 65535] locked and links slider edits
    useAppStore.getState().setViewMode('compare');
    await useAppStore.getState().loadFileOnSide('right', vid10R);
    expect(useAppStore.getState().left.minMax).toEqual({
      min: 0,
      max: 65535,
      sliderCeiling: 65535,
      isManualLocked: true
    });
    expect(useAppStore.getState().right.minMax).toEqual({
      min: 0,
      max: 65535,
      sliderCeiling: 65535,
      isManualLocked: true
    });

    useAppStore.getState().setMinMax('left', 1000, 30000);
    expect(useAppStore.getState().right.minMax.min).toBe(1000);
    expect(useAppStore.getState().right.minMax.max).toBe(30000);
  });

  it('14. coalesces rapid concurrent frame scrubbing requests and skips intermediate frames', async () => {
    const scrubPath = '/vid/scrub.mp4';
    dirsByPath['/vid'] = { dirPath: '/vid', dirs: [], files: [makeEntry(scrubPath)] };

    for (let i = 0; i < 10; i++) {
      framesByKey[`${scrubPath}#${i}`] = makeFrame({
        filePath: scrubPath,
        fileName: 'scrub.mp4',
        format: 'mp4',
        isRaw: false,
        isVideo: true,
        videoCodec: 'h264',
        videoFps: 30,
        bitDepth: 8,
        sampleType: 'uint8',
        channels: 3,
        colorModel: 'rgb',
        data: new Uint8Array(100 * 100 * 3),
        actualMin: 0,
        actualMax: 255,
        frameIndex: i,
        totalFrames: 10
      });
    }

    await useAppStore.getState().loadFileOnSide('left', scrubPath);
    expect(useAppStore.getState().left.frame?.frameIndex).toBe(0);

    const requestedFrames: number[] = [];
    const resolvers = new Map<number, () => void>();

    setAppServices({
      decodeImageFile: vi.fn((filePath: string, _rawConfig: RawParseConfig, frameIndex = 0) => {
        requestedFrames.push(frameIndex);
        return new Promise((resolve) => {
          resolvers.set(frameIndex, () => {
            const frame = framesByKey[`${filePath}#${frameIndex}`];
            resolve({ ok: true as const, frame });
          });
        });
      })
    });

    const p1 = useAppStore.getState().setFrameIndex('left', 1);
    const p2 = useAppStore.getState().setFrameIndex('left', 2);
    const p3 = useAppStore.getState().setFrameIndex('left', 3);
    const p4 = useAppStore.getState().setFrameIndex('left', 4);
    const p5 = useAppStore.getState().setFrameIndex('left', 5);

    // Only frame 1 should be in-flight while 2..5 coalesce into pendingFrameRequest
    expect(requestedFrames).toEqual([1]);
    expect(useAppStore.getState().left.loading).toBe(true);

    // Complete frame 1; pump should skip 2, 3, 4 and immediately decode frame 5
    resolvers.get(1)!();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(requestedFrames).toEqual([1, 5]);
    expect(useAppStore.getState().left.loading).toBe(true);

    resolvers.get(5)!();
    await Promise.all([p1, p2, p3, p4, p5]);

    expect(requestedFrames).toEqual([1, 5]);
    expect(useAppStore.getState().left.frame?.frameIndex).toBe(5);
    expect(useAppStore.getState().left.loading).toBe(false);
  });

  it('15. aligns dual multi-frame videos with frameOffset across stepFramesOrFiles and setSyncFrameCursor', async () => {
    const vidL = '/vidL/a.mp4';
    const vidR = '/vidR/b.mov';
    dirsByPath['/vidL'] = { dirPath: '/vidL', dirs: [], files: [makeEntry(vidL)] };
    dirsByPath['/vidR'] = { dirPath: '/vidR', dirs: [], files: [makeEntry(vidR)] };

    for (let i = 0; i < 6; i++) {
      framesByKey[`${vidL}#${i}`] = makeFrame({
        filePath: vidL,
        fileName: 'a.mp4',
        format: 'mp4',
        isRaw: false,
        isVideo: true,
        videoCodec: 'h264',
        videoFps: 24,
        bitDepth: 8,
        sampleType: 'uint8',
        channels: 3,
        colorModel: 'rgb',
        data: new Uint8Array(100 * 100 * 3),
        actualMin: 0,
        actualMax: 255,
        frameIndex: i,
        totalFrames: 6
      });
      framesByKey[`${vidR}#${i}`] = makeFrame({
        filePath: vidR,
        fileName: 'b.mov',
        format: 'mov',
        isRaw: false,
        isVideo: true,
        videoCodec: 'prores',
        videoFps: 24,
        bitDepth: 8,
        sampleType: 'uint8',
        channels: 3,
        colorModel: 'rgb',
        data: new Uint8Array(100 * 100 * 3),
        actualMin: 0,
        actualMax: 255,
        frameIndex: i,
        totalFrames: 6
      });
    }

    useAppStore.getState().setViewMode('compare');
    await useAppStore.getState().loadFileOnSide('left', vidL);
    await useAppStore.getState().loadFileOnSide('right', vidR);

    await useAppStore.getState().setFrameOffset(2);
    expect(useAppStore.getState().syncFrameCursor).toBe(0);
    expect(useAppStore.getState().left.frame?.frameIndex).toBe(0);
    expect(useAppStore.getState().right.frame?.frameIndex).toBe(2);

    await useAppStore.getState().stepFramesOrFiles(1);
    expect(useAppStore.getState().syncFrameCursor).toBe(1);
    expect(useAppStore.getState().left.frame?.frameIndex).toBe(1);
    expect(useAppStore.getState().right.frame?.frameIndex).toBe(3);

    await useAppStore.getState().setSyncFrameCursor(4);
    expect(useAppStore.getState().syncFrameCursor).toBe(4);
    expect(useAppStore.getState().left.frame?.frameIndex).toBe(4);
    expect(useAppStore.getState().right.frame?.frameIndex).toBe(5);

    await useAppStore.getState().stepFramesOrFiles(-2);
    expect(useAppStore.getState().syncFrameCursor).toBe(2);
    expect(useAppStore.getState().left.frame?.frameIndex).toBe(2);
    expect(useAppStore.getState().right.frame?.frameIndex).toBe(4);
    expect(scanMock).not.toHaveBeenCalled();
  });

  it('16. manages sliderRangeMode defaults, 10-bit video ceiling->fit convergence, and ceiling preset switching', async () => {
    expect(useAppStore.getState().left.sliderRangeMode).toBe('fit');
    expect(useAppStore.getState().left.fitAnchorBounds).toBeNull();
    expect(useAppStore.getState().percentileClip).toBe(99.5);

    const png16 = '/range/img16.png';
    const vid10 = '/range/vid10.mp4';
    dirsByPath['/range'] = {
      dirPath: '/range',
      dirs: [],
      files: [makeEntry(png16), makeEntry(vid10)]
    };

    framesByKey[png16] = makeFrame({
      filePath: png16,
      fileName: 'img16.png',
      bitDepth: 16,
      actualMin: 200,
      actualMax: 1800
    });
    framesByKey[`${vid10}#0`] = makeFrame({
      filePath: vid10,
      fileName: 'vid10.mp4',
      format: 'mp4',
      isRaw: false,
      isVideo: true,
      bitDepth: 16,
      sampleType: 'uint16',
      actualMin: 4000,
      actualMax: 42000,
      frameIndex: 0,
      totalFrames: 2
    });

    // 16-bit PNG starts in 'fit' mode
    await useAppStore.getState().loadFileOnSide('left', png16);
    expect(useAppStore.getState().left.sliderRangeMode).toBe('fit');
    expect(useAppStore.getState().left.fitAnchorBounds).toBeNull();

    // Switching to ceiling preset 65535 sets mode='ceiling' and locks minMax; switching back to 'fit' keeps [200, 1800]
    useAppStore.getState().setSliderRangeMode('left', 65535);
    expect(useAppStore.getState().left.sliderRangeMode).toBe('ceiling');
    expect(useAppStore.getState().left.minMax.sliderCeiling).toBe(65535);
    expect(useAppStore.getState().left.minMax.isManualLocked).toBe(true);

    useAppStore.getState().setMinMax('left', 0, 65535);
    useAppStore.getState().setSliderRangeMode('left', 'fit');
    expect(useAppStore.getState().left.sliderRangeMode).toBe('fit');
    expect(useAppStore.getState().left.minMax.min).toBe(200);
    expect(useAppStore.getState().left.minMax.max).toBe(1800);
    expect(useAppStore.getState().left.minMax.isManualLocked).toBe(true);

    // 10-bit video initializes to 'ceiling' [0, 65535] locked
    await useAppStore.getState().loadFileOnSide('left', vid10);
    expect(useAppStore.getState().left.sliderRangeMode).toBe('ceiling');
    expect(useAppStore.getState().left.minMax).toEqual({
      min: 0,
      max: 65535,
      sliderCeiling: 65535,
      isManualLocked: true
    });

    // Switching 10-bit video from 'ceiling' to 'fit' converges minMax to frame [4000, 42000] while preserving lock
    useAppStore.getState().setSliderRangeMode('left', 'fit');
    expect(useAppStore.getState().left.sliderRangeMode).toBe('fit');
    expect(useAppStore.getState().left.fitAnchorBounds).toBeNull();
    expect(useAppStore.getState().left.minMax).toEqual({
      min: 4000,
      max: 42000,
      sliderCeiling: 65535,
      isManualLocked: true
    });
  });

  it('17. applies percentileClip Min/Max for single & linked compare, preserves across frame step, and clears on resetAutoMinMax', async () => {
    const seqL = '/pct/left_100x100_16bit.raw';
    const seqR = '/pct/right_100x100_16bit.raw';
    dirsByPath['/pct'] = {
      dirPath: '/pct',
      dirs: [],
      files: [makeEntry(seqL), makeEntry(seqR)]
    };

    const dataL0 = new Uint16Array(10000);
    for (let i = 0; i < 10000; i++) dataL0[i] = 1000 + (i % 501); // [1000, 1500]
    dataL0[0] = 0;
    dataL0[9999] = 65535;

    const dataL1 = new Uint16Array(10000);
    for (let i = 0; i < 10000; i++) dataL1[i] = 2000 + (i % 501);

    const dataR0 = new Uint16Array(10000);
    for (let i = 0; i < 10000; i++) dataR0[i] = 800 + (i % 1201); // [800, 2000]
    dataR0[0] = 0;
    dataR0[9999] = 65535;

    framesByKey[`${seqL}#0`] = makeFrame({
      filePath: seqL,
      fileName: 'left_100x100_16bit.raw',
      format: 'raw',
      isRaw: true,
      width: 100,
      height: 100,
      bitDepth: 16,
      data: dataL0,
      actualMin: 0,
      actualMax: 65535,
      frameIndex: 0,
      totalFrames: 2
    });
    framesByKey[`${seqL}#1`] = makeFrame({
      filePath: seqL,
      fileName: 'left_100x100_16bit.raw',
      format: 'raw',
      isRaw: true,
      width: 100,
      height: 100,
      bitDepth: 16,
      data: dataL1,
      actualMin: 2000,
      actualMax: 2500,
      frameIndex: 1,
      totalFrames: 2
    });
    framesByKey[`${seqR}#0`] = makeFrame({
      filePath: seqR,
      fileName: 'right_100x100_16bit.raw',
      format: 'raw',
      isRaw: true,
      width: 100,
      height: 100,
      bitDepth: 16,
      data: dataR0,
      actualMin: 0,
      actualMax: 65535,
      frameIndex: 0,
      totalFrames: 1
    });

    await useAppStore.getState().loadFileOnSide('left', seqL);

    // Update percentileClip with clamping & apply single-side percentile
    useAppStore.getState().setPercentileClip(105);
    expect(useAppStore.getState().percentileClip).toBe(100);
    useAppStore.getState().setPercentileClip(99.5);
    expect(useAppStore.getState().percentileClip).toBe(99.5);

    useAppStore.getState().applyPercentileMinMax('left');
    const leftAfterPct = useAppStore.getState().left;
    expect(leftAfterPct.minMax.min).toBeGreaterThanOrEqual(1000);
    expect(leftAfterPct.minMax.max).toBeLessThanOrEqual(1500);
    expect(leftAfterPct.minMax.isManualLocked).toBe(true);
    expect(leftAfterPct.sliderRangeMode).toBe('fit');
    expect(leftAfterPct.fitAnchorBounds).toEqual({
      min: leftAfterPct.minMax.min,
      max: leftAfterPct.minMax.max
    });

    // Intra-file frame switch preserves locked percentile minMax & fitAnchorBounds
    await useAppStore.getState().setFrameIndex('left', 1);
    expect(useAppStore.getState().left.frame?.frameIndex).toBe(1);
    expect(useAppStore.getState().left.fitAnchorBounds).toEqual({
      min: leftAfterPct.minMax.min,
      max: leftAfterPct.minMax.max
    });

    // Switch back to frame 0, then resetAutoMinMax clears fitAnchorBounds
    await useAppStore.getState().setFrameIndex('left', 0);
    useAppStore.getState().resetAutoMinMax('left');
    expect(useAppStore.getState().left.fitAnchorBounds).toBeNull();
    expect(useAppStore.getState().left.sliderRangeMode).toBe('fit');
    expect(useAppStore.getState().left.minMax.isManualLocked).toBe(false);
    expect(useAppStore.getState().left.minMax.min).toBe(0);
    expect(useAppStore.getState().left.minMax.max).toBe(65535);

    // Compare mode linked percentile union
    useAppStore.getState().setViewMode('compare');
    await useAppStore.getState().loadFileOnSide('right', seqR);

    useAppStore.getState().applyPercentileMinMax(undefined, 99.0);
    expect(useAppStore.getState().percentileClip).toBe(99);
    const cmpLeft = useAppStore.getState().left;
    const cmpRight = useAppStore.getState().right;
    expect(cmpLeft.minMax.min).toBeGreaterThanOrEqual(800);
    expect(cmpLeft.minMax.max).toBeLessThanOrEqual(2000);
    expect(cmpLeft.minMax).toEqual(cmpRight.minMax);
    expect(cmpLeft.sliderRangeMode).toBe('fit');
    expect(cmpRight.sliderRangeMode).toBe('fit');
    expect(cmpLeft.fitAnchorBounds).toEqual({
      min: cmpLeft.minMax.min,
      max: cmpLeft.minMax.max
    });
    expect(cmpRight.fitAnchorBounds).toEqual(cmpLeft.fitAnchorBounds);

    // Unlink, switch right to ceiling, then re-link syncs sliderRangeMode & fitAnchorBounds from locked left
    useAppStore.getState().toggleLinkMinMax();
    useAppStore.getState().setSliderCeiling('right', 4095);
    expect(useAppStore.getState().right.sliderRangeMode).toBe('ceiling');
    expect(useAppStore.getState().right.fitAnchorBounds).toBeNull();

    useAppStore.getState().toggleLinkMinMax();
    expect(useAppStore.getState().right.sliderRangeMode).toBe('fit');
    expect(useAppStore.getState().right.fitAnchorBounds).toEqual(cmpLeft.fitAnchorBounds);

    // resetStore resets percentileClip back to 99.5
    useAppStore.getState().resetStore();
    expect(useAppStore.getState().percentileClip).toBe(99.5);
  });
});
