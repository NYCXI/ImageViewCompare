import { describe, expect, it } from 'vitest';
import type { DecodedImageFrame, SampleType } from '../src/shared/types';
import {
  sampleExactPixel,
  sampleImageInterpolated
} from '../src/renderer/engine/interpolation';
import {
  computeTargetSize,
  inspectPixelAtClientOffset
} from '../src/renderer/engine/pixelInspector';

function makeFrame8(
  width: number,
  height: number,
  channels: 1 | 3 | 4,
  values: number[]
): DecodedImageFrame {
  const colorModel = channels === 1 ? 'gray' : channels === 3 ? 'rgb' : 'rgba';
  let actualMin = 255;
  let actualMax = 0;
  for (let i = 0; i < width * height; i++) {
    const colorCount = channels === 4 ? 3 : channels;
    for (let c = 0; c < colorCount; c++) {
      const v = values[i * channels + c];
      if (v < actualMin) actualMin = v;
      if (v > actualMax) actualMax = v;
    }
  }
  return {
    filePath: '/test/8bit.png',
    fileName: '8bit.png',
    format: 'png',
    isRaw: false,
    width,
    height,
    channels,
    colorModel,
    bitDepth: 8,
    data: new Uint8Array(values),
    actualMin,
    actualMax,
    frameIndex: 0,
    totalFrames: 1
  };
}

function makeFrame16(
  width: number,
  height: number,
  channels: 1 | 3 | 4,
  values: number[]
): DecodedImageFrame {
  const colorModel = channels === 1 ? 'gray' : channels === 3 ? 'rgb' : 'rgba';
  let actualMin = 65535;
  let actualMax = 0;
  for (let i = 0; i < width * height; i++) {
    const colorCount = channels === 4 ? 3 : channels;
    for (let c = 0; c < colorCount; c++) {
      const v = values[i * channels + c];
      if (v < actualMin) actualMin = v;
      if (v > actualMax) actualMax = v;
    }
  }
  return {
    filePath: '/test/16bit.raw',
    fileName: '16bit.raw',
    format: 'raw',
    isRaw: true,
    width,
    height,
    channels,
    colorModel,
    bitDepth: 16,
    data: new Uint16Array(values),
    actualMin,
    actualMax,
    frameIndex: 0,
    totalFrames: 1
  };
}

function makeFrameFloat(
  width: number,
  height: number,
  channels: 1 | 3 | 4,
  values: number[],
  sampleType: Extract<SampleType, 'float16' | 'float32'> = 'float32'
): DecodedImageFrame {
  const colorModel = channels === 1 ? 'gray' : channels === 3 ? 'rgb' : 'rgba';
  let actualMin = Infinity;
  let actualMax = -Infinity;
  for (let i = 0; i < width * height; i++) {
    const colorCount = channels === 4 ? 3 : channels;
    for (let c = 0; c < colorCount; c++) {
      const v = values[i * channels + c];
      if (Number.isFinite(v)) {
        if (v < actualMin) actualMin = v;
        if (v > actualMax) actualMax = v;
      }
    }
  }
  if (!Number.isFinite(actualMin)) {
    actualMin = 0;
    actualMax = 1;
  }
  return {
    filePath: `/test/${sampleType}.raw`,
    fileName: `${sampleType}.raw`,
    format: 'raw',
    isRaw: true,
    width,
    height,
    channels,
    colorModel,
    bitDepth: sampleType === 'float16' ? 16 : 32,
    sampleType,
    data: new Float32Array(values),
    actualMin,
    actualMax,
    frameIndex: 0,
    totalFrames: 1
  };
}

describe('sampleExactPixel & sampleImageInterpolated', () => {
  it('preserves exact pixel centers for nearest, bilinear, and bicubic on 16-bit Uint16Array', () => {
    const grid = [
      1000, 2000, 3000, 4000,
      5000, 12000, 24000, 36000,
      40000, 45000, 50000, 55000,
      60000, 61000, 62000, 65535
    ];
    const frame = makeFrame16(4, 4, 1, grid);

    for (let iy = 0; iy < 4; iy++) {
      for (let ix = 0; ix < 4; ix++) {
        const expected = grid[iy * 4 + ix];
        const u = (ix + 0.5) / 4;
        const v = (iy + 0.5) / 4;

        expect(sampleExactPixel(frame, ix, iy)).toEqual({
          values: [expected],
          luma: expected
        });
        expect(sampleImageInterpolated(frame, u, v, 'nearest')[0]).toBe(expected);
        expect(sampleImageInterpolated(frame, u, v, 'bilinear')[0]).toBeCloseTo(expected, 6);
        expect(sampleImageInterpolated(frame, u, v, 'bicubic')[0]).toBeCloseTo(expected, 6);
        expect(sampleImageInterpolated(frame, u, v, 'box', { fw: 1, fh: 1 })[0]).toBeCloseTo(
          expected,
          6
        );
      }
    }
  });

  it('preserves exact pixel centers and computes Rec.601 luma for 8-bit RGB/RGBA', () => {
    const rgb = [
      10, 20, 30,
      100, 150, 200,
      40, 80, 120,
      250, 10, 5
    ];
    const frame = makeFrame8(2, 2, 3, rgb);
    const exact = sampleExactPixel(frame, 1, 0);
    expect(exact.values).toEqual([100, 150, 200]);
    expect(exact.luma).toBeCloseTo(0.299 * 100 + 0.587 * 150 + 0.114 * 200, 6);

    // Out-of-bounds clamping in sampleExactPixel
    expect(sampleExactPixel(frame, -5, -1).values).toEqual([10, 20, 30]);
    expect(sampleExactPixel(frame, 99, 99).values).toEqual([250, 10, 5]);

    // Bilinear midpoint at exact center of 2x2 (u=0.5, v=0.5)
    const mid = sampleImageInterpolated(frame, 0.5, 0.5, 'bilinear');
    expect(mid[0]).toBeCloseTo((10 + 100 + 40 + 250) / 4, 6);
    expect(mid[1]).toBeCloseTo((20 + 150 + 80 + 10) / 4, 6);
    expect(mid[2]).toBeCloseTo((30 + 200 + 120 + 5) / 4, 6);
  });

  it('computes exact analytical box downscale mean (4x4 -> 2x2) on 16-bit and 8-bit images', () => {
    const data16 = [
      1000, 2000, 3000, 4000,
      5000, 6000, 7000, 8000,
      9000, 10000, 11000, 12000,
      13000, 14000, 15000, 16000
    ];
    const frame16 = makeFrame16(4, 4, 1, data16);

    // Target 2x2 pixel centers: (0.25, 0.25), (0.75, 0.25), (0.25, 0.75), (0.75, 0.75) with footprint 2x2
    expect(
      sampleImageInterpolated(frame16, 0.25, 0.25, 'box', { fw: 2, fh: 2 })[0]
    ).toBeCloseTo((1000 + 2000 + 5000 + 6000) / 4, 6);
    expect(
      sampleImageInterpolated(frame16, 0.75, 0.25, 'box', { fw: 2, fh: 2 })[0]
    ).toBeCloseTo((3000 + 4000 + 7000 + 8000) / 4, 6);
    expect(
      sampleImageInterpolated(frame16, 0.25, 0.75, 'box', { fw: 2, fh: 2 })[0]
    ).toBeCloseTo((9000 + 10000 + 13000 + 14000) / 4, 6);
    expect(
      sampleImageInterpolated(frame16, 0.75, 0.75, 'box', { fw: 2, fh: 2 })[0]
    ).toBeCloseTo((11000 + 12000 + 15000 + 16000) / 4, 6);

    // Upscale box (fw < 1, fh < 1) inside one pixel and straddling boundary
    const frame8 = makeFrame8(2, 1, 1, [100, 200]);
    expect(sampleImageInterpolated(frame8, 0.2, 0.5, 'box', { fw: 0.2, fh: 0.5 })[0]).toBeCloseTo(
      100,
      6
    );
    expect(sampleImageInterpolated(frame8, 0.5, 0.5, 'box', { fw: 0.4, fh: 0.5 })[0]).toBeCloseTo(
      150,
      6
    );
  });

  it('reproduces linear gradients accurately with bicubic and clamps overshoot to bit depth bounds', () => {
    // 6x6 smooth linear ramp in 16-bit: f(x, y) = 1000 * x + 2000 * y + 5000
    const ramp: number[] = [];
    for (let y = 0; y < 6; y++) {
      for (let x = 0; x < 6; x++) {
        ramp.push(1000 * x + 2000 * y + 5000);
      }
    }
    const rampFrame = makeFrame16(6, 6, 1, ramp);

    // Interior point (sx = 2.35, sy = 2.75) -> u = (2.35 + 0.5)/6, v = (2.75 + 0.5)/6
    const u = 2.85 / 6;
    const v = 3.25 / 6;
    const expected = 1000 * 2.35 + 2000 * 2.75 + 5000;
    expect(sampleImageInterpolated(rampFrame, u, v, 'bicubic')[0]).toBeCloseTo(expected, 4);

    // Sharp step edge: Catmull-Rom overshoots below 0 and above 255 -> must clamp to [0, 255]
    const step8 = makeFrame8(6, 1, 1, [0, 0, 255, 255, 0, 0]);
    // Sample near step edge between index 1 (0) and 2 (255), slightly left of 1 -> negative lobe
    const under = sampleImageInterpolated(step8, (1.25 + 0.5) / 6, 0.5, 'bicubic')[0];
    // Sample between index 2 (255) and 3 (255) -> positive overshoot > 255 without clamp
    const over = sampleImageInterpolated(step8, (2.5 + 0.5) / 6, 0.5, 'bicubic')[0];
    expect(under).toBeGreaterThanOrEqual(0);
    expect(under).toBeLessThanOrEqual(255);
    expect(over).toBe(255);

    // Same clamping check for 16-bit max 65535
    const step16 = makeFrame16(6, 1, 1, [0, 0, 65535, 65535, 0, 0]);
    const over16 = sampleImageInterpolated(step16, (2.5 + 0.5) / 6, 0.5, 'bicubic')[0];
    expect(over16).toBe(65535);
  });
});

describe('computeTargetSize & inspectPixelAtClientOffset', () => {
  it('inspects pixels accurately in single mode with zoom and pan', () => {
    const left = makeFrame8(4, 4, 1, [
      10, 20, 30, 40,
      50, 60, 70, 80,
      90, 100, 110, 120,
      130, 140, 150, 160
    ]);

    expect(computeTargetSize('single', left, null)).toEqual({ width: 4, height: 4 });

    // Canvas 200x100, zoom=10, pan=(5, -5)
    // Image top-left is at cx = 100 + 5 - 20 = 85, cy = 50 - 5 - 20 = 25
    // Pixel (2, 1) spans cx in [105, 115), cy in [35, 45)
    const res = inspectPixelAtClientOffset({
      offsetX: 110,
      offsetY: 40,
      canvasWidth: 200,
      canvasHeight: 100,
      viewMode: 'single',
      compareLayout: 'side-by-side',
      curtainSplit: 0.5,
      interpolation: 'bilinear',
      zoom: 10,
      panX: 5,
      panY: -5,
      leftFrame: left,
      rightFrame: null
    });

    expect(res).not.toBeNull();
    expect(res!.targetCoord).toEqual({ x: 2, y: 1 });
    expect(res!.activeSide).toBe('left');
    expect(res!.left!.isUpscaled).toBe(false);
    expect(res!.left!.nativeCoord).toEqual({ x: 2, y: 1 });
    expect(res!.left!.nativeValues).toEqual([70]);
    expect(res!.right).toBeNull();
    expect(res!.diffLuma).toBeNull();

    // Outside image bounds returns null
    const outside = inspectPixelAtClientOffset({
      offsetX: 10,
      offsetY: 10,
      canvasWidth: 200,
      canvasHeight: 100,
      viewMode: 'single',
      compareLayout: 'side-by-side',
      curtainSplit: 0.5,
      interpolation: 'nearest',
      zoom: 10,
      panX: 5,
      panY: -5,
      leftFrame: left,
      rightFrame: null
    });
    expect(outside).toBeNull();
  });

  it('inspects both halves identically in side-by-side mode and handles curtain split', () => {
    const left = makeFrame16(4, 4, 1, Array.from({ length: 16 }, (_, i) => (i + 1) * 100));
    const right = makeFrame16(4, 4, 1, Array.from({ length: 16 }, (_, i) => (i + 1) * 150));

    // Side-by-side on 201x100 canvas -> halfCssW = 100, right half vw = 101
    // Zoom = 10, pan = (0, 0). Image is 40x40 centered in each sub-viewport.
    // Left half center is (50, 50) -> pixel (2, 2) is at cx in [50, 60), cy in [50, 60)
    const leftHit = inspectPixelAtClientOffset({
      offsetX: 55,
      offsetY: 55,
      canvasWidth: 201,
      canvasHeight: 100,
      viewMode: 'compare',
      compareLayout: 'side-by-side',
      curtainSplit: 0.5,
      interpolation: 'nearest',
      zoom: 10,
      panX: 0,
      panY: 0,
      leftFrame: left,
      rightFrame: right
    });

    expect(leftHit).not.toBeNull();
    expect(leftHit!.activeSide).toBe('left');
    expect(leftHit!.targetCoord).toEqual({ x: 2, y: 2 });
    expect(leftHit!.left!.alignedValues).toEqual([1100]);
    expect(leftHit!.right!.alignedValues).toEqual([1650]);
    expect(leftHit!.diffLuma).toBe(550);
    expect(leftHit!.diffValues).toEqual([550]);

    // Right half center: offsetX = 100 + 101/2 = 150.5 -> cx = 50.5 -> pixel (2, 2)
    const rightHit = inspectPixelAtClientOffset({
      offsetX: 155,
      offsetY: 55,
      canvasWidth: 201,
      canvasHeight: 100,
      viewMode: 'compare',
      compareLayout: 'side-by-side',
      curtainSplit: 0.5,
      interpolation: 'nearest',
      zoom: 10,
      panX: 0,
      panY: 0,
      leftFrame: left,
      rightFrame: right
    });

    expect(rightHit).not.toBeNull();
    expect(rightHit!.activeSide).toBe('right');
    expect(rightHit!.targetCoord).toEqual({ x: 2, y: 2 });
    expect(rightHit!.diffLuma).toBe(550);

    // Curtain mode with split at 0.45 on 200x100 canvas -> splitX = 90
    // Image spans [80, 120) x [30, 70): pixel x=0 is [80, 90), pixel x=1 is [90, 100)
    const curtainLeft = inspectPixelAtClientOffset({
      offsetX: 85,
      offsetY: 55,
      canvasWidth: 200,
      canvasHeight: 100,
      viewMode: 'compare',
      compareLayout: 'curtain',
      curtainSplit: 0.45,
      interpolation: 'nearest',
      zoom: 10,
      panX: 0,
      panY: 0,
      leftFrame: left,
      rightFrame: right
    });
    expect(curtainLeft).not.toBeNull();
    expect(curtainLeft!.activeSide).toBe('left');
    expect(curtainLeft!.targetCoord).toEqual({ x: 0, y: 2 });

    const curtainRight = inspectPixelAtClientOffset({
      offsetX: 95,
      offsetY: 55,
      canvasWidth: 200,
      canvasHeight: 100,
      viewMode: 'compare',
      compareLayout: 'curtain',
      curtainSplit: 0.45,
      interpolation: 'nearest',
      zoom: 10,
      panX: 0,
      panY: 0,
      leftFrame: left,
      rightFrame: right
    });
    expect(curtainRight).not.toBeNull();
    expect(curtainRight!.activeSide).toBe('right');
    expect(curtainRight!.targetCoord).toEqual({ x: 1, y: 2 });
  });

  it('reports nativeCoord/nativeValues and interpolated alignedValues for mismatched-resolution upscaled compare mode', () => {
    // Left is 2x2 16-bit grayscale, Right is 4x4 16-bit RGB
    const left = makeFrame16(2, 2, 1, [
      1000, 3000,
      5000, 7000
    ]);
    const rightPixels: number[] = [];
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 4; x++) {
        rightPixels.push(2000, 2000, 2000);
      }
    }
    const right = makeFrame16(4, 4, 3, rightPixels);

    expect(computeTargetSize('compare', left, right)).toEqual({ width: 4, height: 4 });

    // 400x400 canvas, curtain, zoom=10, pan=0 -> image spans [180, 220) x [180, 220)
    // Inspect target pixel (1, 1) -> center at cx = 195, cy = 195
    // On 4x4 target, u = 1.5 / 4 = 0.375, v = 1.5 / 4 = 0.375
    // On 2x2 left:
    //   nativeCoord: floor(0.375 * 2) = 0 -> (0, 0), nativeValues = [1000]
    //   bilinear: sx = 0.375 * 2 - 0.5 = 0.25, sy = 0.25
    //   bilinear value = 0.75*0.75*1000 + 0.25*0.75*3000 + 0.75*0.25*5000 + 0.25*0.25*7000
    //                  = 562.5 + 562.5 + 937.5 + 437.5 = 2500
    const res = inspectPixelAtClientOffset({
      offsetX: 195,
      offsetY: 195,
      canvasWidth: 400,
      canvasHeight: 400,
      viewMode: 'compare',
      compareLayout: 'curtain',
      curtainSplit: 0.5,
      interpolation: 'bilinear',
      zoom: 10,
      panX: 0,
      panY: 0,
      leftFrame: left,
      rightFrame: right
    });

    expect(res).not.toBeNull();
    expect(res!.targetCoord).toEqual({ x: 1, y: 1 });
    expect(res!.left!.isUpscaled).toBe(true);
    expect(res!.left!.nativeCoord).toEqual({ x: 0, y: 0 });
    expect(res!.left!.nativeValues).toEqual([1000]);
    expect(res!.left!.alignedValues[0]).toBeCloseTo(2500, 6);
    expect(res!.left!.alignedLuma).toBeCloseTo(2500, 6);

    expect(res!.right!.isUpscaled).toBe(false);
    expect(res!.right!.nativeCoord).toEqual({ x: 1, y: 1 });
    expect(res!.right!.alignedValues).toEqual([2000, 2000, 2000]);
    expect(res!.right!.alignedLuma).toBeCloseTo(2000, 6);

    expect(res!.diffLuma).toBeCloseTo(-500, 6);
    expect(res!.diffValues).toEqual([-500, -500, -500]);
  });
});

describe('Float32Array float frames (float32 & float16)', () => {
  it('preserves negative range [-1.0, 1.0] and unclamped bicubic overshoot including HDR > 65535', () => {
    const negFrame = makeFrameFloat(2, 2, 1, [-1.0, -0.25, 0.5, 1.0]);

    expect(sampleExactPixel(negFrame, 0, 0)).toEqual({ values: [-1.0], luma: -1.0 });
    expect(sampleImageInterpolated(negFrame, 0.25, 0.25, 'nearest')[0]).toBe(-1.0);
    expect(sampleImageInterpolated(negFrame, 0.5, 0.5, 'bilinear')[0]).toBeCloseTo(
      (-1.0 + -0.25 + 0.5 + 1.0) / 4,
      6
    );
    expect(sampleImageInterpolated(negFrame, 0.5, 0.5, 'box', { fw: 2, fh: 2 })[0]).toBeCloseTo(
      (-1.0 + -0.25 + 0.5 + 1.0) / 4,
      6
    );

    // Sharp step in [-1.0, 1.0]: bicubic must allow negative values and negative overshoot below -1.0
    const negStep = makeFrameFloat(6, 1, 1, [-1.0, -1.0, 1.0, 1.0, -1.0, -1.0]);
    const negUnder = sampleImageInterpolated(negStep, (0.5 + 0.5) / 6, 0.5, 'bicubic')[0];
    expect(negUnder).toBeCloseTo(-1.125, 6);
    expect(negUnder).toBeLessThan(-1.0);

    // Sub-zero overshoot from [0, 1] step must not be clamped to 0 for floats
    const zeroOneStep = makeFrameFloat(6, 1, 1, [0.0, 0.0, 1.0, 1.0, 0.0, 0.0]);
    const subZero = sampleImageInterpolated(zeroOneStep, (0.5 + 0.5) / 6, 0.5, 'bicubic')[0];
    expect(subZero).toBeCloseTo(-0.0625, 6);
    expect(subZero).toBeLessThan(0.0);

    // HDR values > 65535: bicubic must NOT clamp to 65535
    const hdrStep = makeFrameFloat(6, 1, 1, [0, 0, 100000, 100000, 0, 0]);
    const hdrOver = sampleImageInterpolated(hdrStep, (2.5 + 0.5) / 6, 0.5, 'bicubic')[0];
    expect(hdrOver).toBeGreaterThan(100000);
  });

  it('interpolates sub-unit range [0.0, 1.0] cleanly and reports float metadata in pixelInspector', () => {
    const left = makeFrameFloat(2, 2, 1, [0.1, 0.3, 0.5, 0.7], 'float32');
    const right = makeFrameFloat(
      4,
      4,
      3,
      Array.from({ length: 16 * 3 }, () => 0.25),
      'float16'
    );

    const res = inspectPixelAtClientOffset({
      offsetX: 195,
      offsetY: 195,
      canvasWidth: 400,
      canvasHeight: 400,
      viewMode: 'compare',
      compareLayout: 'curtain',
      curtainSplit: 0.5,
      interpolation: 'bilinear',
      zoom: 10,
      panX: 0,
      panY: 0,
      leftFrame: left,
      rightFrame: right
    });

    expect(res).not.toBeNull();
    expect(res!.left!.bitDepth).toBe(32);
    expect(res!.left!.sampleType).toBe('float32');
    expect(res!.left!.nativeValues[0]).toBeCloseTo(0.1, 6);
    expect(res!.left!.alignedValues[0]).toBeCloseTo(0.25, 6);

    expect(res!.right!.bitDepth).toBe(16);
    expect(res!.right!.sampleType).toBe('float16');
    expect(res!.right!.alignedValues).toEqual([0.25, 0.25, 0.25]);
    expect(res!.diffLuma).toBeCloseTo(0, 6);
  });

  it('returns exact NaN and Inf via sampleExactPixel and nearest, while sanitizing neighbors in bilinear/bicubic/box', () => {
    // 2x2 grid where top-right is NaN, bottom-left is +Infinity, actualMin = -0.5
    const frame = makeFrameFloat(2, 2, 1, [-0.5, Number.NaN, Number.POSITIVE_INFINITY, 0.5]);
    expect(frame.actualMin).toBe(-0.5);

    const exactNan = sampleExactPixel(frame, 1, 0);
    expect(Number.isNaN(exactNan.values[0])).toBe(true);
    expect(Number.isNaN(exactNan.luma)).toBe(true);

    const exactInf = sampleExactPixel(frame, 0, 1);
    expect(exactInf.values[0]).toBe(Number.POSITIVE_INFINITY);

    const nearestNan = sampleImageInterpolated(frame, 0.75, 0.25, 'nearest');
    expect(Number.isNaN(nearestNan[0])).toBe(true);

    // Non-finite texels sanitize to actualMin (-0.5) under bilinear, bicubic, and box:
    // sanitized 2x2 is [-0.5, -0.5, -0.5, 0.5], mean = (-0.5 - 0.5 - 0.5 + 0.5) / 4 = -0.25
    const bilinearMid = sampleImageInterpolated(frame, 0.5, 0.5, 'bilinear')[0];
    expect(Number.isFinite(bilinearMid)).toBe(true);
    expect(bilinearMid).toBeCloseTo(-0.25, 6);

    const boxMean = sampleImageInterpolated(frame, 0.5, 0.5, 'box', { fw: 2, fh: 2 })[0];
    expect(Number.isFinite(boxMean)).toBe(true);
    expect(boxMean).toBeCloseTo(-0.25, 6);

    const bicubicMid = sampleImageInterpolated(frame, 0.5, 0.5, 'bicubic')[0];
    expect(Number.isFinite(bicubicMid)).toBe(true);
    expect(bicubicMid).toBeCloseTo(-0.25, 6);
  });
});
