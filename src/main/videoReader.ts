import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { VideoFrameResult, VideoReadError } from '../shared/types';

export interface VideoMeta {
  filePath: string;
  size: number;
  mtimeMs: number;
  width: number;
  height: number;
  codec: string;
  fps: number;
  pixFmt: string;
  outPixFmt: 'rgb24' | 'rgb48le' | 'gray' | 'gray16le';
  channels: 1 | 3;
  bitDepth: 8 | 16;
  sampleType: 'uint8' | 'uint16';
  startSec: number;
  totalFrames: number;
  ptsSec: Float64Array | null;
}

type VideoSuccessResult = Extract<VideoFrameResult, { ok: true }>;

interface CachedVideoFrame {
  bytes: number;
  result: VideoSuccessResult;
}

interface ActiveDecodeJob {
  proc: ChildProcess;
  cancelled: boolean;
  resolved: boolean;
}

class VideoReaderError extends Error {
  readonly code: VideoReadError['code'];

  constructor(code: VideoReadError['code'], message: string) {
    super(message);
    this.code = code;
    this.name = 'VideoReaderError';
  }
}

const MAX_META_ENTRIES = 24;
const MAX_FRAME_INDEX_FILE_BYTES = 300 * 1024 * 1024;
const MAX_CACHE_BYTES = 256 * 1024 * 1024;
const MAX_BATCH_BYTES = 48 * 1024 * 1024;
const MAX_BATCH_FRAMES = 12;
const BACKWARD_LOOKBACK = 7;

const metaCache = new Map<string, VideoMeta>();
const frameCache = new Map<string, CachedVideoFrame>();
let frameCacheBytes = 0;

const lastRequestedFrame = new Map<string, number>();
const activeProcs = new Map<string, Set<ActiveDecodeJob>>();

/**
 * Resolve the FFmpeg executable path across env override, packaged bundle, dev resources, and PATH.
 */
export function resolveFfmpegPath(): string {
  const envPath = process.env.IVC_FFMPEG_PATH;
  if (envPath && fs.existsSync(envPath)) {
    return envPath;
  }

  const binName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';

  if (process.resourcesPath) {
    const packagedPath = path.join(process.resourcesPath, 'bin', binName);
    if (fs.existsSync(packagedPath)) {
      return packagedPath;
    }
  }

  const osDir =
    process.platform === 'win32'
      ? `win-${process.arch}`
      : process.platform === 'darwin'
        ? `mac-${process.arch}`
        : `linux-${process.arch}`;

  const devCandidates = [
    path.resolve(process.cwd(), 'resources/ffmpeg', osDir, binName),
    path.resolve(__dirname, '../../resources/ffmpeg', osDir, binName)
  ];

  for (const candidate of devCandidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  return 'ffmpeg';
}

/**
 * Clear all in-memory video metadata and decoded frame caches and cancel any active decodes.
 */
export function clearVideoCaches(): void {
  for (const jobSet of activeProcs.values()) {
    for (const job of jobSet) {
      job.cancelled = true;
      try {
        job.proc.kill('SIGKILL');
      } catch {
        // Ignore already exited processes
      }
    }
  }
  activeProcs.clear();
  lastRequestedFrame.clear();
  frameCache.clear();
  frameCacheBytes = 0;
  metaCache.clear();
}

function getMetaCache(key: string): VideoMeta | undefined {
  const hit = metaCache.get(key);
  if (!hit) return undefined;
  metaCache.delete(key);
  metaCache.set(key, hit);
  return hit;
}

function setMetaCache(key: string, meta: VideoMeta): void {
  if (metaCache.has(key)) {
    metaCache.delete(key);
  } else if (metaCache.size >= MAX_META_ENTRIES) {
    const oldestKey = metaCache.keys().next().value;
    if (oldestKey !== undefined) {
      metaCache.delete(oldestKey);
    }
  }
  metaCache.set(key, meta);
}

function getFrameCache(key: string): VideoSuccessResult | undefined {
  const hit = frameCache.get(key);
  if (!hit) return undefined;
  frameCache.delete(key);
  frameCache.set(key, hit);
  return hit.result;
}

function setFrameCache(key: string, result: VideoSuccessResult): void {
  const bytes = result.data.byteLength;
  if (bytes > MAX_CACHE_BYTES) {
    return;
  }

  const existing = frameCache.get(key);
  if (existing) {
    frameCacheBytes -= existing.bytes;
    frameCache.delete(key);
  }

  while (frameCacheBytes + bytes > MAX_CACHE_BYTES && frameCache.size > 0) {
    const oldestKey = frameCache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldest = frameCache.get(oldestKey);
    frameCache.delete(oldestKey);
    if (oldest) {
      frameCacheBytes -= oldest.bytes;
    }
  }

  frameCache.set(key, { bytes, result });
  frameCacheBytes += bytes;
}

function splitTopLevelCommas(text: string): string[] {
  const parts: string[] = [];
  let parenDepth = 0;
  let bracketDepth = 0;
  let start = 0;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(') parenDepth++;
    else if (ch === ')' && parenDepth > 0) parenDepth--;
    else if (ch === '[') bracketDepth++;
    else if (ch === ']' && bracketDepth > 0) bracketDepth--;
    else if (ch === ',' && parenDepth === 0 && bracketDepth === 0) {
      parts.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(text.slice(start).trim());
  return parts.filter(Boolean);
}

interface ParsedStderrHeader {
  codec: string;
  pixFmt: string;
  width: number;
  height: number;
  fps: number;
  startSec: number;
  durationSec: number;
}

function parseStderrHeader(stderr: string): ParsedStderrHeader | null {
  const inputSection = stderr.split(/^Output #0/m)[0] ?? stderr;
  const streamMatch = inputSection.match(/^\s*Stream #0:\d+[^:]*:\s*Video:\s*(.+)$/m);
  if (!streamMatch) {
    return null;
  }

  const tokens = splitTopLevelCommas(streamMatch[1]);
  const codecToken = tokens[0] ?? '';
  const codec = codecToken.split(/[\s(]/)[0]?.trim() || 'unknown';

  let pixFmt = 'yuv420p';
  let width = 0;
  let height = 0;
  let fps = 0;
  let tbr = 0;

  for (let i = 1; i < tokens.length; i++) {
    const tok = tokens[i];
    if (i === 1 && !/^\d+x\d+/.test(tok)) {
      const cleaned = tok.replace(/\(.*$/, '').trim();
      if (cleaned) {
        pixFmt = cleaned;
      }
      continue;
    }

    if (width === 0 || height === 0) {
      const dimMatch = tok.match(/\b(\d+)x(\d+)\b/);
      if (dimMatch) {
        const w = Number.parseInt(dimMatch[1], 10);
        const h = Number.parseInt(dimMatch[2], 10);
        if (w > 0 && h > 0) {
          width = w;
          height = h;
        }
      }
    }

    const fpsMatch = tok.match(/([\d.]+)\s*fps\b/i);
    if (fpsMatch && fps === 0) {
      const parsed = Number.parseFloat(fpsMatch[1]);
      if (Number.isFinite(parsed) && parsed > 0) {
        fps = parsed;
      }
    }

    const tbrMatch = tok.match(/([\d.]+)\s*tbr\b/i);
    if (tbrMatch && tbr === 0) {
      const parsed = Number.parseFloat(tbrMatch[1]);
      if (Number.isFinite(parsed) && parsed > 0) {
        tbr = parsed;
      }
    }
  }

  let durationSec = 0;
  const durMatch = inputSection.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (durMatch) {
    const hours = Number.parseInt(durMatch[1], 10);
    const mins = Number.parseInt(durMatch[2], 10);
    const secs = Number.parseFloat(durMatch[3]);
    if (Number.isFinite(hours) && Number.isFinite(mins) && Number.isFinite(secs)) {
      durationSec = hours * 3600 + mins * 60 + secs;
    }
  }

  let startSec = 0;
  const startMatch = inputSection.match(/\bstart:\s*(-?\d+(?:\.\d+)?)/);
  if (startMatch) {
    const parsed = Number.parseFloat(startMatch[1]);
    if (Number.isFinite(parsed)) {
      startSec = parsed;
    }
  }

  return {
    codec,
    pixFmt,
    width,
    height,
    fps: fps > 0 ? fps : tbr > 0 ? tbr : 25,
    startSec,
    durationSec
  };
}

function mapPixelFormat(pixFmt: string): {
  outPixFmt: VideoMeta['outPixFmt'];
  channels: 1 | 3;
  bitDepth: 8 | 16;
  sampleType: 'uint8' | 'uint16';
} {
  const isGray = /^(?:gray|ya8|ya16|monob|monow)/i.test(pixFmt);
  const isHighBit = /(?:9|10|12|14|16)(?:le|be)?$|^p010|^p016|^xyz12/i.test(pixFmt);
  const outPixFmt: VideoMeta['outPixFmt'] = isGray
    ? isHighBit
      ? 'gray16le'
      : 'gray'
    : isHighBit
      ? 'rgb48le'
      : 'rgb24';

  return {
    outPixFmt,
    channels: isGray ? 1 : 3,
    bitDepth: isHighBit ? 16 : 8,
    sampleType: isHighBit ? 'uint16' : 'uint8'
  };
}

function runFfmpegCapture(
  ffmpegPath: string,
  args: string[]
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpegPath, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];

    proc.stdout.on('data', (chunk: Buffer) => {
      stdoutChunks.push(chunk);
    });
    proc.stderr.on('data', (chunk: Buffer) => {
      stderrChunks.push(chunk);
    });

    proc.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') {
        reject(
          new VideoReaderError(
            'FFMPEG_NOT_FOUND',
            `FFmpeg executable not found (${ffmpegPath}).`
          )
        );
      } else {
        reject(new VideoReaderError('DECODE_ERROR', err.message));
      }
    });

    proc.on('close', (code) => {
      resolve({
        code,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8')
      });
    });
  });
}

function parseFrameCrcStdout(stdout: string): {
  tbNum: number;
  tbDen: number;
  codecId?: string;
  width?: number;
  height?: number;
  ptsSec: Float64Array | null;
} {
  let tbNum = 1;
  let tbDen = 1;
  let codecId: string | undefined;
  let width: number | undefined;
  let height: number | undefined;
  const ptsList: number[] = [];

  const lines = stdout.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith('#')) {
      const tbMatch = line.match(/^#tb\s+0:\s*(\d+)\/(\d+)/);
      if (tbMatch) {
        const num = Number.parseInt(tbMatch[1], 10);
        const den = Number.parseInt(tbMatch[2], 10);
        if (num > 0 && den > 0) {
          tbNum = num;
          tbDen = den;
        }
        continue;
      }

      const codecMatch = line.match(/^#codec_id\s+0:\s*(\S+)/);
      if (codecMatch) {
        codecId = codecMatch[1];
        continue;
      }

      const dimMatch = line.match(/^#dimensions\s+0:\s*(\d+)x(\d+)/);
      if (dimMatch) {
        const w = Number.parseInt(dimMatch[1], 10);
        const h = Number.parseInt(dimMatch[2], 10);
        if (w > 0 && h > 0) {
          width = w;
          height = h;
        }
      }
      continue;
    }

    const parts = line.split(',');
    if (parts.length < 6 || parts[0].trim() !== '0') {
      continue;
    }

    const flagMatch = line.match(/F=0x([0-9a-fA-F]+)/);
    if (flagMatch && (Number.parseInt(flagMatch[1], 16) & 0x4) !== 0) {
      continue;
    }

    const dtsStr = parts[1].trim();
    const ptsStr = parts[2].trim();
    const rawTs = ptsStr !== 'N/A' ? ptsStr : dtsStr;
    if (!rawTs || rawTs === 'N/A') {
      continue;
    }

    const tsVal = Number(rawTs);
    if (!Number.isFinite(tsVal)) {
      continue;
    }

    ptsList.push((tsVal * tbNum) / tbDen);
  }

  if (ptsList.length === 0) {
    return { tbNum, tbDen, codecId, width, height, ptsSec: null };
  }

  ptsList.sort((a, b) => a - b);
  return {
    tbNum,
    tbDen,
    codecId,
    width,
    height,
    ptsSec: Float64Array.from(ptsList)
  };
}

/**
 * Probe video stream metadata and, for files up to 300 MiB, build a frame-exact PTS index.
 */
export async function probeAndIndexVideo(filePath: string): Promise<VideoMeta> {
  let stat: fs.Stats;
  try {
    stat = await fs.promises.stat(filePath);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new VideoReaderError('IO_ERROR', `Failed to access video file: ${msg}`);
  }

  if (!stat.isFile()) {
    throw new VideoReaderError('IO_ERROR', `Path is not a file: ${filePath}`);
  }

  const metaKey = `${filePath}|${stat.size}|${stat.mtimeMs}`;
  const cached = getMetaCache(metaKey);
  if (cached) {
    return cached;
  }

  const ffmpegPath = resolveFfmpegPath();
  let header: ParsedStderrHeader | null = null;
  let ptsSec: Float64Array | null = null;
  let framecrcCodec: string | undefined;
  let framecrcWidth: number | undefined;
  let framecrcHeight: number | undefined;

  if (stat.size <= MAX_FRAME_INDEX_FILE_BYTES) {
    const crcRes = await runFfmpegCapture(ffmpegPath, [
      '-hide_banner',
      '-fflags',
      '+genpts',
      '-copyts',
      '-i',
      filePath,
      '-map',
      '0:v:0',
      '-c:v',
      'copy',
      '-f',
      'framecrc',
      '-'
    ]);

    header = parseStderrHeader(crcRes.stderr);
    if (crcRes.code === 0) {
      const parsed = parseFrameCrcStdout(crcRes.stdout);
      ptsSec = parsed.ptsSec;
      framecrcCodec = parsed.codecId;
      framecrcWidth = parsed.width;
      framecrcHeight = parsed.height;
    }
  }

  if (!header || (!ptsSec && stat.size <= MAX_FRAME_INDEX_FILE_BYTES)) {
    const probeRes = await runFfmpegCapture(ffmpegPath, [
      '-hide_banner',
      '-i',
      filePath
    ]);
    const fallbackHeader = parseStderrHeader(probeRes.stderr);
    if (fallbackHeader) {
      header = fallbackHeader;
    }
  }

  if (!header) {
    throw new VideoReaderError(
      'NO_VIDEO_STREAM',
      `No video stream found in file: ${filePath}`
    );
  }

  const width = header.width > 0 ? header.width : (framecrcWidth ?? 0);
  const height = header.height > 0 ? header.height : (framecrcHeight ?? 0);
  if (width <= 0 || height <= 0) {
    throw new VideoReaderError(
      'NO_VIDEO_STREAM',
      `Unable to determine video dimensions for: ${filePath}`
    );
  }

  const codec = header.codec !== 'unknown' ? header.codec : (framecrcCodec ?? 'unknown');
  const pixFmt = header.pixFmt;
  const mapped = mapPixelFormat(pixFmt);
  const totalFrames =
    ptsSec && ptsSec.length > 0
      ? ptsSec.length
      : Math.max(1, Math.round(header.durationSec * header.fps));

  const meta: VideoMeta = {
    filePath,
    size: stat.size,
    mtimeMs: stat.mtimeMs,
    width,
    height,
    codec,
    fps: header.fps,
    pixFmt,
    outPixFmt: mapped.outPixFmt,
    channels: mapped.channels,
    bitDepth: mapped.bitDepth,
    sampleType: mapped.sampleType,
    startSec: header.startSec,
    totalFrames,
    ptsSec: ptsSec && ptsSec.length > 0 ? ptsSec : null
  };

  setMetaCache(metaKey, meta);
  return meta;
}

function killTrailingPrefetchForFile(filePath: string): void {
  const jobs = activeProcs.get(filePath);
  if (!jobs) return;
  for (const existing of [...jobs]) {
    if (!existing.resolved) continue;
    existing.cancelled = true;
    jobs.delete(existing);
    try {
      existing.proc.kill('SIGKILL');
    } catch {
      // Ignore already exited processes
    }
  }
  if (jobs.size === 0) {
    activeProcs.delete(filePath);
  }
}

function decodeBufferToTypedArray(
  frameBuf: Buffer,
  channels: 1 | 3,
  bitDepth: 8 | 16,
  pixelCount: number
): Uint8Array | Uint16Array {
  if (bitDepth === 16) {
    const sampleCount = pixelCount * channels;
    const out = new Uint16Array(sampleCount);
    for (let i = 0; i < sampleCount; i++) {
      out[i] = frameBuf[2 * i] | (frameBuf[2 * i + 1] << 8);
    }
    return out;
  }

  const out = new Uint8Array(frameBuf.length);
  out.set(frameBuf);
  return out;
}

/**
 * Decode a frame from a video file using exact PTS-midpoint seeking, LRU frame caching,
 * and directional batch prefetching.
 */
export async function readVideoFrameFromFile(
  filePath: string,
  frameIndex: number
): Promise<VideoFrameResult> {
  let meta: VideoMeta;
  try {
    meta = await probeAndIndexVideo(filePath);
  } catch (err) {
    if (err instanceof VideoReaderError) {
      return { ok: false, error: { code: err.code, message: err.message } };
    }
    return {
      ok: false,
      error: {
        code: 'DECODE_ERROR',
        message: err instanceof Error ? err.message : String(err)
      }
    };
  }

  const normalizedIndex = Number.isFinite(frameIndex) ? Math.trunc(frameIndex) : 0;
  const safeFrame = Math.max(0, Math.min(normalizedIndex, meta.totalFrames - 1));

  const prevLastFrame = lastRequestedFrame.get(filePath);
  lastRequestedFrame.set(filePath, safeFrame);

  const cacheKey = `${filePath}|${meta.size}|${meta.mtimeMs}|${safeFrame}`;
  const cached = getFrameCache(cacheKey);
  if (cached) {
    return cached;
  }

  killTrailingPrefetchForFile(filePath);

  const pixelCount = meta.width * meta.height;
  const bpp = meta.channels * (meta.bitDepth === 16 ? 2 : 1);
  const frameBytes = pixelCount * bpp;
  const maxBatch = Math.max(
    1,
    Math.min(MAX_BATCH_FRAMES, Math.floor(MAX_BATCH_BYTES / Math.max(1, frameBytes)))
  );

  let batchStart: number;
  let batchCount: number;
  if (prevLastFrame === safeFrame + 1) {
    batchStart = Math.max(0, safeFrame - Math.min(BACKWARD_LOOKBACK, maxBatch - 1));
    batchCount = safeFrame - batchStart + 1;
  } else {
    batchStart = safeFrame;
    batchCount = Math.min(maxBatch, meta.totalFrames - safeFrame);
  }

  const ssArgs: string[] = [];
  if (batchStart > 0) {
    let ss: number;
    if (meta.ptsSec && batchStart < meta.ptsSec.length) {
      const prev = meta.ptsSec[batchStart - 1];
      const curr = meta.ptsSec[batchStart];
      ss = curr > prev ? (prev + curr) * 0.5 : Math.max(0, curr - 1e-4);
    } else {
      ss = meta.startSec + Math.max(0, (batchStart - 0.25) / meta.fps);
    }
    ssArgs.push('-ss', ss.toFixed(6));
  }

  const ffmpegPath = resolveFfmpegPath();
  const args = [
    '-v',
    'error',
    ...ssArgs,
    '-i',
    filePath,
    '-map',
    '0:v:0',
    '-fps_mode',
    'passthrough',
    '-frames:v',
    String(batchCount),
    '-f',
    'rawvideo',
    '-pix_fmt',
    meta.outPixFmt,
    '-'
  ];

  return new Promise<VideoFrameResult>((resolve) => {
    const proc = spawn(ffmpegPath, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });

    const job: ActiveDecodeJob = { proc, cancelled: false, resolved: false };
    let jobSet = activeProcs.get(filePath);
    if (!jobSet) {
      jobSet = new Set();
      activeProcs.set(filePath, jobSet);
    }
    jobSet.add(job);

    const frameBuf = Buffer.allocUnsafe(frameBytes);
    let frameOffset = 0;
    let emittedFrames = 0;
    let resolved = false;
    const stderrChunks: Buffer[] = [];

    const finishError = (code: VideoReadError['code'], message: string) => {
      if (resolved) return;
      resolved = true;
      resolve({ ok: false, error: { code, message } });
    };

    proc.stderr.on('data', (chunk: Buffer) => {
      stderrChunks.push(chunk);
    });

    proc.stdout.on('data', (chunk: Buffer) => {
      if (job.cancelled || emittedFrames >= batchCount) {
        return;
      }

      let chunkPos = 0;
      while (chunkPos < chunk.length && emittedFrames < batchCount && !job.cancelled) {
        const needed = frameBytes - frameOffset;
        const avail = chunk.length - chunkPos;
        const toCopy = Math.min(needed, avail);
        chunk.copy(frameBuf, frameOffset, chunkPos, chunkPos + toCopy);
        frameOffset += toCopy;
        chunkPos += toCopy;

        if (frameOffset === frameBytes) {
          const idx = batchStart + emittedFrames;
          const typedData = decodeBufferToTypedArray(
            frameBuf,
            meta.channels,
            meta.bitDepth,
            pixelCount
          );

          const frameResult: VideoSuccessResult = {
            ok: true,
            width: meta.width,
            height: meta.height,
            channels: meta.channels,
            bitDepth: meta.bitDepth,
            sampleType: meta.sampleType,
            data: typedData,
            frameIndex: idx,
            totalFrames: meta.totalFrames,
            codec: meta.codec,
            fps: meta.fps,
            pixFmt: meta.pixFmt
          };

          const key = `${filePath}|${meta.size}|${meta.mtimeMs}|${idx}`;
          setFrameCache(key, frameResult);

          if (idx === safeFrame && !resolved) {
            resolved = true;
            job.resolved = true;
            resolve(frameResult);
          }

          emittedFrames++;
          frameOffset = 0;
        }
      }
    });

    proc.on('error', (err: NodeJS.ErrnoException) => {
      const jobs = activeProcs.get(filePath);
      if (jobs) {
        jobs.delete(job);
        if (jobs.size === 0) activeProcs.delete(filePath);
      }
      if (err.code === 'ENOENT') {
        finishError('FFMPEG_NOT_FOUND', `FFmpeg executable not found (${ffmpegPath}).`);
      } else {
        finishError('DECODE_ERROR', err.message);
      }
    });

    proc.on('close', (code) => {
      const jobs = activeProcs.get(filePath);
      if (jobs) {
        jobs.delete(job);
        if (jobs.size === 0) activeProcs.delete(filePath);
      }
      if (resolved) {
        return;
      }
      if (job.cancelled) {
        finishError('DECODE_ERROR', 'Video frame decode superseded by newer request.');
        return;
      }

      const stderrText = Buffer.concat(stderrChunks).toString('utf8').trim();
      const reason =
        stderrText ||
        `FFmpeg exited with code ${code ?? 'unknown'} after ${emittedFrames} frame(s) (expected frame ${safeFrame}).`;
      finishError('DECODE_ERROR', reason);
    });
  });
}
