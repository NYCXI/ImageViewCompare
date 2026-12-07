import fs from 'node:fs';
import {
  bytesPerSample,
  isFloatSampleType,
  resolveSampleType,
  sampleTypeLabel
} from '../shared/constants';
import { suggestResolutionsForSize } from '../shared/rawInference';
import type {
  RawGlobalMinMaxResult,
  RawGlobalScanProgress,
  RawParseConfig,
  RawReadResult
} from '../shared/types';

const FLOAT16_TO_FLOAT32_TABLE = (() => {
  const table = new Float32Array(65536);
  for (let bits = 0; bits < 65536; bits++) {
    const sign = (bits >>> 15) & 1;
    const exp = (bits >>> 10) & 0x1f;
    const frac = bits & 0x3ff;
    let val: number;
    if (exp === 0) {
      val =
        frac === 0
          ? sign
            ? -0
            : 0
          : (sign ? -1 : 1) * Math.pow(2, -14) * (frac / 1024);
    } else if (exp === 0x1f) {
      val = frac !== 0 ? Number.NaN : sign ? -Infinity : Infinity;
    } else {
      val = (sign ? -1 : 1) * Math.pow(2, exp - 15) * (1 + frac / 1024);
    }
    table[bits] = val;
  }
  return table;
})();

/**
 * Read a single frame of YUV400 / grayscale RAW data from disk at the given 0-based frame index.
 * Reads only the required frame bytes via positioned file read.
 */
export async function readRawFrameFromFile(
  filePath: string,
  config: RawParseConfig,
  frameIndex: number
): Promise<RawReadResult> {
  const { width, height, endian } = config;

  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return {
      ok: false,
      error: {
        code: 'INVALID_DIMENSIONS',
        message: `Invalid RAW dimensions: ${width}x${height}. Width and height must be positive integers.`,
        fileSize: 0,
        expectedBytes: 0,
        suggestedResolutions: []
      }
    };
  }

  const sampleType = resolveSampleType(config);
  const bpp = bytesPerSample(sampleType);
  const pixelCount = width * height;
  const frameBytes = pixelCount * bpp;

  let handle: fs.promises.FileHandle | null = null;
  try {
    handle = await fs.promises.open(filePath, 'r');
    const stat = await handle.stat();

    if (stat.size < frameBytes) {
      return {
        ok: false,
        error: {
          code: 'FILE_TOO_SMALL',
          message: `File size (${stat.size} bytes) is smaller than one ${width}x${height} ${sampleTypeLabel(sampleType)} frame (${frameBytes} bytes).`,
          fileSize: stat.size,
          expectedBytes: frameBytes,
          suggestedResolutions: suggestResolutionsForSize(stat.size)
        }
      };
    }

    const totalFrames = Math.floor(stat.size / frameBytes);
    const remainderBytes = stat.size % frameBytes;
    const normalizedIndex = Number.isFinite(frameIndex) ? Math.trunc(frameIndex) : 0;
    const safeFrame = Math.max(0, Math.min(normalizedIndex, totalFrames - 1));
    const offset = safeFrame * frameBytes;

    const buf = Buffer.allocUnsafe(frameBytes);
    let totalRead = 0;
    while (totalRead < frameBytes) {
      const { bytesRead } = await handle.read(
        buf,
        totalRead,
        frameBytes - totalRead,
        offset + totalRead
      );
      if (bytesRead === 0) {
        return {
          ok: false,
          error: {
            code: 'IO_ERROR',
            message: `Unexpected EOF while reading frame ${safeFrame} (read ${totalRead} of ${frameBytes} bytes).`,
            fileSize: stat.size,
            expectedBytes: frameBytes,
            suggestedResolutions: []
          }
        };
      }
      totalRead += bytesRead;
    }

    let data: Uint8Array | Uint16Array | Float32Array;
    if (sampleType === 'uint8') {
      data = new Uint8Array(
        buf.buffer.slice(buf.byteOffset, buf.byteOffset + frameBytes)
      );
    } else if (sampleType === 'uint16') {
      const out = new Uint16Array(pixelCount);
      if (endian === 'le') {
        for (let i = 0; i < pixelCount; i++) {
          out[i] = buf[2 * i] | (buf[2 * i + 1] << 8);
        }
      } else {
        for (let i = 0; i < pixelCount; i++) {
          out[i] = (buf[2 * i] << 8) | buf[2 * i + 1];
        }
      }
      data = out;
    } else if (sampleType === 'float16') {
      const out = new Float32Array(pixelCount);
      if (endian === 'le') {
        for (let i = 0; i < pixelCount; i++) {
          const u16 = buf[2 * i] | (buf[2 * i + 1] << 8);
          out[i] = FLOAT16_TO_FLOAT32_TABLE[u16];
        }
      } else {
        for (let i = 0; i < pixelCount; i++) {
          const u16 = (buf[2 * i] << 8) | buf[2 * i + 1];
          out[i] = FLOAT16_TO_FLOAT32_TABLE[u16];
        }
      }
      data = out;
    } else {
      const out = new Float32Array(pixelCount);
      const view = new DataView(buf.buffer, buf.byteOffset, frameBytes);
      const littleEndian = endian === 'le';
      for (let i = 0; i < pixelCount; i++) {
        out[i] = view.getFloat32(i * 4, littleEndian);
      }
      data = out;
    }

    return {
      ok: true,
      data,
      totalFrames,
      frameIndex: safeFrame,
      hasTrailingBytes: remainderBytes > 0,
      remainderBytes,
      fileSize: stat.size
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      error: {
        code: 'IO_ERROR',
        message: `Failed to read RAW file: ${message}`,
        fileSize: 0,
        expectedBytes: frameBytes,
        suggestedResolutions: []
      }
    };
  } finally {
    if (handle !== null) {
      await handle.close();
    }
  }
}

/**
 * Streamingly scan all valid complete frames of a YUV400 / RAW file to find exact global min/max
 * pixel values without loading the entire multi-frame file into memory.
 */
export async function scanRawGlobalMinMaxFromFile(
  filePath: string,
  config: RawParseConfig,
  options?: {
    chunkBytes?: number;
    isCancelled?: () => boolean;
    onProgress?: (info: Omit<RawGlobalScanProgress, 'scanId'>) => void;
  }
): Promise<RawGlobalMinMaxResult> {
  const { width, height, endian } = config;

  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return {
      ok: false,
      error: {
        code: 'INVALID_DIMENSIONS',
        message: `Invalid RAW dimensions: ${width}x${height}. Width and height must be positive integers.`,
        fileSize: 0,
        expectedBytes: 0,
        suggestedResolutions: []
      }
    };
  }

  const sampleType = resolveSampleType(config);
  const bpp = bytesPerSample(sampleType);
  const isFloat = isFloatSampleType(sampleType);
  const frameBytes = width * height * bpp;
  // Ensure chunkSize is always a multiple of bpp so multi-byte samples never split across chunks
  const rawChunk = options?.chunkBytes ?? 4 * 1024 * 1024;
  const chunkSize = Math.max(bpp, Math.floor(rawChunk / bpp) * bpp);

  let handle: fs.promises.FileHandle | null = null;
  try {
    handle = await fs.promises.open(filePath, 'r');
    const stat = await handle.stat();

    if (stat.size < frameBytes) {
      return {
        ok: false,
        error: {
          code: 'FILE_TOO_SMALL',
          message: `File size (${stat.size} bytes) is smaller than one ${width}x${height} ${sampleTypeLabel(sampleType)} frame (${frameBytes} bytes).`,
          fileSize: stat.size,
          expectedBytes: frameBytes,
          suggestedResolutions: suggestResolutionsForSize(stat.size)
        }
      };
    }

    const totalFrames = Math.floor(stat.size / frameBytes);
    const validBytes = totalFrames * frameBytes;
    const buf = Buffer.allocUnsafe(chunkSize);

    let min = Infinity;
    let max = -Infinity;
    let offset = 0;
    let lastEmitAt = 0;

    while (offset < validBytes) {
      if (options?.isCancelled?.()) {
        return { ok: false, cancelled: true };
      }

      const targetRead = Math.min(chunkSize, validBytes - offset);
      let chunkRead = 0;
      while (chunkRead < targetRead) {
        if (options?.isCancelled?.()) {
          return { ok: false, cancelled: true };
        }
        const { bytesRead } = await handle.read(
          buf,
          chunkRead,
          targetRead - chunkRead,
          offset + chunkRead
        );
        if (bytesRead === 0) {
          return {
            ok: false,
            error: {
              code: 'IO_ERROR',
              message: `Unexpected EOF while scanning RAW file at byte ${offset + chunkRead}.`,
              fileSize: stat.size,
              expectedBytes: frameBytes,
              suggestedResolutions: []
            }
          };
        }
        chunkRead += bytesRead;
      }

      if (sampleType === 'uint8') {
        for (let i = 0; i < chunkRead; i++) {
          const v = buf[i];
          if (v < min) min = v;
          if (v > max) max = v;
        }
      } else if (sampleType === 'uint16') {
        if (endian === 'le') {
          for (let i = 0; i + 1 < chunkRead; i += 2) {
            const v = buf[i] | (buf[i + 1] << 8);
            if (v < min) min = v;
            if (v > max) max = v;
          }
        } else {
          for (let i = 0; i + 1 < chunkRead; i += 2) {
            const v = (buf[i] << 8) | buf[i + 1];
            if (v < min) min = v;
            if (v > max) max = v;
          }
        }
      } else if (sampleType === 'float16') {
        if (endian === 'le') {
          for (let i = 0; i + 1 < chunkRead; i += 2) {
            const u16 = buf[i] | (buf[i + 1] << 8);
            const v = FLOAT16_TO_FLOAT32_TABLE[u16];
            if (!Number.isFinite(v)) continue;
            if (v < min) min = v;
            if (v > max) max = v;
          }
        } else {
          for (let i = 0; i + 1 < chunkRead; i += 2) {
            const u16 = (buf[i] << 8) | buf[i + 1];
            const v = FLOAT16_TO_FLOAT32_TABLE[u16];
            if (!Number.isFinite(v)) continue;
            if (v < min) min = v;
            if (v > max) max = v;
          }
        }
      } else {
        const view = new DataView(buf.buffer, buf.byteOffset, chunkRead);
        const littleEndian = endian === 'le';
        for (let i = 0; i + 3 < chunkRead; i += 4) {
          const v = view.getFloat32(i, littleEndian);
          if (!Number.isFinite(v)) continue;
          if (v < min) min = v;
          if (v > max) max = v;
        }
      }

      offset += chunkRead;

      const now = Date.now();
      if (offset === validBytes || now - lastEmitAt >= 35) {
        lastEmitAt = now;
        options?.onProgress?.({
          loadedBytes: offset,
          totalBytes: validBytes,
          progress: validBytes > 0 ? offset / validBytes : 1,
          currentMin: min === Infinity ? 0 : min,
          currentMax: min === Infinity ? (isFloat ? 1 : 0) : max
        });
      }

      if (offset < validBytes) {
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
    }

    if (min === Infinity) {
      return {
        ok: true,
        min: 0,
        max: isFloat ? 1 : 0,
        totalFrames
      };
    }

    return {
      ok: true,
      min,
      max,
      totalFrames
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      error: {
        code: 'IO_ERROR',
        message: `Failed to scan RAW file: ${message}`,
        fileSize: 0,
        expectedBytes: frameBytes,
        suggestedResolutions: []
      }
    };
  } finally {
    if (handle !== null) {
      await handle.close();
    }
  }
}
