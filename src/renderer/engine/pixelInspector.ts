import type {
  CompareLayout,
  DecodedImageFrame,
  InterpolationMethod,
  RawBitDepth,
  SampleType,
  Side,
  ViewMode
} from '../../shared/types';
import { computeLuma, sampleExactPixel, sampleImageInterpolated } from './interpolation';

export interface SidePixelSample {
  isUpscaled: boolean;
  nativeCoord: { x: number; y: number };
  nativeValues: number[];
  nativeLuma: number;
  alignedValues: number[];
  alignedLuma: number;
  channels: 1 | 3 | 4;
  bitDepth: RawBitDepth;
  sampleType?: SampleType;
}

export interface PixelInspectionResult {
  targetCoord: { x: number; y: number };
  targetSize: { width: number; height: number };
  activeSide: Side;
  left: SidePixelSample | null;
  right: SidePixelSample | null;
  diffLuma: number | null;
  diffValues: number[] | null;
}

export interface InspectPixelParams {
  offsetX: number;
  offsetY: number;
  canvasWidth: number;
  canvasHeight: number;
  viewMode: ViewMode;
  compareLayout: CompareLayout;
  curtainSplit: number;
  interpolation: InterpolationMethod;
  zoom: number;
  panX: number;
  panY: number;
  leftFrame: DecodedImageFrame | null;
  rightFrame: DecodedImageFrame | null;
}

function clampInt(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function computeTargetSize(
  viewMode: ViewMode,
  leftFrame: DecodedImageFrame | null,
  rightFrame: DecodedImageFrame | null
): { width: number; height: number } | null {
  if (viewMode === 'single') {
    return leftFrame ? { width: leftFrame.width, height: leftFrame.height } : null;
  }
  if (leftFrame && rightFrame) {
    return {
      width: Math.max(leftFrame.width, rightFrame.width),
      height: Math.max(leftFrame.height, rightFrame.height)
    };
  }
  const active = leftFrame ?? rightFrame;
  return active ? { width: active.width, height: active.height } : null;
}

function sampleSideAtTargetCoord(
  frame: DecodedImageFrame | null,
  ixT: number,
  iyT: number,
  targetW: number,
  targetH: number,
  interpolation: InterpolationMethod
): SidePixelSample | null {
  if (!frame) return null;

  if (frame.width === targetW && frame.height === targetH) {
    const exact = sampleExactPixel(frame, ixT, iyT);
    return {
      isUpscaled: false,
      nativeCoord: { x: ixT, y: iyT },
      nativeValues: exact.values,
      nativeLuma: exact.luma,
      alignedValues: [...exact.values],
      alignedLuma: exact.luma,
      channels: frame.channels,
      bitDepth: frame.bitDepth,
      sampleType: frame.sampleType
    };
  }

  const u = (ixT + 0.5) / targetW;
  const v = (iyT + 0.5) / targetH;
  const srcX = clampInt(Math.floor(u * frame.width), 0, frame.width - 1);
  const srcY = clampInt(Math.floor(v * frame.height), 0, frame.height - 1);
  const nativeExact = sampleExactPixel(frame, srcX, srcY);
  const alignedValues = sampleImageInterpolated(frame, u, v, interpolation, {
    fw: frame.width / targetW,
    fh: frame.height / targetH
  });

  return {
    isUpscaled: true,
    nativeCoord: { x: srcX, y: srcY },
    nativeValues: nativeExact.values,
    nativeLuma: nativeExact.luma,
    alignedValues,
    alignedLuma: computeLuma(alignedValues),
    channels: frame.channels,
    bitDepth: frame.bitDepth,
    sampleType: frame.sampleType
  };
}

function computeDiffValues(left: SidePixelSample, right: SidePixelSample): number[] {
  if (left.alignedValues.length === right.alignedValues.length) {
    return right.alignedValues.map((rv, idx) => rv - left.alignedValues[idx]);
  }
  if (left.channels === 1 && right.channels >= 3) {
    const l = left.alignedValues[0];
    return [
      right.alignedValues[0] - l,
      right.alignedValues[1] - l,
      right.alignedValues[2] - l
    ];
  }
  if (left.channels >= 3 && right.channels === 1) {
    const r = right.alignedValues[0];
    return [
      r - left.alignedValues[0],
      r - left.alignedValues[1],
      r - left.alignedValues[2]
    ];
  }
  const count = Math.min(3, left.alignedValues.length, right.alignedValues.length);
  const diff: number[] = [];
  for (let i = 0; i < count; i++) {
    diff.push(right.alignedValues[i] - left.alignedValues[i]);
  }
  return diff;
}

export function inspectPixelAtClientOffset(params: InspectPixelParams): PixelInspectionResult | null {
  const {
    offsetX,
    offsetY,
    canvasWidth,
    canvasHeight,
    viewMode,
    compareLayout,
    curtainSplit,
    interpolation,
    zoom,
    panX,
    panY,
    leftFrame,
    rightFrame
  } = params;

  if (canvasWidth <= 0 || canvasHeight <= 0 || zoom <= 0) {
    return null;
  }

  const targetSize = computeTargetSize(viewMode, leftFrame, rightFrame);
  if (!targetSize) {
    return null;
  }

  let cx = offsetX;
  const cy = offsetY;
  let vw = canvasWidth;
  const vh = canvasHeight;
  let activeSide: Side = 'left';

  if (viewMode === 'compare') {
    if (compareLayout === 'side-by-side') {
      const halfCssW = Math.floor(canvasWidth / 2);
      if (offsetX < halfCssW) {
        cx = offsetX;
        vw = halfCssW;
        activeSide = 'left';
      } else {
        cx = offsetX - halfCssW;
        vw = canvasWidth - halfCssW;
        activeSide = 'right';
      }
    } else {
      const splitX = Math.max(0, Math.min(1, curtainSplit)) * canvasWidth;
      activeSide = offsetX < splitX ? 'left' : 'right';
    }
  }

  if (vw <= 0 || vh <= 0) {
    return null;
  }

  const { width: W_T, height: H_T } = targetSize;
  const tx = (cx - (vw / 2 + panX)) / zoom + W_T / 2;
  const ty = (cy - (vh / 2 + panY)) / zoom + H_T / 2;

  const ixT = Math.floor(tx);
  const iyT = Math.floor(ty);

  if (ixT < 0 || ixT >= W_T || iyT < 0 || iyT >= H_T) {
    return null;
  }

  const left = sampleSideAtTargetCoord(leftFrame, ixT, iyT, W_T, H_T, interpolation);
  const right =
    viewMode === 'compare'
      ? sampleSideAtTargetCoord(rightFrame, ixT, iyT, W_T, H_T, interpolation)
      : null;

  const diffLuma = left && right ? right.alignedLuma - left.alignedLuma : null;
  const diffValues = left && right ? computeDiffValues(left, right) : null;

  return {
    targetCoord: { x: ixT, y: iyT },
    targetSize,
    activeSide,
    left,
    right,
    diffLuma,
    diffValues
  };
}
