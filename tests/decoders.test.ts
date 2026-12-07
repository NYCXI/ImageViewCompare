import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-expect-error bmp-js does not ship TypeScript declarations
import bmp from 'bmp-js';
import { encode as encodePng } from 'fast-png';
import jpeg from 'jpeg-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readRawFrameFromFile, scanRawGlobalMinMaxFromFile } from '../src/main/rawReader';
import { inferRawConfigFromFilename } from '../src/shared/rawInference';
import {
  findFirstImageInDirectory,
  inspectPaths,
  readDirectory,
  readFileBytes
} from '../src/main/fsService';
import {
  computeMinMax,
  decodePngBuffer,
  decodeStandardBufferFallback
} from '../src/renderer/services/decoder';

describe('computeMinMax', () => {
  it('computes exact min and max for 1-channel and 3-channel buffers', () => {
    const gray = new Uint16Array([120, 4095, 5, 65000]);
    expect(computeMinMax(gray, 1)).toEqual({ min: 5, max: 65000 });

    const rgb = new Uint8Array([10, 20, 30, 200, 5, 180]);
    expect(computeMinMax(rgb, 3)).toEqual({ min: 5, max: 200 });
  });

  it('ignores alpha channel (i % 4 === 3) when channels === 4', () => {
    const rgba16 = new Uint16Array([
      100, 200, 300, 65535, // alpha = 65535 must be ignored
      400, 500, 600, 0 // alpha = 0 must be ignored
    ]);
    expect(computeMinMax(rgba16, 4)).toEqual({ min: 100, max: 600 });
  });

  it('computes exact min and max for Float32Array with negative, [0, 1], and non-finite values', () => {
    const negAndSmall = new Float32Array([-12.5, -0.25, 0.0, 0.125, 0.999, 3.75]);
    expect(computeMinMax(negAndSmall, 1)).toEqual({ min: -12.5, max: 3.75 });

    const unitRange = new Float32Array([0.001, 0.25, 0.5, 0.875]);
    const unitRes = computeMinMax(unitRange, 1);
    expect(unitRes.min).toBeCloseTo(0.001, 6);
    expect(unitRes.max).toBeCloseTo(0.875, 6);

    const withNonFinite = new Float32Array([
      Number.NaN,
      Infinity,
      -0.5,
      -Infinity,
      0.75,
      Number.NaN
    ]);
    expect(computeMinMax(withNonFinite, 1)).toEqual({ min: -0.5, max: 0.75 });

    const rgbaFloat = new Float32Array([
      Number.NaN, 0.1, 0.9, -999, // alpha = -999 ignored
      -0.25, Infinity, 0.4, 999 // alpha = 999 ignored
    ]);
    const rgbaRes = computeMinMax(rgbaFloat, 4);
    expect(rgbaRes.min).toBeCloseTo(-0.25, 6);
    expect(rgbaRes.max).toBeCloseTo(0.9, 6);

    const allNonFinite = new Float32Array([Number.NaN, Infinity, -Infinity]);
    expect(computeMinMax(allNonFinite, 1)).toEqual({ min: 0, max: 1 });
    expect(computeMinMax(new Float32Array(0), 1)).toEqual({ min: 0, max: 1 });
  });
});

describe('PNG decoding (fast-png)', () => {
  it('round-trips 16-bit grayscale PNG preserving exact Uint16 values', () => {
    const width = 3;
    const height = 2;
    const src = new Uint16Array([0, 1023, 4095, 16383, 32768, 65535]);
    const pngBytes = encodePng({
      width,
      height,
      depth: 16,
      channels: 1,
      data: src
    });

    const frame = decodePngBuffer(pngBytes, '/tmp/gray16.png', 'gray16.png');
    expect(frame.width).toBe(width);
    expect(frame.height).toBe(height);
    expect(frame.bitDepth).toBe(16);
    expect(frame.channels).toBe(1);
    expect(frame.colorModel).toBe('gray');
    expect(frame.data).toBeInstanceOf(Uint16Array);
    expect(Array.from(frame.data)).toEqual(Array.from(src));
    expect(frame.actualMin).toBe(0);
    expect(frame.actualMax).toBe(65535);
  });

  it('round-trips 16-bit RGBA PNG and excludes alpha from actualMin/actualMax', () => {
    const width = 2;
    const height = 1;
    const src = new Uint16Array([
      150, 2500, 40000, 65535,
      100, 12000, 30000, 0
    ]);
    const pngBytes = encodePng({
      width,
      height,
      depth: 16,
      channels: 4,
      data: src
    });

    const frame = decodePngBuffer(pngBytes, '/tmp/rgba16.png', 'rgba16.png');
    expect(frame.bitDepth).toBe(16);
    expect(frame.channels).toBe(4);
    expect(frame.colorModel).toBe('rgba');
    expect(frame.data).toBeInstanceOf(Uint16Array);
    expect(Array.from(frame.data)).toEqual(Array.from(src));
    expect(frame.actualMin).toBe(100);
    expect(frame.actualMax).toBe(40000);
  });

  it('expands 8-bit Gray+Alpha (channels=2) PNG to 4-channel RGBA', () => {
    const src = new Uint8Array([
      40, 255,
      200, 10
    ]);
    const pngBytes = encodePng({
      width: 2,
      height: 1,
      depth: 8,
      channels: 2,
      data: src
    });

    const frame = decodePngBuffer(pngBytes, '/tmp/ga.png', 'ga.png');
    expect(frame.channels).toBe(4);
    expect(frame.colorModel).toBe('rgba');
    expect(frame.bitDepth).toBe(8);
    expect(Array.from(frame.data)).toEqual([
      40, 40, 40, 255,
      200, 200, 200, 10
    ]);
    expect(frame.actualMin).toBe(40);
    expect(frame.actualMax).toBe(200);
  });

  it('expands sub-8-bit (4-bit) grayscale PNG to [0..255] Uint8Array', () => {
    // 2x1 4-bit grayscale: pixel 0 = 0 (0x0), pixel 1 = 15 (0xF) -> byte 0x0F
    const pngBytes = encodePng({
      width: 2,
      height: 1,
      depth: 4,
      channels: 1,
      data: new Uint8Array([0x0f])
    });

    const frame = decodePngBuffer(pngBytes, '/tmp/g4.png', 'g4.png');
    expect(frame.bitDepth).toBe(8);
    expect(frame.channels).toBe(1);
    expect(Array.from(frame.data)).toEqual([0, 255]);
  });

  it('expands palette PNGs to RGB/RGBA', () => {
    const pngBytes = encodePng({
      width: 2,
      height: 1,
      depth: 8,
      channels: 1,
      data: new Uint8Array([0, 1]),
      palette: [
        [255, 0, 0],
        [0, 128, 255]
      ]
    });

    const frame = decodePngBuffer(pngBytes, '/tmp/pal.png', 'pal.png');
    expect(frame.bitDepth).toBe(8);
    expect(frame.channels).toBe(3);
    expect(frame.colorModel).toBe('rgb');
    expect(Array.from(frame.data)).toEqual([255, 0, 0, 0, 128, 255]);
  });
});

describe('BMP & JPEG buffer fallback decoding', () => {
  it('decodes BMP via bmp-js with exact RGB channel order (no R/B swap)', () => {
    const width = 2;
    const height = 2;
    // bmp.encode expects ABGR input buffer
    const abgrInput = Buffer.from([
      255, 0, 0, 255, // pure Red: R=255, G=0, B=0
      255, 0, 255, 0, // pure Green: R=0, G=255, B=0
      255, 255, 0, 0, // pure Blue: R=0, G=0, B=255
      255, 56, 34, 12 // custom: R=12, G=34, B=56
    ]);
    const encoded = bmp.encode({ data: abgrInput, width, height });
    const frame = decodeStandardBufferFallback(
      new Uint8Array(encoded.data),
      '/tmp/test.bmp',
      'test.bmp'
    );

    expect(frame.format).toBe('bmp');
    expect(frame.width).toBe(2);
    expect(frame.height).toBe(2);
    expect(frame.channels).toBe(3);
    expect(frame.colorModel).toBe('rgb');
    expect(Array.from(frame.data)).toEqual([
      255, 0, 0,
      0, 255, 0,
      0, 0, 255,
      12, 34, 56
    ]);
    expect(frame.actualMin).toBe(0);
    expect(frame.actualMax).toBe(255);
  });

  it('decodes JPEG via jpeg-js preserving Red vs Blue channel orientation', () => {
    const width = 16;
    const height = 8;
    const rgba = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        if (x < 8) {
          // Left half solid red
          rgba[idx] = 240;
          rgba[idx + 1] = 10;
          rgba[idx + 2] = 10;
          rgba[idx + 3] = 255;
        } else {
          // Right half solid blue
          rgba[idx] = 10;
          rgba[idx + 1] = 10;
          rgba[idx + 2] = 240;
          rgba[idx + 3] = 255;
        }
      }
    }

    const encoded = jpeg.encode({ data: rgba, width, height }, 100);
    const frame = decodeStandardBufferFallback(
      new Uint8Array(encoded.data),
      '/tmp/test.jpg',
      'test.jpg'
    );

    expect(frame.format).toBe('jpg');
    expect(frame.width).toBe(width);
    expect(frame.height).toBe(height);
    expect(frame.channels).toBe(3);
    expect(frame.colorModel).toBe('rgb');

    // Sample pixel (2, 4) -> red dominant
    const leftIdx = (4 * width + 2) * 3;
    expect(frame.data[leftIdx]).toBeGreaterThan(200);
    expect(frame.data[leftIdx + 2]).toBeLessThan(40);

    // Sample pixel (13, 4) -> blue dominant
    const rightIdx = (4 * width + 13) * 3;
    expect(frame.data[rightIdx]).toBeLessThan(40);
    expect(frame.data[rightIdx + 2]).toBeGreaterThan(200);
  });
});

describe('readRawFrameFromFile', () => {
  let tmpDir: string;

  beforeAll(async () => {
    tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'ivc-raw-test-'));
  });

  afterAll(async () => {
    await fs.promises.rm(tmpDir, { recursive: true, force: true });
  });

  it('reads 8-bit multi-frame YUV400 with trailing bytes warning metadata', async () => {
    const filePath = path.join(tmpDir, 'multi_4x3_u8.yuv');
    const frame0 = new Uint8Array(12).map((_, i) => i + 1);
    const frame1 = new Uint8Array(12).map((_, i) => i + 100);
    const frame2 = new Uint8Array(12).map((_, i) => 255 - i);
    const trailing = new Uint8Array([7, 8, 9, 10, 11]);
    const combined = Buffer.concat([frame0, frame1, frame2, trailing]);
    await fs.promises.writeFile(filePath, combined);

    const cfg = { width: 4, height: 3, bitDepth: 8 as const, endian: 'le' as const };
    const r0 = await readRawFrameFromFile(filePath, cfg, 0);
    expect(r0.ok).toBe(true);
    if (r0.ok) {
      expect(r0.totalFrames).toBe(3);
      expect(r0.frameIndex).toBe(0);
      expect(r0.hasTrailingBytes).toBe(true);
      expect(r0.remainderBytes).toBe(5);
      expect(r0.data).toBeInstanceOf(Uint8Array);
      expect(Array.from(r0.data)).toEqual(Array.from(frame0));
    }

    const r1 = await readRawFrameFromFile(filePath, cfg, 1);
    expect(r1.ok).toBe(true);
    if (r1.ok) {
      expect(r1.frameIndex).toBe(1);
      expect(Array.from(r1.data)).toEqual(Array.from(frame1));
    }

    // Out-of-bounds frameIndex clamps safely
    const rClamped = await readRawFrameFromFile(filePath, cfg, 99);
    expect(rClamped.ok).toBe(true);
    if (rClamped.ok) {
      expect(rClamped.frameIndex).toBe(2);
      expect(Array.from(rClamped.data)).toEqual(Array.from(frame2));
    }
  });

  it('reads 16-bit LE and BE multi-frame RAW files accurately', async () => {
    const width = 2;
    const height = 2;
    const f0 = [0x0102, 0x1234, 0xabcd, 0xffff];
    const f1 = [0x0000, 0x0400, 0x0fff, 0x7fff];

    // Little-endian file
    const lePath = path.join(tmpDir, 'test_2x2_u16le.raw');
    const leBuf = Buffer.alloc(16);
    [...f0, ...f1].forEach((val, idx) => leBuf.writeUInt16LE(val, idx * 2));
    await fs.promises.writeFile(lePath, leBuf);

    const leRes = await readRawFrameFromFile(
      lePath,
      { width, height, bitDepth: 16, endian: 'le' },
      1
    );
    expect(leRes.ok).toBe(true);
    if (leRes.ok) {
      expect(leRes.totalFrames).toBe(2);
      expect(leRes.hasTrailingBytes).toBe(false);
      expect(leRes.data).toBeInstanceOf(Uint16Array);
      expect(Array.from(leRes.data)).toEqual(f1);
    }

    // Big-endian file
    const bePath = path.join(tmpDir, 'test_2x2_u16be.raw');
    const beBuf = Buffer.alloc(16);
    [...f0, ...f1].forEach((val, idx) => beBuf.writeUInt16BE(val, idx * 2));
    await fs.promises.writeFile(bePath, beBuf);

    const beRes0 = await readRawFrameFromFile(
      bePath,
      { width, height, bitDepth: 16, endian: 'be' },
      0
    );
    expect(beRes0.ok).toBe(true);
    if (beRes0.ok) {
      expect(beRes0.data).toBeInstanceOf(Uint16Array);
      expect(Array.from(beRes0.data)).toEqual(f0);
    }
  });

  it('returns FILE_TOO_SMALL with suggestedResolutions when file is smaller than 1 frame', async () => {
    const smallPath = path.join(tmpDir, 'vga_8bit.raw');
    const exactVgaBytes = 640 * 480;
    await fs.promises.writeFile(smallPath, Buffer.alloc(exactVgaBytes));

    const res = await readRawFrameFromFile(
      smallPath,
      { width: 1920, height: 1080, bitDepth: 16, endian: 'le' },
      0
    );

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('FILE_TOO_SMALL');
      expect(res.error.fileSize).toBe(exactVgaBytes);
      expect(res.error.expectedBytes).toBe(1920 * 1080 * 2);
      expect(res.error.suggestedResolutions.length).toBeGreaterThan(0);
      // 640x480 @ 8-bit is exact match and largest fitting exact resolution
      expect(res.error.suggestedResolutions[0]).toEqual({
        width: 640,
        height: 480,
        bitDepth: 8
      });
    }
  });

  it('returns INVALID_DIMENSIONS for non-positive or non-integer sizes', async () => {
    const anyPath = path.join(tmpDir, 'vga_8bit.raw');
    const res = await readRawFrameFromFile(
      anyPath,
      { width: 0, height: 480, bitDepth: 8, endian: 'le' },
      0
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('INVALID_DIMENSIONS');
    }
  });

  it('scans multi-frame 16-bit LE & BE files for global min/max excluding trailing bytes and supports cancellation', async () => {
    const w = 4;
    const h = 4;
    const pixelsPerFrame = w * h;
    // 3 frames + 2 trailing invalid bytes [0xff, 0xff] that must be ignored (65535)
    const leBuf = Buffer.alloc(3 * pixelsPerFrame * 2 + 2, 0xff);
    for (let i = 0; i < pixelsPerFrame; i++) {
      leBuf.writeUInt16LE(500 + i, i * 2); // frame 0: [500..515]
      leBuf.writeUInt16LE(200 + i * 10, (pixelsPerFrame + i) * 2); // frame 1: [200..350]
      leBuf.writeUInt16LE(1000 + i * 50, (2 * pixelsPerFrame + i) * 2); // frame 2: [1000..1750]
    }
    const lePath = path.join(tmpDir, 'global_le_trailing.raw');
    await fs.promises.writeFile(lePath, leBuf);

    const progressEvents: number[] = [];
    const leRes = await scanRawGlobalMinMaxFromFile(
      lePath,
      { width: w, height: h, bitDepth: 16, endian: 'le' },
      {
        chunkBytes: 10, // small odd-ish chunk request -> clamped even (10), spans frame boundaries
        onProgress: (info) => {
          progressEvents.push(info.progress);
        }
      }
    );

    expect(leRes).toEqual({
      ok: true,
      min: 200,
      max: 1750,
      totalFrames: 3
    });
    expect(progressEvents.length).toBeGreaterThanOrEqual(1);
    expect(progressEvents[progressEvents.length - 1]).toBe(1);

    // Big-Endian multi-frame scan
    const beBuf = Buffer.alloc(2 * pixelsPerFrame * 2);
    for (let i = 0; i < pixelsPerFrame; i++) {
      beBuf.writeUInt16BE(400 + i, i * 2);
      beBuf.writeUInt16BE(9000 + i * 100, (pixelsPerFrame + i) * 2);
    }
    const bePath = path.join(tmpDir, 'global_be.raw');
    await fs.promises.writeFile(bePath, beBuf);

    const beRes = await scanRawGlobalMinMaxFromFile(
      bePath,
      { width: w, height: h, bitDepth: 16, endian: 'be' },
      { chunkBytes: 16 }
    );
    expect(beRes).toEqual({
      ok: true,
      min: 400,
      max: 10500,
      totalFrames: 2
    });

    // Mid-scan cancellation
    let checks = 0;
    const cancelRes = await scanRawGlobalMinMaxFromFile(
      lePath,
      { width: w, height: h, bitDepth: 16, endian: 'le' },
      {
        chunkBytes: 8,
        isCancelled: () => ++checks >= 2
      }
    );
    expect(cancelRes).toEqual({ ok: false, cancelled: true });
  });

  it('reads float16 LE and BE multi-frame RAW files with special IEEE-754 values', async () => {
    // 2x2 per frame, 2 frames
    // Frame 0: -1.5 (0xbe00), +0 (0x0000), -0 (0x8000), smallest subnormal 2^-24 (0x0001)
    // Frame 1: largest subnormal (0x03ff), 65504 (0x7bff), +Infinity (0x7c00), NaN (0x7e00)
    const f0Bits = [0xbe00, 0x0000, 0x8000, 0x0001];
    const f1Bits = [0x03ff, 0x7bff, 0x7c00, 0x7e00];
    const allBits = [...f0Bits, ...f1Bits];

    const lePath = path.join(tmpDir, 'test_2x2_fp16le.raw');
    const leBuf = Buffer.alloc(allBits.length * 2);
    allBits.forEach((bits, i) => leBuf.writeUInt16LE(bits, i * 2));
    await fs.promises.writeFile(lePath, leBuf);

    const cfgLe = {
      width: 2,
      height: 2,
      bitDepth: 16 as const,
      sampleType: 'float16' as const,
      endian: 'le' as const
    };

    const leRes0 = await readRawFrameFromFile(lePath, cfgLe, 0);
    expect(leRes0.ok).toBe(true);
    if (leRes0.ok) {
      expect(leRes0.totalFrames).toBe(2);
      expect(leRes0.frameIndex).toBe(0);
      expect(leRes0.data).toBeInstanceOf(Float32Array);
      expect(leRes0.data[0]).toBe(-1.5);
      expect(Object.is(leRes0.data[1], 0)).toBe(true);
      expect(Object.is(leRes0.data[2], -0)).toBe(true);
      expect(leRes0.data[3]).toBeCloseTo(Math.pow(2, -24), 12);
    }

    const leRes1 = await readRawFrameFromFile(lePath, cfgLe, 1);
    expect(leRes1.ok).toBe(true);
    if (leRes1.ok) {
      expect(leRes1.frameIndex).toBe(1);
      expect(leRes1.data).toBeInstanceOf(Float32Array);
      expect(leRes1.data[0]).toBeCloseTo(Math.pow(2, -14) * (1023 / 1024), 10);
      expect(leRes1.data[1]).toBe(65504);
      expect(leRes1.data[2]).toBe(Infinity);
      expect(Number.isNaN(leRes1.data[3])).toBe(true);
    }

    // Big-endian file
    const bePath = path.join(tmpDir, 'test_2x2_fp16be.raw');
    const beBuf = Buffer.alloc(allBits.length * 2);
    allBits.forEach((bits, i) => beBuf.writeUInt16BE(bits, i * 2));
    await fs.promises.writeFile(bePath, beBuf);

    const beRes1 = await readRawFrameFromFile(
      bePath,
      { ...cfgLe, endian: 'be' },
      1
    );
    expect(beRes1.ok).toBe(true);
    if (beRes1.ok) {
      expect(beRes1.data).toBeInstanceOf(Float32Array);
      expect(beRes1.data[0]).toBeCloseTo(Math.pow(2, -14) * (1023 / 1024), 10);
      expect(beRes1.data[1]).toBe(65504);
      expect(beRes1.data[2]).toBe(Infinity);
      expect(Number.isNaN(beRes1.data[3])).toBe(true);
    }
  });

  it('reads float32 LE and BE multi-frame RAW files accurately', async () => {
    const f0 = [-3.5, -0.125, 0.0, 0.25];
    const f1 = [0.75, 1.5, -100.25, 1234.5];
    const all = [...f0, ...f1];

    const lePath = path.join(tmpDir, 'test_2x2_fp32le.raw');
    const leBuf = Buffer.alloc(all.length * 4 + 2, 0xff); // 2 trailing bytes
    all.forEach((v, i) => leBuf.writeFloatLE(v, i * 4));
    await fs.promises.writeFile(lePath, leBuf);

    const leRes1 = await readRawFrameFromFile(
      lePath,
      { width: 2, height: 2, bitDepth: 32, sampleType: 'float32', endian: 'le' },
      1
    );
    expect(leRes1.ok).toBe(true);
    if (leRes1.ok) {
      expect(leRes1.totalFrames).toBe(2);
      expect(leRes1.frameIndex).toBe(1);
      expect(leRes1.hasTrailingBytes).toBe(true);
      expect(leRes1.remainderBytes).toBe(2);
      expect(leRes1.data).toBeInstanceOf(Float32Array);
      expect(Array.from(leRes1.data)).toEqual(f1);
    }

    const bePath = path.join(tmpDir, 'test_2x2_fp32be.raw');
    const beBuf = Buffer.alloc(all.length * 4);
    all.forEach((v, i) => beBuf.writeFloatBE(v, i * 4));
    await fs.promises.writeFile(bePath, beBuf);

    const beRes0 = await readRawFrameFromFile(
      bePath,
      { width: 2, height: 2, bitDepth: 32, sampleType: 'float32', endian: 'be' },
      0
    );
    expect(beRes0.ok).toBe(true);
    if (beRes0.ok) {
      expect(beRes0.totalFrames).toBe(2);
      expect(beRes0.frameIndex).toBe(0);
      expect(beRes0.hasTrailingBytes).toBe(false);
      expect(beRes0.data).toBeInstanceOf(Float32Array);
      expect(Array.from(beRes0.data)).toEqual(f0);
    }
  });

  it('scans multi-frame float16 and float32 (LE & BE) ignoring trailing bytes and NaN/Infinity', async () => {
    // float16 LE: 2 frames of 2x2 + 1 trailing byte (0xff)
    // Frame 0: -2.0 (0xc000), NaN (0x7e00), 0.5 (0x3800), +Inf (0x7c00)
    // Frame 1: -Inf (0xfc00), 3.5 (0x4300), -0.25 (0xb400), 1.0 (0x3c00)
    const fp16Bits = [0xc000, 0x7e00, 0x3800, 0x7c00, 0xfc00, 0x4300, 0xb400, 0x3c00];
    const fp16LePath = path.join(tmpDir, 'scan_fp16le.raw');
    const fp16LeBuf = Buffer.alloc(fp16Bits.length * 2 + 1, 0x7b);
    fp16Bits.forEach((b, i) => fp16LeBuf.writeUInt16LE(b, i * 2));
    await fs.promises.writeFile(fp16LePath, fp16LeBuf);

    const fp16LeRes = await scanRawGlobalMinMaxFromFile(
      fp16LePath,
      { width: 2, height: 2, bitDepth: 16, sampleType: 'float16', endian: 'le' },
      { chunkBytes: 5 } // odd chunk request -> aligned to 2-byte boundary (4)
    );
    expect(fp16LeRes).toEqual({
      ok: true,
      min: -2,
      max: 3.5,
      totalFrames: 2
    });

    // float16 BE
    const fp16BePath = path.join(tmpDir, 'scan_fp16be.raw');
    const fp16BeBuf = Buffer.alloc(fp16Bits.length * 2);
    fp16Bits.forEach((b, i) => fp16BeBuf.writeUInt16BE(b, i * 2));
    await fs.promises.writeFile(fp16BePath, fp16BeBuf);

    const fp16BeRes = await scanRawGlobalMinMaxFromFile(
      fp16BePath,
      { width: 2, height: 2, bitDepth: 16, sampleType: 'float16', endian: 'be' },
      { chunkBytes: 4 }
    );
    expect(fp16BeRes).toEqual({
      ok: true,
      min: -2,
      max: 3.5,
      totalFrames: 2
    });

    // float32 LE: 2 frames of 2x2 + 3 trailing bytes
    const fp32Vals = [
      Number.NaN, -4.5, Infinity, 0.125,
      -Infinity, 12.25, -0.5, Number.NaN
    ];
    const fp32LePath = path.join(tmpDir, 'scan_fp32le.raw');
    const fp32LeBuf = Buffer.alloc(fp32Vals.length * 4 + 3, 0xee);
    fp32Vals.forEach((v, i) => fp32LeBuf.writeFloatLE(v, i * 4));
    await fs.promises.writeFile(fp32LePath, fp32LeBuf);

    const fp32LeRes = await scanRawGlobalMinMaxFromFile(
      fp32LePath,
      { width: 2, height: 2, bitDepth: 32, sampleType: 'float32', endian: 'le' },
      { chunkBytes: 7 } // non-multiple-of-4 -> aligned to 4-byte boundary (4)
    );
    expect(fp32LeRes).toEqual({
      ok: true,
      min: -4.5,
      max: 12.25,
      totalFrames: 2
    });

    // float32 BE
    const fp32BePath = path.join(tmpDir, 'scan_fp32be.raw');
    const fp32BeBuf = Buffer.alloc(fp32Vals.length * 4 + 2, 0xaa);
    fp32Vals.forEach((v, i) => fp32BeBuf.writeFloatBE(v, i * 4));
    await fs.promises.writeFile(fp32BePath, fp32BeBuf);

    const fp32BeRes = await scanRawGlobalMinMaxFromFile(
      fp32BePath,
      { width: 2, height: 2, bitDepth: 32, sampleType: 'float32', endian: 'be' },
      { chunkBytes: 8 }
    );
    expect(fp32BeRes).toEqual({
      ok: true,
      min: -4.5,
      max: 12.25,
      totalFrames: 2
    });

    // All-NaN/Inf float32 file falls back to { min: 0, max: 1 }
    const allNanPath = path.join(tmpDir, 'scan_fp32_all_nan.raw');
    const allNanBuf = Buffer.alloc(4 * 4);
    [Number.NaN, Infinity, -Infinity, Number.NaN].forEach((v, i) =>
      allNanBuf.writeFloatLE(v, i * 4)
    );
    await fs.promises.writeFile(allNanPath, allNanBuf);

    const allNanRes = await scanRawGlobalMinMaxFromFile(
      allNanPath,
      { width: 2, height: 2, bitDepth: 32, sampleType: 'float32', endian: 'le' }
    );
    expect(allNanRes).toEqual({
      ok: true,
      min: 0,
      max: 1,
      totalFrames: 1
    });
  });
});

describe('inferRawConfigFromFilename', () => {
  const defaultFallback = {
    width: 640,
    height: 480,
    bitDepth: 16 as const,
    endian: 'le' as const
  };

  it('infers fp16, f16be, fp32, and float32_le sample types and endianness', () => {
    const fp16 = inferRawConfigFromFilename('capture_640x480_fp16.raw', defaultFallback);
    expect(fp16.inferredWidthHeight).toBe(true);
    expect(fp16.inferredBitDepth).toBe(true);
    expect(fp16.config).toEqual({
      width: 640,
      height: 480,
      bitDepth: 16,
      sampleType: 'float16',
      endian: 'le'
    });

    const f16be = inferRawConfigFromFilename('sensor_320x240_f16be.bin', defaultFallback);
    expect(f16be.inferredWidthHeight).toBe(true);
    expect(f16be.inferredBitDepth).toBe(true);
    expect(f16be.inferredEndian).toBe(true);
    expect(f16be.config).toEqual({
      width: 320,
      height: 240,
      bitDepth: 16,
      sampleType: 'float16',
      endian: 'be'
    });

    const fp32 = inferRawConfigFromFilename('depth_512x512_fp32.raw', defaultFallback);
    expect(fp32.inferredWidthHeight).toBe(true);
    expect(fp32.inferredBitDepth).toBe(true);
    expect(fp32.config).toEqual({
      width: 512,
      height: 512,
      bitDepth: 32,
      sampleType: 'float32',
      endian: 'le'
    });

    const float32Le = inferRawConfigFromFilename(
      'hdr_128x128_float32_le.bin',
      { ...defaultFallback, endian: 'be' }
    );
    expect(float32Le.inferredWidthHeight).toBe(true);
    expect(float32Le.inferredBitDepth).toBe(true);
    expect(float32Le.inferredEndian).toBe(true);
    expect(float32Le.config).toEqual({
      width: 128,
      height: 128,
      bitDepth: 32,
      sampleType: 'float32',
      endian: 'le'
    });
  });

  it('reverts from float fallback back to uint16 or uint8 when integer bit-depth token is present', () => {
    const floatFallback = {
      width: 640,
      height: 480,
      bitDepth: 32 as const,
      sampleType: 'float32' as const,
      endian: 'le' as const
    };

    const backToU16 = inferRawConfigFromFilename('frame_800x600_16bit.raw', floatFallback);
    expect(backToU16.inferredBitDepth).toBe(true);
    expect(backToU16.config).toEqual({
      width: 800,
      height: 600,
      bitDepth: 16,
      endian: 'le'
    });
    expect(backToU16.config.sampleType).toBeUndefined();

    const backToU8 = inferRawConfigFromFilename('frame_800x600_u8.yuv', floatFallback);
    expect(backToU8.inferredBitDepth).toBe(true);
    expect(backToU8.config).toEqual({
      width: 800,
      height: 600,
      bitDepth: 8,
      endian: 'le'
    });
    expect(backToU8.config.sampleType).toBeUndefined();
  });
});

describe('fsService', () => {
  let fsTmpDir: string;

  beforeAll(async () => {
    fsTmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'ivc-fs-test-'));
    await fs.promises.writeFile(path.join(fsTmpDir, '.hidden.png'), Buffer.from([1]));
    await fs.promises.writeFile(path.join(fsTmpDir, 'notes.txt'), 'ignore');
    await fs.promises.mkdir(path.join(fsTmpDir, '.git'));
    await fs.promises.mkdir(path.join(fsTmpDir, 'sub2'));
    await fs.promises.mkdir(path.join(fsTmpDir, 'sub10'));
    await fs.promises.mkdir(path.join(fsTmpDir, 'sub2', 'nested'));
    await fs.promises.writeFile(
      path.join(fsTmpDir, 'sub2', 'nested', 'deep_10.png'),
      Buffer.from([9, 8, 7])
    );
    await fs.promises.writeFile(
      path.join(fsTmpDir, 'sub2', 'nested', 'deep_2.png'),
      Buffer.from([4, 5, 6])
    );
  });

  afterAll(async () => {
    await fs.promises.rm(fsTmpDir, { recursive: true, force: true });
  });

  it('lists non-hidden directories and supported files in natural order', async () => {
    const listing = await readDirectory(fsTmpDir);
    expect(listing.dirs.map((d) => d.name)).toEqual(['sub2', 'sub10']);
    expect(listing.files).toEqual([]);

    const nestedListing = await readDirectory(path.join(fsTmpDir, 'sub2', 'nested'));
    expect(nestedListing.files.map((f) => f.name)).toEqual(['deep_2.png', 'deep_10.png']);
  });

  it('finds first image via depth-2 BFS when root has no images', async () => {
    const found = await findFirstImageInDirectory(fsTmpDir);
    expect(found).toBe(path.join(fsTmpDir, 'sub2', 'nested', 'deep_2.png'));
  });

  it('inspects file and directory paths and reads raw bytes', async () => {
    const targetFile = path.join(fsTmpDir, 'sub2', 'nested', 'deep_2.png');
    const info = await inspectPaths([fsTmpDir, targetFile]);
    expect(info).toEqual([
      { path: fsTmpDir, isDirectory: true, parentDir: fsTmpDir },
      {
        path: targetFile,
        isDirectory: false,
        parentDir: path.dirname(targetFile)
      }
    ]);

    const bytes = await readFileBytes(targetFile);
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(Array.from(bytes)).toEqual([4, 5, 6]);
  });
});
