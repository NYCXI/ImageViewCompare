import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { encode as encodePng } from 'fast-png';
import jpeg from 'jpeg-js';
import bmp from 'bmp-js';

const outDir = path.resolve('sample_data');
fs.mkdirSync(outDir, { recursive: true });

// 1. 8-bit RGB PNG (320x240)
{
  const w = 320;
  const h = 240;
  const data = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      const inCircle = Math.hypot(x - 160, y - 120) < 55;
      data[i] = inCircle ? 240 : Math.round((x / (w - 1)) * 255);
      data[i + 1] = inCircle ? 120 : Math.round((y / (h - 1)) * 255);
      data[i + 2] = inCircle ? 40 : 128;
    }
  }
  fs.writeFileSync(
    path.join(outDir, '01_gradient_8bit.png'),
    encodePng({ width: w, height: h, channels: 3, depth: 8, data })
  );
}

// 2. 8-bit JPEG (320x240)
{
  const w = 320;
  const h = 240;
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const inCircle = Math.hypot(x - 160, y - 120) < 55;
      rgba[i] = inCircle ? 235 : Math.round((x / (w - 1)) * 240);
      rgba[i + 1] = inCircle ? 130 : Math.round((y / (h - 1)) * 240);
      rgba[i + 2] = inCircle ? 50 : 140;
      rgba[i + 3] = 255;
    }
  }
  const encoded = jpeg.encode({ data: rgba, width: w, height: h }, 92);
  fs.writeFileSync(path.join(outDir, '02_photo_like_8bit.jpg'), encoded.data);
}

// 3. 8-bit BMP (160x120 - smaller resolution for cross-resolution compare tests)
{
  const w = 160;
  const h = 120;
  // bmp-js expects ABGR byte layout per pixel
  const abgr = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const checker = ((Math.floor(x / 16) + Math.floor(y / 16)) & 1) === 0;
      const r = checker ? 220 : 40;
      const g = Math.round((y / (h - 1)) * 220);
      const b = checker ? 60 : 210;
      abgr[i] = 255;
      abgr[i + 1] = b;
      abgr[i + 2] = g;
      abgr[i + 3] = r;
    }
  }
  const rawBmp = bmp.encode({ data: abgr, width: w, height: h });
  fs.writeFileSync(path.join(outDir, '03_checker_8bit.bmp'), rawBmp.data);
}

// 4. 16-bit Grayscale PNG (320x240, values in 200..4095 to test 12-bit-in-16-bit normalization)
{
  const w = 320;
  const h = 240;
  const data = new Uint16Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const base = 200 + Math.round((x / (w - 1)) * 3400);
      const ring = Math.abs(Math.hypot(x - 160, y - 120) - 50) < 6 ? 495 : 0;
      data[y * w + x] = base + ring;
    }
  }
  fs.writeFileSync(
    path.join(outDir, '04_hdr_gray_16bit.png'),
    encodePng({ width: w, height: h, channels: 1, depth: 16, data })
  );
}

// 5. 16-bit RGB PNG (320x240, full 0..65535 dynamic range)
{
  const w = 320;
  const h = 240;
  const data = new Uint16Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      data[i] = Math.round((x / (w - 1)) * 65535);
      data[i + 1] = Math.round((y / (h - 1)) * 65535);
      data[i + 2] = Math.round((((x + y) / (w + h - 2))) * 32768);
    }
  }
  fs.writeFileSync(
    path.join(outDir, '05_hdr_color_16bit.png'),
    encodePng({ width: w, height: h, channels: 3, depth: 16, data })
  );
}

// 6. Multi-frame 8-bit YUV400 (320x240, 3 frames)
{
  const w = 320;
  const h = 240;
  const frames = 3;
  const buf = Buffer.alloc(w * h * frames);
  for (let f = 0; f < frames; f++) {
    const offset = f * w * h;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const bar = Math.abs(x - (60 + f * 90)) < 18 ? 240 : 30;
        const grad = Math.round((y / (h - 1)) * 180);
        buf[offset + y * w + x] = Math.min(255, Math.max(bar, grad));
      }
    }
  }
  fs.writeFileSync(path.join(outDir, '06_seq_320x240_8bit.yuv'), buf);
}

// 7. Multi-frame 16-bit LE YUV400 (320x240, 4 frames)
{
  const w = 320;
  const h = 240;
  const frames = 4;
  const buf = Buffer.alloc(w * h * 2 * frames);
  for (let f = 0; f < frames; f++) {
    const frameBase = f * w * h * 2;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const val =
          x === 0 && y === 0
            ? 1000 + f * 500
            : Math.min(
                65535,
                Math.round(500 + f * 1500 + (x / (w - 1)) * 12000 + (y / (h - 1)) * 4000)
              );
        buf.writeUInt16LE(val, frameBase + (y * w + x) * 2);
      }
    }
  }
  fs.writeFileSync(path.join(outDir, '07_seq_320x240_16bit_le.raw'), buf);
}

// 8. Smaller 16-bit BE YUV400 (160x120, 1 frame) for cross-resolution & big-endian testing
{
  const w = 160;
  const h = 120;
  const buf = Buffer.alloc(w * h * 2);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const val = Math.round(1000 + (x / (w - 1)) * 14000 + (y / (h - 1)) * 2000);
      buf.writeUInt16BE(val, (y * w + x) * 2);
    }
  }
  fs.writeFileSync(path.join(outDir, '08_single_160x120_16bit_be.bin'), buf);
}

// 9. Multi-frame float32 LE RAW (160x120, 3 frames, range [-0.5, 1.5])
{
  const w = 160;
  const h = 120;
  const frames = 3;
  const buf = Buffer.alloc(w * h * 4 * frames);
  for (let f = 0; f < frames; f++) {
    const baseByte = f * w * h * 4;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const val = -0.5 + (x / (w - 1)) * 1.5 + f * 0.25;
        buf.writeFloatLE(val, baseByte + (y * w + x) * 4);
      }
    }
  }
  fs.writeFileSync(path.join(outDir, '09_seq_160x120_fp32_le.raw'), buf);
}

// 10. Multi-frame B-frame MP4 & 10-bit MKV (320x240, 12 frames) when bundled ffmpeg exists
{
  const binName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const osDir =
    process.platform === 'win32'
      ? `win-${process.arch}`
      : process.platform === 'darwin'
        ? `mac-${process.arch}`
        : `linux-${process.arch}`;
  const ffmpegCandidate = path.resolve('resources/ffmpeg', osDir, binName);
  const ffmpegBin = fs.existsSync(ffmpegCandidate) ? ffmpegCandidate : 'ffmpeg';

  const w = 320;
  const h = 240;
  const frames = 12;
  const rgbBuf = Buffer.alloc(w * h * 3 * frames);
  for (let f = 0; f < frames; f++) {
    const base = f * w * h * 3;
    const red = 20 + f * 18;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = base + (y * w + x) * 3;
        rgbBuf[idx] = red;
        rgbBuf[idx + 1] = Math.round((x / (w - 1)) * 220);
        rgbBuf[idx + 2] = Math.round((y / (h - 1)) * 220);
      }
    }
  }

  try {
    const mp4Path = path.join(outDir, '10_seq_320x240_h264.mp4');
    execFileSync(
      ffmpegBin,
      [
        '-y',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        '-s',
        `${w}x${h}`,
        '-r',
        '24',
        '-i',
        '-',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-g',
        '6',
        '-bf',
        '2',
        mp4Path
      ],
      { input: rgbBuf, stdio: ['pipe', 'ignore', 'ignore'] }
    );

    const mkvPath = path.join(outDir, '11_seq_320x240_10bit.mkv');
    execFileSync(
      ffmpegBin,
      [
        '-y',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        '-s',
        `${w}x${h}`,
        '-r',
        '24',
        '-i',
        '-',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p10le',
        '-g',
        '6',
        '-bf',
        '2',
        mkvPath
      ],
      { input: rgbBuf, stdio: ['pipe', 'ignore', 'ignore'] }
    );
  } catch (err) {
    console.warn('Skipped generating sample videos (ffmpeg unavailable):', err instanceof Error ? err.message : err);
  }
}

console.log(`Generated sample files in ${outDir}`);
