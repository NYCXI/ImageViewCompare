import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  clearVideoCaches,
  readVideoFrameFromFile,
  resolveFfmpegPath
} from '../src/main/videoReader';
import { decodeImageFile } from '../src/renderer/services/decoder';
import { DEFAULT_RAW_CONFIG } from '../src/shared/constants';
import type { ElectronAPI } from '../src/shared/types';

function runFfmpegEncode(
  ffmpegPath: string,
  args: string[],
  inputBytes?: Buffer
): void {
  const res = spawnSync(ffmpegPath, args, {
    input: inputBytes,
    windowsHide: true
  });
  if (res.error) {
    throw res.error;
  }
  if (res.status !== 0) {
    const stderr = res.stderr ? res.stderr.toString('utf8') : '';
    throw new Error(`FFmpeg encode failed (code ${res.status}): ${stderr}`);
  }
}

function makeSolidRgb24Frames(
  width: number,
  height: number,
  frameCount: number,
  colorForFrame: (k: number) => [number, number, number]
): Buffer {
  const pixelCount = width * height;
  const frameBytes = pixelCount * 3;
  const buf = Buffer.allocUnsafe(frameCount * frameBytes);
  for (let k = 0; k < frameCount; k++) {
    const [r, g, b] = colorForFrame(k);
    const base = k * frameBytes;
    for (let i = 0; i < pixelCount; i++) {
      const off = base + i * 3;
      buf[off] = r;
      buf[off + 1] = g;
      buf[off + 2] = b;
    }
  }
  return buf;
}

function makeSolidRgb48LeFrames(
  width: number,
  height: number,
  frameCount: number,
  colorForFrame: (k: number) => [number, number, number]
): Buffer {
  const pixelCount = width * height;
  const frameBytes = pixelCount * 6;
  const buf = Buffer.allocUnsafe(frameCount * frameBytes);
  for (let k = 0; k < frameCount; k++) {
    const [r, g, b] = colorForFrame(k);
    const base = k * frameBytes;
    for (let i = 0; i < pixelCount; i++) {
      const off = base + i * 6;
      buf.writeUInt16LE(r, off);
      buf.writeUInt16LE(g, off + 2);
      buf.writeUInt16LE(b, off + 4);
    }
  }
  return buf;
}

function makeSolidGray8Frames(
  width: number,
  height: number,
  frameCount: number,
  valueForFrame: (k: number) => number
): Buffer {
  const frameBytes = width * height;
  const buf = Buffer.allocUnsafe(frameCount * frameBytes);
  for (let k = 0; k < frameCount; k++) {
    const val = valueForFrame(k);
    buf.fill(val, k * frameBytes, (k + 1) * frameBytes);
  }
  return buf;
}

function centerPixelChannel(
  data: Uint8Array | Uint16Array,
  width: number,
  height: number,
  channels: 1 | 3,
  channelIndex: number
): number {
  const cx = Math.floor(width / 2);
  const cy = Math.floor(height / 2);
  return data[(cy * width + cx) * channels + channelIndex];
}

describe('Video probing, B-frame exact seeking, 10-bit & grayscale decoding', () => {
  const width = 64;
  const height = 64;
  const totalFrames = 30;
  let ffmpegPath = '';
  let tmpDir = '';
  let bframeMp4Path = '';
  let bframeMkvPath = '';
  let hevc10MkvPath = '';
  let grayMkvPath = '';
  let nonVideoTxtPath = '';

  beforeAll(() => {
    ffmpegPath = resolveFfmpegPath();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ivc-video-test-'));

    bframeMp4Path = path.join(tmpDir, 'bframes.mp4');
    bframeMkvPath = path.join(tmpDir, 'bframes.mkv');
    hevc10MkvPath = path.join(tmpDir, 'hevc10.mkv');
    grayMkvPath = path.join(tmpDir, 'gray8.mkv');
    nonVideoTxtPath = path.join(tmpDir, 'not-a-video.txt');

    const rgbFrames = makeSolidRgb24Frames(width, height, totalFrames, (k) => [
      k * 8,
      64,
      128
    ]);

    runFfmpegEncode(
      ffmpegPath,
      [
        '-y',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        '-s',
        `${width}x${height}`,
        '-r',
        '25',
        '-i',
        '-',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv444p',
        '-crf',
        '10',
        '-g',
        '10',
        '-bf',
        '3',
        '-movflags',
        '+faststart',
        bframeMp4Path
      ],
      rgbFrames
    );

    runFfmpegEncode(
      ffmpegPath,
      [
        '-y',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        '-s',
        `${width}x${height}`,
        '-r',
        '25',
        '-i',
        '-',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv444p',
        '-crf',
        '10',
        '-g',
        '10',
        '-bf',
        '3',
        bframeMkvPath
      ],
      rgbFrames
    );

    const rgb48Frames = makeSolidRgb48LeFrames(width, height, 6, (k) => [
      8000 + k * 10000,
      24000,
      48000
    ]);
    runFfmpegEncode(
      ffmpegPath,
      [
        '-y',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb48le',
        '-s',
        `${width}x${height}`,
        '-r',
        '25',
        '-i',
        '-',
        '-c:v',
        'libx265',
        '-pix_fmt',
        'yuv420p10le',
        '-crf',
        '10',
        hevc10MkvPath
      ],
      rgb48Frames
    );

    const grayFrames = makeSolidGray8Frames(width, height, 6, (k) => 20 + k * 40);
    runFfmpegEncode(
      ffmpegPath,
      [
        '-y',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'gray',
        '-s',
        `${width}x${height}`,
        '-r',
        '25',
        '-i',
        '-',
        '-c:v',
        'ffv1',
        '-pix_fmt',
        'gray',
        grayMkvPath
      ],
      grayFrames
    );

    fs.writeFileSync(nonVideoTxtPath, 'hello, this is definitely not a video stream');
  });

  afterEach(() => {
    clearVideoCaches();
    delete (globalThis as { window?: unknown }).window;
  });

  afterAll(() => {
    clearVideoCaches();
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it.each([
    { label: 'MP4', getPath: () => bframeMp4Path },
    { label: 'MKV', getPath: () => bframeMkvPath }
  ])(
    'seeks frame-exactly across B-frames and backward steps in $label',
    async ({ getPath }) => {
      const videoPath = getPath();
      const jumpIndices = [0, 1, 2, 3, 9, 10, 11, 17, 20, 28, 29];
      const observedReds: number[] = [];

      for (const idx of jumpIndices) {
        const res = await readVideoFrameFromFile(videoPath, idx);
        expect(res.ok).toBe(true);
        if (!res.ok) continue;

        expect(res.totalFrames).toBe(totalFrames);
        expect(res.frameIndex).toBe(idx);
        expect(res.width).toBe(width);
        expect(res.height).toBe(height);
        expect(res.channels).toBe(3);
        expect(res.bitDepth).toBe(8);
        expect(res.sampleType).toBe('uint8');
        expect(res.data).toBeInstanceOf(Uint8Array);

        const actualR = centerPixelChannel(res.data, width, height, 3, 0);
        const expectedR = idx * 8;
        expect(Math.abs(actualR - expectedR)).toBeLessThanOrEqual(3);
        observedReds.push(actualR);
      }

      // Strictly monotonically increasing across jumpIndices -> zero frame drift
      for (let i = 1; i < observedReds.length; i++) {
        expect(observedReds[i]).toBeGreaterThan(observedReds[i - 1]);
      }

      // Backward step: 17 -> 16 -> 15 (triggers backward batch prefetch and hits cache on 15)
      const stepSequence = [17, 16, 15];
      for (const idx of stepSequence) {
        const res = await readVideoFrameFromFile(videoPath, idx);
        expect(res.ok).toBe(true);
        if (!res.ok) continue;
        expect(res.frameIndex).toBe(idx);
        const actualR = centerPixelChannel(res.data, width, height, 3, 0);
        expect(Math.abs(actualR - idx * 8)).toBeLessThanOrEqual(3);
      }
    }
  );

  it('decodes 10-bit HEVC (yuv420p10le) MKV as 16-bit Uint16Array RGB', async () => {
    const r0 = await readVideoFrameFromFile(hevc10MkvPath, 0);
    const r3 = await readVideoFrameFromFile(hevc10MkvPath, 3);

    expect(r0.ok).toBe(true);
    expect(r3.ok).toBe(true);
    if (!r0.ok || !r3.ok) return;

    expect(r0.bitDepth).toBe(16);
    expect(r0.sampleType).toBe('uint16');
    expect(r0.channels).toBe(3);
    expect(r0.totalFrames).toBe(6);
    expect(r0.data).toBeInstanceOf(Uint16Array);
    expect(r0.data.length).toBe(width * height * 3);

    const red0 = centerPixelChannel(r0.data, width, height, 3, 0);
    const green0 = centerPixelChannel(r0.data, width, height, 3, 1);
    const blue0 = centerPixelChannel(r0.data, width, height, 3, 2);
    const red3 = centerPixelChannel(r3.data, width, height, 3, 0);

    expect(Math.abs(red0 - 8000)).toBeLessThanOrEqual(600);
    expect(Math.abs(green0 - 24000)).toBeLessThanOrEqual(600);
    expect(Math.abs(blue0 - 48000)).toBeLessThanOrEqual(600);
    expect(Math.abs(red3 - (8000 + 3 * 10000))).toBeLessThanOrEqual(600);
    expect(red3).toBeGreaterThan(red0 + 25000);
  });

  it('decodes grayscale MKV as 1-channel 8-bit frame', async () => {
    const res = await readVideoFrameFromFile(grayMkvPath, 2);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.channels).toBe(1);
    expect(res.bitDepth).toBe(8);
    expect(res.sampleType).toBe('uint8');
    expect(res.totalFrames).toBe(6);
    expect(res.data).toBeInstanceOf(Uint8Array);
    expect(res.data.length).toBe(width * height);

    const luma = centerPixelChannel(res.data, width, height, 1, 0);
    expect(Math.abs(luma - (20 + 2 * 40))).toBeLessThanOrEqual(2);
  });

  it('integrates with renderer decodeImageFile for video files and reports errors gracefully', async () => {
    (globalThis as { window?: { electronAPI: Partial<ElectronAPI> } }).window = {
      electronAPI: {
        readVideoFrame: (filePath: string, frameIndex: number) =>
          readVideoFrameFromFile(filePath, frameIndex)
      }
    };

    const okRes = await decodeImageFile(bframeMp4Path, DEFAULT_RAW_CONFIG, 5);
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.frame.isRaw).toBe(false);
      expect(okRes.frame.isVideo).toBe(true);
      expect(okRes.frame.format).toBe('mp4');
      expect(okRes.frame.colorModel).toBe('rgb');
      expect(okRes.frame.channels).toBe(3);
      expect(okRes.frame.bitDepth).toBe(8);
      expect(okRes.frame.frameIndex).toBe(5);
      expect(okRes.frame.totalFrames).toBe(totalFrames);
      const r = centerPixelChannel(okRes.frame.data as Uint8Array, width, height, 3, 0);
      expect(Math.abs(r - 40)).toBeLessThanOrEqual(3);
    }

    const missingRes = await readVideoFrameFromFile(
      path.join(tmpDir, 'does-not-exist.mp4'),
      0
    );
    expect(missingRes.ok).toBe(false);
    if (!missingRes.ok) {
      expect(missingRes.error.code).toBe('IO_ERROR');
      expect(missingRes.error.message.length).toBeGreaterThan(0);
    }

    const invalidRes = await readVideoFrameFromFile(nonVideoTxtPath, 0);
    expect(invalidRes.ok).toBe(false);
    if (!invalidRes.ok) {
      expect(['NO_VIDEO_STREAM', 'DECODE_ERROR']).toContain(invalidRes.error.code);
      expect(invalidRes.error.message.length).toBeGreaterThan(0);
    }
  });
});
