import type { DecodedImageFrame, InterpolationMethod } from '../../shared/types';

export function isFloatFrame(frame: DecodedImageFrame): boolean {
  return (
    frame.sampleType === 'float16' ||
    frame.sampleType === 'float32' ||
    frame.data instanceof Float32Array
  );
}

function clampInt(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function clampFloat(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function computeLuma(values: readonly number[]): number {
  if (values.length <= 1) {
    return values[0] ?? 0;
  }
  return 0.299 * values[0] + 0.587 * values[1] + 0.114 * (values[2] ?? values[0]);
}

function readTexelClamped(
  frame: DecodedImageFrame,
  ix: number,
  iy: number,
  outOffset = 0,
  target?: number[]
): number[] {
  const { width, height, channels, data } = frame;
  const cx = clampInt(ix, 0, width - 1);
  const cy = clampInt(iy, 0, height - 1);
  const idx = (cy * width + cx) * channels;
  if (target) {
    for (let c = 0; c < channels; c++) {
      target[outOffset + c] = data[idx + c];
    }
    return target;
  }
  const res = new Array<number>(channels);
  for (let c = 0; c < channels; c++) {
    res[c] = data[idx + c];
  }
  return res;
}

function catmullRomWeights(t: number): [number, number, number, number] {
  const t2 = t * t;
  const t3 = t2 * t;
  return [
    -0.5 * t3 + t2 - 0.5 * t,
    1.5 * t3 - 2.5 * t2 + 1.0,
    -1.5 * t3 + 2.0 * t2 + 0.5 * t,
    0.5 * t3 - 0.5 * t2
  ];
}

/**
 * Sample an exact integer pixel from `frame.data`, clamping coordinates to `[0, width-1] x [0, height-1]`.
 */
export function sampleExactPixel(
  frame: DecodedImageFrame,
  ix: number,
  iy: number
): { values: number[]; luma: number } {
  const cx = clampInt(Math.floor(ix), 0, frame.width - 1);
  const cy = clampInt(Math.floor(iy), 0, frame.height - 1);
  const values = readTexelClamped(frame, cx, cy);
  return {
    values,
    luma: computeLuma(values)
  };
}

/**
 * Sample `frame.data` at normalized coordinates `(u, v) in [0, 1]^2` using the specified
 * interpolation method, operating directly on un-normalized raw pixel values in floating point.
 */
export function sampleImageInterpolated(
  frame: DecodedImageFrame,
  u: number,
  v: number,
  method: InterpolationMethod,
  footprint?: { fw: number; fh: number }
): number[] {
  const { width, height, channels, bitDepth, data } = frame;
  if (width <= 0 || height <= 0) {
    return new Array<number>(channels).fill(0);
  }

  if (method === 'nearest') {
    const ix = clampInt(Math.floor(u * width), 0, width - 1);
    const iy = clampInt(Math.floor(v * height), 0, height - 1);
    return readTexelClamped(frame, ix, iy);
  }

  const isFloat = isFloatFrame(frame);
  const floatFallback = Number.isFinite(frame.actualMin) ? frame.actualMin : 0;
  const readSanitized = (idx: number, channel: number): number => {
    const val = data[idx];
    if (isFloat && !Number.isFinite(val)) {
      return channels === 4 && channel === 3 ? 1 : floatFallback;
    }
    return val;
  };

  if (method === 'bilinear') {
    const sx = u * width - 0.5;
    const sy = v * height - 0.5;
    const x0 = Math.floor(sx);
    const y0 = Math.floor(sy);
    const fx = sx - x0;
    const fy = sy - y0;

    const cx0 = clampInt(x0, 0, width - 1);
    const cx1 = clampInt(x0 + 1, 0, width - 1);
    const cy0 = clampInt(y0, 0, height - 1);
    const cy1 = clampInt(y0 + 1, 0, height - 1);

    const i00 = (cy0 * width + cx0) * channels;
    const i10 = (cy0 * width + cx1) * channels;
    const i01 = (cy1 * width + cx0) * channels;
    const i11 = (cy1 * width + cx1) * channels;

    const w00 = (1 - fx) * (1 - fy);
    const w10 = fx * (1 - fy);
    const w01 = (1 - fx) * fy;
    const w11 = fx * fy;

    const out = new Array<number>(channels);
    for (let c = 0; c < channels; c++) {
      out[c] =
        w00 * readSanitized(i00 + c, c) +
        w10 * readSanitized(i10 + c, c) +
        w01 * readSanitized(i01 + c, c) +
        w11 * readSanitized(i11 + c, c);
    }
    return out;
  }

  if (method === 'bicubic') {
    const sx = u * width - 0.5;
    const sy = v * height - 0.5;
    const x0 = Math.floor(sx);
    const y0 = Math.floor(sy);
    const fx = sx - x0;
    const fy = sy - y0;

    const wx = catmullRomWeights(fx);
    const wy = catmullRomWeights(fy);

    const out = new Array<number>(channels).fill(0);
    for (let dy = -1; dy <= 2; dy++) {
      const cy = clampInt(y0 + dy, 0, height - 1);
      const wyv = wy[dy + 1];
      if (wyv === 0) continue;

      for (let dx = -1; dx <= 2; dx++) {
        const wxv = wx[dx + 1];
        if (wxv === 0) continue;
        const cx = clampInt(x0 + dx, 0, width - 1);
        const idx = (cy * width + cx) * channels;
        const w = wxv * wyv;
        for (let c = 0; c < channels; c++) {
          out[c] += w * readSanitized(idx + c, c);
        }
      }
    }

    if (!isFloat) {
      const maxVal = bitDepth === 16 ? 65535 : 255;
      for (let c = 0; c < channels; c++) {
        out[c] = clampFloat(out[c], 0, maxVal);
      }
    }
    return out;
  }

  // method === 'box': exact analytical 2D box overlap integral
  const fw = Math.max(footprint?.fw ?? 1, 1e-6);
  const fh = Math.max(footprint?.fh ?? 1, 1e-6);

  const px = u * width;
  const py = v * height;
  const xMin = px - 0.5 * fw;
  const xMax = px + 0.5 * fw;
  const yMin = py - 0.5 * fh;
  const yMax = py + 0.5 * fh;

  const ix0 = Math.floor(xMin);
  const ix1 = Math.floor(Math.max(xMin, xMax - 1e-9));
  const iy0 = Math.floor(yMin);
  const iy1 = Math.floor(Math.max(yMin, yMax - 1e-9));

  const out = new Array<number>(channels).fill(0);
  let totalWeight = 0;

  for (let iy = iy0; iy <= iy1; iy++) {
    const overlapY = Math.min(yMax, iy + 1) - Math.max(yMin, iy);
    if (overlapY <= 0) continue;
    const cy = clampInt(iy, 0, height - 1);

    for (let ix = ix0; ix <= ix1; ix++) {
      const overlapX = Math.min(xMax, ix + 1) - Math.max(xMin, ix);
      if (overlapX <= 0) continue;
      const cx = clampInt(ix, 0, width - 1);
      const w = overlapX * overlapY;
      const idx = (cy * width + cx) * channels;
      for (let c = 0; c < channels; c++) {
        out[c] += w * readSanitized(idx + c, c);
      }
      totalWeight += w;
    }
  }

  if (totalWeight <= 0) {
    const ix = clampInt(Math.floor(px), 0, width - 1);
    const iy = clampInt(Math.floor(py), 0, height - 1);
    const idx = (iy * width + ix) * channels;
    const fallback = new Array<number>(channels);
    for (let c = 0; c < channels; c++) {
      fallback[c] = readSanitized(idx + c, c);
    }
    return fallback;
  }

  for (let c = 0; c < channels; c++) {
    out[c] /= totalWeight;
  }
  return out;
}
