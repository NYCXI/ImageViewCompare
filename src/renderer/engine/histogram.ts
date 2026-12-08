import type { DecodedImageFrame } from '@shared/types';

export interface NumericBounds {
  min: number;
  max: number;
}

const PERCENTILE_UINT_MAX_PIXELS = 2_097_152;
const PERCENTILE_FLOAT_MAX_PIXELS = 524_288;
const HISTOGRAM_UINT_MAX_PIXELS = 524_288;
const HISTOGRAM_FLOAT_MAX_SAMPLES = 262_144;

const percentileUintCache = new WeakMap<
  DecodedImageFrame,
  { bins: Uint32Array; count: number }
>();
const percentileFloatCache = new WeakMap<DecodedImageFrame, Float32Array>();
const trackUintCache = new WeakMap<DecodedImageFrame, Uint32Array>();
const trackFloatCache = new WeakMap<DecodedImageFrame, Float32Array>();

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function clampPercentileValue(percent: number): number {
  if (!Number.isFinite(percent)) {
    return 99.5;
  }
  const clamped = clamp(percent, 1, 100);
  return Math.round(clamped * 1000) / 1000;
}

function getPercentileUintHistogram(frame: DecodedImageFrame): { bins: Uint32Array; count: number } {
  const cached = percentileUintCache.get(frame);
  if (cached) {
    return cached;
  }

  const data = frame.data;
  const channels = frame.channels;
  const colorChannels = channels === 4 ? 3 : channels;
  const pixelCount = Math.floor(data.length / channels);
  const stride =
    pixelCount <= PERCENTILE_UINT_MAX_PIXELS
      ? 1
      : Math.ceil(pixelCount / PERCENTILE_UINT_MAX_PIXELS);

  const bins = new Uint32Array(65536);
  let count = 0;

  for (let p = 0; p < pixelCount; p += stride) {
    const base = p * channels;
    for (let c = 0; c < colorChannels; c++) {
      bins[data[base + c]]++;
      count++;
    }
  }

  const entry = { bins, count };
  percentileUintCache.set(frame, entry);
  return entry;
}

function getPercentileFloatSorted(frame: DecodedImageFrame): Float32Array {
  const cached = percentileFloatCache.get(frame);
  if (cached) {
    return cached;
  }

  const data = frame.data;
  const channels = frame.channels;
  const colorChannels = channels === 4 ? 3 : channels;
  const pixelCount = Math.floor(data.length / channels);
  const stride = Math.max(1, Math.ceil(pixelCount / PERCENTILE_FLOAT_MAX_PIXELS));
  const maxSamples = Math.ceil(pixelCount / stride) * colorChannels;

  const tmp = new Float32Array(maxSamples);
  let count = 0;

  for (let p = 0; p < pixelCount; p += stride) {
    const base = p * channels;
    for (let c = 0; c < colorChannels; c++) {
      const v = data[base + c];
      if (Number.isFinite(v)) {
        tmp[count++] = v;
      }
    }
  }

  const sorted = tmp.slice(0, count);
  sorted.sort();
  percentileFloatCache.set(frame, sorted);
  return sorted;
}

export function computePercentileRange(
  frame: DecodedImageFrame,
  percent: number
): NumericBounds {
  const p = clampPercentileValue(percent);
  const qLow = (100 - p) / 200;

  if (frame.data instanceof Float32Array) {
    const sorted = getPercentileFloatSorted(frame);
    const n = sorted.length;
    if (n === 0) {
      return { min: 0, max: 1 };
    }
    const lowRank = Math.floor((n - 1) * qLow);
    const highRank = Math.ceil((n - 1) * (1 - qLow));
    const pMin = sorted[lowRank];
    const pMax = sorted[highRank];
    if (pMin === pMax) {
      if (pMax > 0) return { min: 0, max: pMax };
      if (pMax < 0) return { min: pMin, max: 0 };
      return { min: 0, max: 1 };
    }
    return { min: pMin, max: pMax };
  }

  const { bins, count: n } = getPercentileUintHistogram(frame);
  if (n === 0) {
    return { min: 0, max: 65535 };
  }

  const lowRank = Math.floor((n - 1) * qLow);
  const highRank = Math.ceil((n - 1) * (1 - qLow));

  let cum = 0;
  let pMin = 0;
  let pMax = 65535;
  let foundMin = false;

  for (let v = 0; v < 65536; v++) {
    const c = bins[v];
    if (c === 0) continue;
    cum += c;
    if (!foundMin && cum > lowRank) {
      pMin = v;
      foundMin = true;
    }
    if (cum > highRank) {
      pMax = v;
      break;
    }
  }

  if (pMin === pMax) {
    return pMin < 65535
      ? { min: pMin, max: pMin + 1 }
      : { min: 65534, max: 65535 };
  }

  return { min: pMin, max: pMax };
}

export function computeAdaptiveTrackBounds(
  anchor: NumericBounds,
  currentMinMax: NumericBounds,
  isFloat: boolean
): NumericBounds {
  if (isFloat) {
    if (
      !Number.isFinite(anchor.min) ||
      !Number.isFinite(anchor.max) ||
      !Number.isFinite(currentMinMax.min) ||
      !Number.isFinite(currentMinMax.max)
    ) {
      return { min: 0, max: 1 };
    }
    const aMin = Math.min(anchor.min, anchor.max);
    const aMax = Math.max(anchor.min, anchor.max);
    const span = aMax > aMin ? aMax - aMin : Math.abs(aMax) > 0 ? Math.abs(aMax) : 1;
    const pad = span * 0.1;
    const trackMin = Math.min(aMin - pad, currentMinMax.min);
    let trackMax = Math.max(aMax + pad, currentMinMax.max);
    if (!(trackMax > trackMin)) {
      trackMax = trackMin + 1;
    }
    return { min: trackMin, max: trackMax };
  }

  const safeAnchorMin = Number.isFinite(anchor.min) ? anchor.min : 0;
  const safeAnchorMax = Number.isFinite(anchor.max) ? anchor.max : 65535;
  const aMin = clamp(Math.round(Math.min(safeAnchorMin, safeAnchorMax)), 0, 65535);
  const aMax = clamp(Math.round(Math.max(safeAnchorMin, safeAnchorMax)), 0, 65535);
  const span = Math.max(0, aMax - aMin);
  const pad = Math.max(16, Math.round(span * 0.1));
  const baseMin = clamp(aMin - pad, 0, 65535);
  const baseMax = clamp(aMax + pad, 0, 65535);

  const safeCurMin = Number.isFinite(currentMinMax.min) ? Math.round(currentMinMax.min) : baseMin;
  const safeCurMax = Number.isFinite(currentMinMax.max) ? Math.round(currentMinMax.max) : baseMax;

  let trackMin = clamp(Math.min(baseMin, safeCurMin), 0, 65535);
  let trackMax = clamp(Math.max(baseMax, safeCurMax), 0, 65535);

  if (trackMax <= trackMin) {
    if (trackMin < 65535) {
      trackMax = trackMin + 1;
    } else {
      trackMin = 65534;
      trackMax = 65535;
    }
  }

  return { min: trackMin, max: trackMax };
}

function getTrackUintHistogram(frame: DecodedImageFrame): Uint32Array {
  const cached = trackUintCache.get(frame);
  if (cached) {
    return cached;
  }

  const data = frame.data;
  const channels = frame.channels;
  const colorChannels = channels === 4 ? 3 : channels;
  const pixelCount = Math.floor(data.length / channels);
  const stride =
    pixelCount <= HISTOGRAM_UINT_MAX_PIXELS
      ? 1
      : Math.ceil(pixelCount / HISTOGRAM_UINT_MAX_PIXELS);

  const bins = new Uint32Array(65536);
  for (let p = 0; p < pixelCount; p += stride) {
    const base = p * channels;
    for (let c = 0; c < colorChannels; c++) {
      bins[data[base + c]]++;
    }
  }

  trackUintCache.set(frame, bins);
  return bins;
}

function getTrackFloatSamples(frame: DecodedImageFrame): Float32Array {
  const cached = trackFloatCache.get(frame);
  if (cached) {
    return cached;
  }

  const data = frame.data;
  const channels = frame.channels;
  const colorChannels = channels === 4 ? 3 : channels;
  const pixelCount = Math.floor(data.length / channels);
  const maxPixels = Math.max(1, Math.floor(HISTOGRAM_FLOAT_MAX_SAMPLES / colorChannels));
  const stride = pixelCount <= maxPixels ? 1 : Math.ceil(pixelCount / maxPixels);
  const maxSamples = Math.ceil(pixelCount / stride) * colorChannels;

  const tmp = new Float32Array(maxSamples);
  let count = 0;

  for (let p = 0; p < pixelCount; p += stride) {
    const base = p * channels;
    for (let c = 0; c < colorChannels; c++) {
      const v = data[base + c];
      if (Number.isFinite(v)) {
        tmp[count++] = v;
      }
    }
  }

  const samples = tmp.slice(0, count);
  trackFloatCache.set(frame, samples);
  return samples;
}

export function computeTrackHistogram(
  frames: ReadonlyArray<DecodedImageFrame | null | undefined>,
  trackMin: number,
  trackMax: number,
  binCount = 64
): Float32Array {
  const binsLen = Number.isFinite(binCount) ? Math.max(1, Math.floor(binCount)) : 64;
  if (!Number.isFinite(trackMin) || !Number.isFinite(trackMax) || !(trackMax > trackMin)) {
    return new Float32Array(binsLen);
  }

  const validFrames = frames.filter(
    (frame): frame is DecodedImageFrame => Boolean(frame && frame.data.length > 0)
  );
  if (validFrames.length === 0) {
    return new Float32Array(binsLen);
  }

  const invSpan = 1 / (trackMax - trackMin);
  const avgHist = new Float64Array(binsLen);
  const frameBins = new Float64Array(binsLen);
  let contributingFrames = 0;

  for (const frame of validFrames) {
    frameBins.fill(0);
    let inRangeCount = 0;

    if (frame.data instanceof Float32Array) {
      const samples = getTrackFloatSamples(frame);
      for (let i = 0; i < samples.length; i++) {
        const v = samples[i];
        if (v < trackMin || v > trackMax) continue;
        const bin = Math.min(
          binsLen - 1,
          Math.max(0, Math.floor((v - trackMin) * invSpan * binsLen))
        );
        frameBins[bin]++;
        inRangeCount++;
      }
    } else {
      const rawBins = getTrackUintHistogram(frame);
      const startV = Math.max(0, Math.floor(trackMin));
      const endV = Math.min(65535, Math.ceil(trackMax));
      for (let v = startV; v <= endV; v++) {
        if (v < trackMin || v > trackMax) continue;
        const count = rawBins[v];
        if (count === 0) continue;
        const bin = Math.min(
          binsLen - 1,
          Math.max(0, Math.floor((v - trackMin) * invSpan * binsLen))
        );
        frameBins[bin] += count;
        inRangeCount += count;
      }
    }

    if (inRangeCount > 0) {
      for (let b = 0; b < binsLen; b++) {
        avgHist[b] += frameBins[b] / inRangeCount;
      }
      contributingFrames++;
    }
  }

  if (contributingFrames === 0) {
    return new Float32Array(binsLen);
  }

  let maxV = 0;
  for (let b = 0; b < binsLen; b++) {
    avgHist[b] /= contributingFrames;
    if (avgHist[b] > maxV) {
      maxV = avgHist[b];
    }
  }

  const result = new Float32Array(binsLen);
  if (!(maxV > 0)) {
    return result;
  }

  const denom = Math.log1p(maxV * 1000);
  for (let b = 0; b < binsLen; b++) {
    const v = avgHist[b];
    result[b] = v > 0 ? Math.log1p(v * 1000) / denom : 0;
  }

  return result;
}

export function computeWheelStep(
  trackSpan: number,
  isFloat: boolean,
  shiftKey: boolean
): number {
  if (isFloat) {
    const base = Number.isFinite(trackSpan) && trackSpan > 0 ? trackSpan / 200 : 0.01;
    return shiftKey ? Math.max(base / 10, 1e-7) : Math.max(base, 1e-6);
  }

  if (shiftKey) {
    return 1;
  }

  if (trackSpan <= 256) return 1;
  if (trackSpan <= 2048) return 5;
  if (trackSpan <= 8192) return 20;
  if (trackSpan <= 32768) return 50;
  return 100;
}
