import fs from 'node:fs';
import { suggestResolutionsForSize } from '../shared/rawInference';
import type {
  RawGlobalMinMaxResult,
  RawGlobalScanProgress,
  RawParseConfig,
  RawReadResult
} from '../shared/types';

/**
 * Read a single frame of YUV400 / grayscale RAW data from disk at the given 0-based frame index.
 * Reads only the required frame bytes via positioned file read.
 */
export async function readRawFrameFromFile(
  filePath: string,
  config: RawParseConfig,
  frameIndex: number
): Promise<RawReadResult> {
  const { width, height, bitDepth, endian } = config;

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

  const pixelCount = width * height;
  const bytesPerPixel = bitDepth === 16 ? 2 : 1;
  const frameBytes = pixelCount * bytesPerPixel;

  let handle: fs.promises.FileHandle | null = null;
  try {
    handle = await fs.promises.open(filePath, 'r');
    const stat = await handle.stat();

    if (stat.size < frameBytes) {
      return {
        ok: false,
        error: {
          code: 'FILE_TOO_SMALL',
          message: `File size (${stat.size} bytes) is smaller than one ${width}x${height} ${bitDepth}-bit frame (${frameBytes} bytes).`,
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

    if (bitDepth === 8) {
      const data = new Uint8Array(
        buf.buffer.slice(buf.byteOffset, buf.byteOffset + frameBytes)
      );
      return {
        ok: true,
        data,
        totalFrames,
        frameIndex: safeFrame,
        hasTrailingBytes: remainderBytes > 0,
        remainderBytes,
        fileSize: stat.size
      };
    }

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

    return {
      ok: true,
      data: out,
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
  const { width, height, bitDepth, endian } = config;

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

  const bytesPerPixel = bitDepth === 16 ? 2 : 1;
  const frameBytes = width * height * bytesPerPixel;
  // Ensure chunkSize is always an even number of bytes >= 2 so 16-bit samples never split across chunks
  const rawChunk = options?.chunkBytes ?? 4 * 1024 * 1024;
  const chunkSize = Math.max(2, rawChunk & ~1);

  let handle: fs.promises.FileHandle | null = null;
  try {
    handle = await fs.promises.open(filePath, 'r');
    const stat = await handle.stat();

    if (stat.size < frameBytes) {
      return {
        ok: false,
        error: {
          code: 'FILE_TOO_SMALL',
          message: `File size (${stat.size} bytes) is smaller than one ${width}x${height} ${bitDepth}-bit frame (${frameBytes} bytes).`,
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

      if (bitDepth === 8) {
        for (let i = 0; i < chunkRead; i++) {
          const v = buf[i];
          if (v < min) min = v;
          if (v > max) max = v;
        }
      } else if (endian === 'le') {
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

      offset += chunkRead;

      const now = Date.now();
      if (offset === validBytes || now - lastEmitAt >= 35) {
        lastEmitAt = now;
        options?.onProgress?.({
          loadedBytes: offset,
          totalBytes: validBytes,
          progress: validBytes > 0 ? offset / validBytes : 1,
          currentMin: min === Infinity ? 0 : min,
          currentMax: max === -Infinity ? 0 : max
        });
      }

      if (offset < validBytes) {
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
    }

    return {
      ok: true,
      min: min === Infinity ? 0 : min,
      max: max === -Infinity ? 0 : max,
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
