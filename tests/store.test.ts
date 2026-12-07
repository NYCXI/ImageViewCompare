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
  chooseCeiling,
  normalizeAutoRange,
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
});
