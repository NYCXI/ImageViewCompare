import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const FFMPEG_RELEASE_TAG = 'b6.1.1';
const MIN_VALID_BINARY_BYTES = 10 * 1024 * 1024;

const TARGET_MAP = {
  'darwin-arm64': {
    asset: `ffmpeg-darwin-arm64.gz`,
    outPath: path.join(ROOT_DIR, 'resources/ffmpeg/mac-arm64/ffmpeg'),
    executable: true
  },
  'darwin-x64': {
    asset: `ffmpeg-darwin-x64.gz`,
    outPath: path.join(ROOT_DIR, 'resources/ffmpeg/mac-x64/ffmpeg'),
    executable: true
  },
  'win32-x64': {
    asset: `ffmpeg-win32-x64.gz`,
    outPath: path.join(ROOT_DIR, 'resources/ffmpeg/win-x64/ffmpeg.exe'),
    executable: false
  },
  'linux-x64': {
    asset: `ffmpeg-linux-x64.gz`,
    outPath: path.join(ROOT_DIR, 'resources/ffmpeg/linux-x64/ffmpeg'),
    executable: true
  }
};

function getBaseDownloadUrl() {
  const custom = process.env.FFMPEG_BINARIES_URL?.replace(/\/+$/, '');
  if (custom) {
    return `${custom}/${FFMPEG_RELEASE_TAG}`;
  }
  return `https://github.com/eugeneware/ffmpeg-static/releases/download/${FFMPEG_RELEASE_TAG}`;
}

async function ensureTarget(targetKey) {
  const spec = TARGET_MAP[targetKey];
  if (!spec) {
    throw new Error(
      `Unsupported target "${targetKey}". Supported: ${Object.keys(TARGET_MAP).join(', ')}`
    );
  }

  try {
    const stat = await fs.promises.stat(spec.outPath);
    if (stat.isFile() && stat.size > MIN_VALID_BINARY_BYTES) {
      if (spec.executable && process.platform !== 'win32') {
        await fs.promises.chmod(spec.outPath, 0o755);
      }
      console.log(`[ensure-ffmpeg] Cached ${targetKey}: ${spec.outPath} (${stat.size} bytes)`);
      return;
    }
  } catch {
    // Missing or unreadable -> fetch below
  }

  const url = `${getBaseDownloadUrl()}/${spec.asset}`;
  console.log(`[ensure-ffmpeg] Downloading ${targetKey} from ${url} ...`);
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok || !res.body) {
    throw new Error(`Failed to download ${url}: HTTP ${res.status} ${res.statusText}`);
  }

  await fs.promises.mkdir(path.dirname(spec.outPath), { recursive: true });
  const tmpPath = `${spec.outPath}.tmp.${process.pid}`;
  try {
    const bodyStream = Readable.fromWeb(res.body);
    const gunzip = zlib.createGunzip();
    const outStream = fs.createWriteStream(tmpPath);
    await pipeline(bodyStream, gunzip, outStream);

    const tmpStat = await fs.promises.stat(tmpPath);
    if (tmpStat.size <= MIN_VALID_BINARY_BYTES) {
      throw new Error(`Downloaded binary unexpectedly small (${tmpStat.size} bytes) for ${targetKey}`);
    }

    if (spec.executable && process.platform !== 'win32') {
      await fs.promises.chmod(tmpPath, 0o755);
    }
    await fs.promises.rename(tmpPath, spec.outPath);
    console.log(`[ensure-ffmpeg] Ready ${targetKey}: ${spec.outPath} (${tmpStat.size} bytes)`);
  } catch (err) {
    await fs.promises.rm(tmpPath, { force: true }).catch(() => {});
    throw err;
  }
}

async function main() {
  const args = process.argv.slice(2);
  const targets = args.length > 0 ? args : [`${process.platform}-${process.arch}`];
  for (const target of targets) {
    await ensureTarget(target);
  }
}

main().catch((err) => {
  console.error('[ensure-ffmpeg] Error:', err);
  process.exit(1);
});
