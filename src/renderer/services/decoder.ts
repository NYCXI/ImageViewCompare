// @ts-expect-error bmp-js does not ship TypeScript declarations
import bmp from 'bmp-js';
import { convertIndexedToRgb, decode as decodePng } from 'fast-png';
import jpeg from 'jpeg-js';
import {
  bitDepthForSampleType,
  isRawExtension,
  isVideoExtension,
  resolveSampleType
} from '../../shared/constants';
import type {
  ColorModel,
  DecodedImageFrame,
  RawParseConfig,
  RawReadError
} from '../../shared/types';

function getExtension(nameOrPath: string): string {
  const base = nameOrPath.split(/[\\/]/).pop() ?? nameOrPath;
  const dot = base.lastIndexOf('.');
  return dot >= 0 ? base.slice(dot).toLowerCase() : '';
}

function normalizeFormatName(ext: string): string {
  if (ext === '.jpeg' || ext === '.jpg') return 'jpg';
  return ext.startsWith('.') ? ext.slice(1) : ext;
}

function getMimeType(ext: string): string | undefined {
  switch (ext) {
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.bmp':
      return 'image/bmp';
    case '.webp':
      return 'image/webp';
    default:
      return undefined;
  }
}

/**
 * Compute exact finite min and max pixel values across color channels.
 * When `channels === 4`, the alpha channel (`i % 4 === 3`) is skipped.
 * Non-finite float samples (`NaN`, `±Infinity`) are ignored.
 */
export function computeMinMax(
  data: Uint8Array | Uint16Array | Float32Array,
  channels: 1 | 3 | 4
): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;

  if (channels === 4) {
    for (let i = 0; i < data.length; i++) {
      if (i % 4 === 3) continue;
      const v = data[i];
      if (!Number.isFinite(v)) continue;
      if (v < min) min = v;
      if (v > max) max = v;
    }
  } else {
    for (let i = 0; i < data.length; i++) {
      const v = data[i];
      if (!Number.isFinite(v)) continue;
      if (v < min) min = v;
      if (v > max) max = v;
    }
  }

  if (min === Infinity) {
    return data instanceof Float32Array ? { min: 0, max: 1 } : { min: 0, max: 0 };
  }
  return { min, max };
}

function expandGrayAlphaToRgba8(
  src: Uint8Array,
  pixelCount: number
): Uint8Array {
  const out = new Uint8Array(pixelCount * 4);
  for (let i = 0; i < pixelCount; i++) {
    const l = src[2 * i];
    const a = src[2 * i + 1];
    const dst = 4 * i;
    out[dst] = l;
    out[dst + 1] = l;
    out[dst + 2] = l;
    out[dst + 3] = a;
  }
  return out;
}

function expandGrayAlphaToRgba16(
  src: Uint16Array,
  pixelCount: number
): Uint16Array {
  const out = new Uint16Array(pixelCount * 4);
  for (let i = 0; i < pixelCount; i++) {
    const l = src[2 * i];
    const a = src[2 * i + 1];
    const dst = 4 * i;
    out[dst] = l;
    out[dst + 1] = l;
    out[dst + 2] = l;
    out[dst + 3] = a;
  }
  return out;
}

function unpackSub8BitPng(
  packed: Uint8Array,
  width: number,
  height: number,
  channels: number,
  depth: 1 | 2 | 4
): Uint8Array {
  const samplesPerRow = width * channels;
  const bytesPerLine = Math.ceil((depth * samplesPerRow) / 8);
  const maxSample = (1 << depth) - 1;
  const mask = maxSample;
  const out = new Uint8Array(height * samplesPerRow);

  for (let y = 0; y < height; y++) {
    const rowByteOffset = y * bytesPerLine;
    const rowSampleOffset = y * samplesPerRow;
    for (let s = 0; s < samplesPerRow; s++) {
      const bitIndex = s * depth;
      const byteVal = packed[rowByteOffset + (bitIndex >> 3)];
      const shift = 8 - depth - (bitIndex & 7);
      const sample = (byteVal >> shift) & mask;
      out[rowSampleOffset + s] = Math.round((sample * 255) / maxSample);
    }
  }

  return out;
}

/**
 * Decode a PNG buffer via fast-png, preserving full 16-bit depth,
 * expanding sub-8-bit / palette / Gray+Alpha PNGs into normalized buffers.
 */
export function decodePngBuffer(
  bytes: Uint8Array,
  filePath: string,
  fileName: string
): DecodedImageFrame {
  const decoded = decodePng(bytes);
  const { width, height, depth } = decoded;
  const pixelCount = width * height;

  if (decoded.palette && decoded.palette.length > 0) {
    const rgbOrRgba = convertIndexedToRgb(decoded);
    const paletteEntryLen = decoded.palette[0]?.length ?? 3;
    const channels: 3 | 4 = paletteEntryLen === 4 ? 4 : 3;
    const colorModel: ColorModel = channels === 4 ? 'rgba' : 'rgb';
    const { min, max } = computeMinMax(rgbOrRgba, channels);
    return {
      filePath,
      fileName,
      format: 'png',
      isRaw: false,
      width,
      height,
      channels,
      colorModel,
      bitDepth: 8,
      data: rgbOrRgba,
      actualMin: min,
      actualMax: max,
      frameIndex: 0,
      totalFrames: 1
    };
  }

  if (depth === 16) {
    const raw16 =
      decoded.data instanceof Uint16Array
        ? decoded.data
        : new Uint16Array(
            decoded.data.buffer,
            decoded.data.byteOffset,
            Math.floor(decoded.data.byteLength / 2)
          );

    let data: Uint16Array;
    let channels: 1 | 3 | 4;
    if (decoded.channels === 2) {
      data = expandGrayAlphaToRgba16(raw16, pixelCount);
      channels = 4;
    } else if (
      decoded.channels === 1 ||
      decoded.channels === 3 ||
      decoded.channels === 4
    ) {
      data = raw16;
      channels = decoded.channels;
    } else {
      throw new Error(`Unsupported PNG channel count: ${decoded.channels}`);
    }

    const colorModel: ColorModel =
      channels === 1 ? 'gray' : channels === 3 ? 'rgb' : 'rgba';
    const { min, max } = computeMinMax(data, channels);
    return {
      filePath,
      fileName,
      format: 'png',
      isRaw: false,
      width,
      height,
      channels,
      colorModel,
      bitDepth: 16,
      data,
      actualMin: min,
      actualMax: max,
      frameIndex: 0,
      totalFrames: 1
    };
  }

  const rawBytes =
    decoded.data instanceof Uint8Array
      ? decoded.data
      : new Uint8Array(
          decoded.data.buffer,
          decoded.data.byteOffset,
          decoded.data.byteLength
        );

  const expanded8 =
    depth === 1 || depth === 2 || depth === 4
      ? unpackSub8BitPng(rawBytes, width, height, decoded.channels, depth)
      : rawBytes;

  let data: Uint8Array;
  let channels: 1 | 3 | 4;
  if (decoded.channels === 2) {
    data = expandGrayAlphaToRgba8(expanded8, pixelCount);
    channels = 4;
  } else if (
    decoded.channels === 1 ||
    decoded.channels === 3 ||
    decoded.channels === 4
  ) {
    data = expanded8;
    channels = decoded.channels;
  } else {
    throw new Error(`Unsupported PNG channel count: ${decoded.channels}`);
  }

  const colorModel: ColorModel =
    channels === 1 ? 'gray' : channels === 3 ? 'rgb' : 'rgba';
  const { min, max } = computeMinMax(data, channels);

  return {
    filePath,
    fileName,
    format: 'png',
    isRaw: false,
    width,
    height,
    channels,
    colorModel,
    bitDepth: 8,
    data,
    actualMin: min,
    actualMax: max,
    frameIndex: 0,
    totalFrames: 1
  };
}

/**
 * Inspect JPEG SOF markers to detect 1-component grayscale JPEGs.
 */
function isGrayscaleJpeg(bytes: Uint8Array): boolean {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return false;
  }

  let pos = 2;
  while (pos + 1 < bytes.length) {
    while (pos < bytes.length && bytes[pos] !== 0xff) {
      pos++;
    }
    while (pos < bytes.length && bytes[pos] === 0xff) {
      pos++;
    }
    if (pos >= bytes.length) break;

    const marker = bytes[pos++];
    // EOI or SOS: stop scanning
    if (marker === 0xd9 || marker === 0xda) {
      break;
    }
    // Standalone markers without length
    if (
      marker === 0x00 ||
      marker === 0x01 ||
      (marker >= 0xd0 && marker <= 0xd8)
    ) {
      continue;
    }

    if (pos + 1 >= bytes.length) break;
    const segLen = (bytes[pos] << 8) | bytes[pos + 1];
    if (segLen < 2 || pos + segLen > bytes.length) {
      break;
    }

    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);

    if (isSof) {
      if (segLen >= 8 && pos + 7 < bytes.length) {
        const numComponents = bytes[pos + 7];
        return numComponents === 1;
      }
      return false;
    }

    pos += segLen;
  }

  return false;
}

/**
 * Pure-JS fallback decoder for BMP (via bmp-js) and JPEG (via jpeg-js), plus PNG.
 * Used in Node/test environments or when browser createImageBitmap is unavailable.
 */
export function decodeStandardBufferFallback(
  bytes: Uint8Array,
  filePath: string,
  fileName: string
): DecodedImageFrame {
  const ext = getExtension(fileName) || getExtension(filePath);

  if (ext === '.png') {
    return decodePngBuffer(bytes, filePath, fileName);
  }

  if (ext === '.bmp') {
    const input =
      typeof Buffer !== 'undefined'
        ? Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
        : bytes;
    const decoded = bmp.decode(input);
    const width: number = decoded.width;
    const height: number = decoded.height;
    const pixelCount = width * height;
    const abgr: Uint8Array = decoded.data;

    // bmp-js emits [A, B, G, R] per pixel and sets A=0 for non-32-bit BMPs.
    let hasNonZeroAlpha = false;
    if (decoded.bitPP === 32) {
      for (let i = 0; i < pixelCount; i++) {
        if (abgr[i * 4] !== 0) {
          hasNonZeroAlpha = true;
          break;
        }
      }
    }

    if (hasNonZeroAlpha) {
      const rgba = new Uint8Array(pixelCount * 4);
      for (let i = 0; i < pixelCount; i++) {
        const off = i * 4;
        rgba[off] = abgr[off + 3]; // R
        rgba[off + 1] = abgr[off + 2]; // G
        rgba[off + 2] = abgr[off + 1]; // B
        rgba[off + 3] = abgr[off]; // A
      }
      const { min, max } = computeMinMax(rgba, 4);
      return {
        filePath,
        fileName,
        format: 'bmp',
        isRaw: false,
        width,
        height,
        channels: 4,
        colorModel: 'rgba',
        bitDepth: 8,
        data: rgba,
        actualMin: min,
        actualMax: max,
        frameIndex: 0,
        totalFrames: 1
      };
    }

    const rgb = new Uint8Array(pixelCount * 3);
    for (let i = 0; i < pixelCount; i++) {
      const src = i * 4;
      const dst = i * 3;
      rgb[dst] = abgr[src + 3]; // R
      rgb[dst + 1] = abgr[src + 2]; // G
      rgb[dst + 2] = abgr[src + 1]; // B
    }
    const { min, max } = computeMinMax(rgb, 3);
    return {
      filePath,
      fileName,
      format: 'bmp',
      isRaw: false,
      width,
      height,
      channels: 3,
      colorModel: 'rgb',
      bitDepth: 8,
      data: rgb,
      actualMin: min,
      actualMax: max,
      frameIndex: 0,
      totalFrames: 1
    };
  }

  if (ext === '.jpg' || ext === '.jpeg') {
    const decoded = jpeg.decode(bytes, {
      useTArray: true,
      formatAsRGBA: false
    });
    const width = decoded.width;
    const height = decoded.height;
    const pixelCount = width * height;
    const rgb =
      decoded.data instanceof Uint8Array
        ? decoded.data
        : new Uint8Array(decoded.data);

    if (isGrayscaleJpeg(bytes)) {
      const gray = new Uint8Array(pixelCount);
      for (let i = 0; i < pixelCount; i++) {
        gray[i] = rgb[i * 3];
      }
      const { min, max } = computeMinMax(gray, 1);
      return {
        filePath,
        fileName,
        format: 'jpg',
        isRaw: false,
        width,
        height,
        channels: 1,
        colorModel: 'gray',
        bitDepth: 8,
        data: gray,
        actualMin: min,
        actualMax: max,
        frameIndex: 0,
        totalFrames: 1
      };
    }

    const { min, max } = computeMinMax(rgb, 3);
    return {
      filePath,
      fileName,
      format: 'jpg',
      isRaw: false,
      width,
      height,
      channels: 3,
      colorModel: 'rgb',
      bitDepth: 8,
      data: rgb,
      actualMin: min,
      actualMax: max,
      frameIndex: 0,
      totalFrames: 1
    };
  }

  throw new Error(`Unsupported image format in buffer fallback: ${ext || 'unknown'}`);
}

/**
 * Decode standard image bytes (PNG via fast-png to preserve 16-bit depth;
 * JPEG/BMP/WebP via createImageBitmap + OffscreenCanvas in browser or JS fallback in Node).
 */
export async function decodeStandardBytes(
  bytes: Uint8Array,
  filePath: string,
  fileName: string
): Promise<DecodedImageFrame> {
  const ext = getExtension(fileName) || getExtension(filePath);
  if (ext === '.png') {
    return decodePngBuffer(bytes, filePath, fileName);
  }

  if (
    typeof createImageBitmap === 'function' &&
    typeof OffscreenCanvas !== 'undefined'
  ) {
    const mime = getMimeType(ext);
    const blobBytes = new Uint8Array(bytes);
    const blob = new Blob([blobBytes], mime ? { type: mime } : undefined);
    const bitmap = await createImageBitmap(blob, {
      premultiplyAlpha: 'none',
      colorSpaceConversion: 'none'
    });

    try {
      const width = bitmap.width;
      const height = bitmap.height;
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Failed to create 2D OffscreenCanvas context');
      }
      ctx.drawImage(bitmap, 0, 0);
      const imageData = ctx.getImageData(0, 0, width, height);
      const rgbaSrc = imageData.data;
      const pixelCount = width * height;

      let isOpaque = true;
      for (let i = 3; i < rgbaSrc.length; i += 4) {
        if (rgbaSrc[i] !== 255) {
          isOpaque = false;
          break;
        }
      }

      const format = normalizeFormatName(ext);

      if ((ext === '.jpg' || ext === '.jpeg') && isGrayscaleJpeg(bytes)) {
        const gray = new Uint8Array(pixelCount);
        for (let i = 0; i < pixelCount; i++) {
          gray[i] = rgbaSrc[i * 4];
        }
        const { min, max } = computeMinMax(gray, 1);
        return {
          filePath,
          fileName,
          format,
          isRaw: false,
          width,
          height,
          channels: 1,
          colorModel: 'gray',
          bitDepth: 8,
          data: gray,
          actualMin: min,
          actualMax: max,
          frameIndex: 0,
          totalFrames: 1
        };
      }

      if (isOpaque) {
        const rgb = new Uint8Array(pixelCount * 3);
        for (let i = 0; i < pixelCount; i++) {
          const src = i * 4;
          const dst = i * 3;
          rgb[dst] = rgbaSrc[src];
          rgb[dst + 1] = rgbaSrc[src + 1];
          rgb[dst + 2] = rgbaSrc[src + 2];
        }
        const { min, max } = computeMinMax(rgb, 3);
        return {
          filePath,
          fileName,
          format,
          isRaw: false,
          width,
          height,
          channels: 3,
          colorModel: 'rgb',
          bitDepth: 8,
          data: rgb,
          actualMin: min,
          actualMax: max,
          frameIndex: 0,
          totalFrames: 1
        };
      }

      const rgba = new Uint8Array(pixelCount * 4);
      rgba.set(rgbaSrc);
      const { min, max } = computeMinMax(rgba, 4);
      return {
        filePath,
        fileName,
        format,
        isRaw: false,
        width,
        height,
        channels: 4,
        colorModel: 'rgba',
        bitDepth: 8,
        data: rgba,
        actualMin: min,
        actualMax: max,
        frameIndex: 0,
        totalFrames: 1
      };
    } finally {
      bitmap.close();
    }
  }

  return decodeStandardBufferFallback(bytes, filePath, fileName);
}

/**
 * Load and decode an image file (RAW via main-process frame reader, or standard image bytes)
 * through `window.electronAPI`.
 */
export async function decodeImageFile(
  filePath: string,
  rawConfig: RawParseConfig,
  frameIndex = 0
): Promise<
  | { ok: true; frame: DecodedImageFrame }
  | { ok: false; rawError: RawReadError }
  | { ok: false; error: string }
> {
  const fileName = filePath.split(/[\\/]/).pop() ?? filePath;
  const ext = getExtension(fileName);

  if (isRawExtension(ext)) {
    try {
      const res = await window.electronAPI.readRawFrame(
        filePath,
        rawConfig,
        frameIndex
      );
      if (!res.ok) {
        return { ok: false, rawError: res.error };
      }

      const sampleType = resolveSampleType(rawConfig);
      const { min, max } = computeMinMax(res.data, 1);
      return {
        ok: true,
        frame: {
          filePath,
          fileName,
          format: 'raw',
          isRaw: true,
          width: rawConfig.width,
          height: rawConfig.height,
          channels: 1,
          colorModel: 'gray',
          bitDepth: bitDepthForSampleType(sampleType),
          sampleType,
          data: res.data,
          actualMin: min,
          actualMax: max,
          frameIndex: res.frameIndex,
          totalFrames: res.totalFrames,
          hasTrailingBytes: res.hasTrailingBytes,
          remainderBytes: res.remainderBytes
        }
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err)
      };
    }
  }

  if (isVideoExtension(ext)) {
    try {
      const res = await window.electronAPI.readVideoFrame(filePath, frameIndex);
      if (!res.ok) {
        return { ok: false, error: res.error.message };
      }

      const { min, max } = computeMinMax(res.data, res.channels);
      return {
        ok: true,
        frame: {
          filePath,
          fileName,
          format: normalizeFormatName(ext),
          isRaw: false,
          isVideo: true,
          videoCodec: res.codec,
          videoFps: res.fps,
          videoPixFmt: res.pixFmt,
          width: res.width,
          height: res.height,
          channels: res.channels,
          colorModel: res.channels === 1 ? 'gray' : 'rgb',
          bitDepth: res.bitDepth,
          sampleType: res.sampleType,
          data: res.data,
          actualMin: min,
          actualMax: max,
          frameIndex: res.frameIndex,
          totalFrames: res.totalFrames
        }
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err)
      };
    }
  }

  try {
    const bytes = await window.electronAPI.readFileBytes(filePath);
    const frame = await decodeStandardBytes(bytes, filePath, fileName);
    return { ok: true, frame };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}
