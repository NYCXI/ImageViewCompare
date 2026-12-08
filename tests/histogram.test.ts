import { describe, expect, it } from 'vitest';
import type { DecodedImageFrame } from '@shared/types';
import {
  clampPercentileValue,
  computeAdaptiveTrackBounds,
  computePercentileRange,
  computeTrackHistogram,
  computeWheelStep
} from '@renderer/engine/histogram';

function makeFrame(overrides: Partial<DecodedImageFrame>): DecodedImageFrame {
  const width = overrides.width ?? 100;
  const height = overrides.height ?? 100;
  const channels = overrides.channels ?? 1;
  const bitDepth = overrides.bitDepth ?? 16;
  const data =
    overrides.data ??
    (bitDepth === 32
      ? new Float32Array(width * height * channels)
      : bitDepth === 8
        ? new Uint8Array(width * height * channels)
        : new Uint16Array(width * height * channels));

  return {
    filePath: '/test/sample.raw',
    fileName: 'sample.raw',
    format: 'raw',
    isRaw: true,
    width,
    height,
    channels,
    colorModel: channels === 1 ? 'gray' : channels === 4 ? 'rgba' : 'rgb',
    bitDepth,
    data,
    actualMin: 0,
    actualMax: 65535,
    frameIndex: 0,
    totalFrames: 1,
    ...overrides
  };
}

describe('histogram & percentile engine', () => {
  it('clamps and rounds percentile values cleanly', () => {
    expect(clampPercentileValue(Number.NaN)).toBe(99.5);
    expect(clampPercentileValue(Number.POSITIVE_INFINITY)).toBe(99.5);
    expect(clampPercentileValue(Number.NEGATIVE_INFINITY)).toBe(99.5);
    expect(clampPercentileValue(-10)).toBe(1);
    expect(clampPercentileValue(0.5)).toBe(1);
    expect(clampPercentileValue(1)).toBe(1);
    expect(clampPercentileValue(105)).toBe(100);
    expect(clampPercentileValue(100)).toBe(100);
    expect(clampPercentileValue(99.1236)).toBe(99.124);
    expect(clampPercentileValue(99.5)).toBe(99.5);
  });

  it('trims 16-bit dead/hot outlier pixels accurately at 99.5%', () => {
    // 100x100 = 10,000 pixels. Symmetric 99.5% trims 0.25% (25 samples) from each tail.
    const data = new Uint16Array(10000);
    for (let i = 0; i < 10000; i++) {
      data[i] = 1000 + (i % 501); // [1000, 1500]
    }
    // Inject 10 dead pixels (0) and 10 hot pixels (65535) (< 25 on each tail)
    for (let i = 0; i < 10; i++) {
      data[i] = 0;
      data[9999 - i] = 65535;
    }

    const frame = makeFrame({
      width: 100,
      height: 100,
      channels: 1,
      bitDepth: 16,
      data,
      actualMin: 0,
      actualMax: 65535
    });

    const clipped = computePercentileRange(frame, 99.5);
    expect(clipped.min).toBeGreaterThanOrEqual(1000);
    expect(clipped.max).toBeLessThanOrEqual(1500);
    expect(clipped.min).toBeLessThan(clipped.max);

    // 100% keeps exact outliers (cached WeakMap lookup with different percent)
    const full = computePercentileRange(frame, 100);
    expect(full).toEqual({ min: 0, max: 65535 });
  });

  it('handles degenerate and empty 16-bit frames safely', () => {
    const constant = new Uint16Array(64).fill(500);
    expect(
      computePercentileRange(
        makeFrame({ width: 8, height: 8, bitDepth: 16, data: constant }),
        99.5
      )
    ).toEqual({ min: 500, max: 501 });

    const maxConstant = new Uint16Array(64).fill(65535);
    expect(
      computePercentileRange(
        makeFrame({ width: 8, height: 8, bitDepth: 16, data: maxConstant }),
        99.5
      )
    ).toEqual({ min: 65534, max: 65535 });

    const empty = new Uint16Array(0);
    expect(
      computePercentileRange(
        makeFrame({ width: 0, height: 0, bitDepth: 16, data: empty }),
        99.5
      )
    ).toEqual({ min: 0, max: 65535 });
  });

  it('ignores Alpha channel (idx % 4 === 3) in RGBA 16-bit and Float32 images', () => {
    const u16Rgba = new Uint16Array(400 * 4);
    for (let p = 0; p < 400; p++) {
      u16Rgba[p * 4 + 0] = 2000;
      u16Rgba[p * 4 + 1] = 2500;
      u16Rgba[p * 4 + 2] = 3000;
      u16Rgba[p * 4 + 3] = p % 2 === 0 ? 0 : 65535; // extreme alpha
    }
    const u16Frame = makeFrame({
      width: 20,
      height: 20,
      channels: 4,
      colorModel: 'rgba',
      bitDepth: 16,
      data: u16Rgba
    });
    expect(computePercentileRange(u16Frame, 100)).toEqual({ min: 2000, max: 3000 });

    const f32Rgba = new Float32Array(400 * 4);
    for (let p = 0; p < 400; p++) {
      f32Rgba[p * 4 + 0] = -0.25;
      f32Rgba[p * 4 + 1] = 0.5;
      f32Rgba[p * 4 + 2] = 1.25;
      f32Rgba[p * 4 + 3] = p % 2 === 0 ? -9999 : 9999; // extreme alpha
    }
    const f32Frame = makeFrame({
      width: 20,
      height: 20,
      channels: 4,
      colorModel: 'rgba',
      bitDepth: 32,
      sampleType: 'float32',
      data: f32Rgba
    });
    expect(computePercentileRange(f32Frame, 100)).toEqual({ min: -0.25, max: 1.25 });
  });

  it('handles Float32 images with NaN, Infinity, negative values, and degenerate cases', () => {
    const data = new Float32Array(1000);
    for (let i = 0; i < 1000; i++) {
      data[i] = -1.0 + (i / 999) * 3.0; // [-1.0, 2.0]
    }
    // Outliers + non-finite values
    data[0] = Number.NaN;
    data[1] = Number.POSITIVE_INFINITY;
    data[2] = Number.NEGATIVE_INFINITY;
    data[3] = -500.0;
    data[999] = 500.0;

    const frame = makeFrame({
      width: 100,
      height: 10,
      channels: 1,
      bitDepth: 32,
      sampleType: 'float32',
      data
    });

    const clipped = computePercentileRange(frame, 99);
    expect(clipped.min).toBeGreaterThan(-1.1);
    expect(clipped.min).toBeLessThan(-0.9);
    expect(clipped.max).toBeGreaterThan(1.9);
    expect(clipped.max).toBeLessThan(2.1);

    // Degenerate float rules
    expect(
      computePercentileRange(
        makeFrame({
          width: 4,
          height: 4,
          bitDepth: 32,
          sampleType: 'float32',
          data: new Float32Array(16).fill(0.75)
        }),
        99.5
      )
    ).toEqual({ min: 0, max: 0.75 });

    expect(
      computePercentileRange(
        makeFrame({
          width: 4,
          height: 4,
          bitDepth: 32,
          sampleType: 'float32',
          data: new Float32Array(16).fill(-2.5)
        }),
        99.5
      )
    ).toEqual({ min: -2.5, max: 0 });

    expect(
      computePercentileRange(
        makeFrame({
          width: 4,
          height: 4,
          bitDepth: 32,
          sampleType: 'float32',
          data: new Float32Array(16).fill(0)
        }),
        99.5
      )
    ).toEqual({ min: 0, max: 1 });

    // All non-finite fallback
    expect(
      computePercentileRange(
        makeFrame({
          width: 2,
          height: 2,
          bitDepth: 32,
          sampleType: 'float32',
          data: new Float32Array([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NaN])
        }),
        99.5
      )
    ).toEqual({ min: 0, max: 1 });
  });

  it('computes adaptive track bounds with 10% padding and outward expansion', () => {
    // uint16: anchor [1000, 2000] => span 1000 => pad 100 => base [900, 2100]
    expect(
      computeAdaptiveTrackBounds({ min: 1000, max: 2000 }, { min: 1000, max: 2000 }, false)
    ).toEqual({ min: 900, max: 2100 });

    // uint16 minimum pad of 16 and clamping to [0, 65535]
    expect(
      computeAdaptiveTrackBounds({ min: 10, max: 20 }, { min: 10, max: 20 }, false)
    ).toEqual({ min: 0, max: 36 });

    // uint16 outward expansion when currentMinMax exceeds base track
    expect(
      computeAdaptiveTrackBounds({ min: 1000, max: 2000 }, { min: 500, max: 3000 }, false)
    ).toEqual({ min: 500, max: 3000 });

    // float: anchor [0, 1] => pad 0.1 => [-0.1, 1.1]
    const fBounds = computeAdaptiveTrackBounds({ min: 0, max: 1 }, { min: 0, max: 1 }, true);
    expect(fBounds.min).toBeCloseTo(-0.1, 6);
    expect(fBounds.max).toBeCloseTo(1.1, 6);

    // float outward expansion
    const fExpanded = computeAdaptiveTrackBounds(
      { min: 0, max: 1 },
      { min: -0.5, max: 2.0 },
      true
    );
    expect(fExpanded.min).toBe(-0.5);
    expect(fExpanded.max).toBe(2.0);

    // float non-finite fallback
    expect(
      computeAdaptiveTrackBounds({ min: Number.NaN, max: 1 }, { min: 0, max: 1 }, true)
    ).toEqual({ min: 0, max: 1 });
  });

  it('aligns computeTrackHistogram peak bins, ignores out-of-range/alpha, and normalizes resolutions', () => {
    // Empty inputs
    expect(Array.from(computeTrackHistogram([], 0, 100, 16))).toEqual(new Array(16).fill(0));
    expect(Array.from(computeTrackHistogram([null, undefined], 0, 100, 8))).toEqual(
      new Array(8).fill(0)
    );

    // 16-bit frame with peak around 500 in [0, 1000] across 10 bins -> bin 5
    const data = new Uint16Array(100);
    data.fill(500);
    data[0] = 50000; // out of [0, 1000] track range -> ignored
    const frame16 = makeFrame({ width: 10, height: 10, bitDepth: 16, data });
    const hist16 = computeTrackHistogram([frame16], 0, 1000, 10);
    expect(hist16.length).toBe(10);
    expect(hist16[5]).toBeCloseTo(1, 5);
    expect(hist16[9]).toBe(0); // out-of-range 50000 must not pollute bin 9

    // Float32 resolution-normalized averaging: small frame peaked at bin 0, large frame peaked at bin 7
    const smallFloat = new Float32Array(4).fill(0.05);
    const largeFloat = new Float32Array(4000).fill(0.95);
    const fSmall = makeFrame({
      width: 2,
      height: 2,
      bitDepth: 32,
      sampleType: 'float32',
      data: smallFloat
    });
    const fLarge = makeFrame({
      width: 100,
      height: 40,
      bitDepth: 32,
      sampleType: 'float32',
      data: largeFloat
    });
    const histCmp = computeTrackHistogram([fSmall, fLarge], 0, 1, 8);
    expect(histCmp[0]).toBeCloseTo(1, 5);
    expect(histCmp[7]).toBeCloseTo(1, 5);
    expect(histCmp[3]).toBe(0);
  });

  it('computes adaptive wheel steps for uint16 and float with shift precision', () => {
    expect(computeWheelStep(100, false, false)).toBe(1);
    expect(computeWheelStep(256, false, false)).toBe(1);
    expect(computeWheelStep(1000, false, false)).toBe(5);
    expect(computeWheelStep(4000, false, false)).toBe(20);
    expect(computeWheelStep(20000, false, false)).toBe(50);
    expect(computeWheelStep(65535, false, false)).toBe(100);
    expect(computeWheelStep(65535, false, true)).toBe(1);

    expect(computeWheelStep(2.0, true, false)).toBeCloseTo(0.01, 8);
    expect(computeWheelStep(2.0, true, true)).toBeCloseTo(0.001, 8);
    expect(computeWheelStep(0, true, false)).toBeCloseTo(0.01, 8);
    expect(computeWheelStep(1e-9, true, true)).toBe(1e-7);
    expect(computeWheelStep(1e-9, true, false)).toBe(1e-6);
  });
});
