import { COMMON_RAW_RESOLUTIONS } from './constants';
import type { Endianness, RawBitDepth, RawParseConfig } from './types';

export interface RawInferenceResult {
  config: RawParseConfig;
  inferredWidthHeight: boolean;
  inferredBitDepth: boolean;
  inferredEndian: boolean;
}

const MAX_DIMENSION = 32768;

function isValidDimension(n: number): boolean {
  return Number.isInteger(n) && n >= 1 && n <= MAX_DIMENSION;
}

/**
 * Infer RAW image parsing configuration from filename conventions.
 * Supports patterns like:
 * - Dimensions: `1920x1080`, `1920X1080`, `w1920_h1080`, `640*480`
 * - Bit depth: `16bit`/`uint16`/`u16`/`10bit`/`12bit`/`14bit` -> 16; `8bit`/`uint8`/`u8` -> 8
 * - Endianness: `_be`/`bigendian`/`-be` -> `'be'`; `_le`/`littleendian`/`-le` -> `'le'`
 */
export function inferRawConfigFromFilename(
  fileName: string,
  fallback: RawParseConfig
): RawInferenceResult {
  const baseName = fileName.split(/[\\/]/).pop() ?? fileName;
  let width = fallback.width;
  let height = fallback.height;
  let bitDepth: RawBitDepth = fallback.bitDepth;
  let endian: Endianness = fallback.endian;

  let inferredWidthHeight = false;
  let inferredBitDepth = false;
  let inferredEndian = false;

  // 1. Dimensions: check explicit w<W>_h<H> first, then <W>[xX*×]<H>
  const whMatch = baseName.match(
    /(?:^|[^a-z0-9])w(\d{1,5})[_\-\s]*h(\d{1,5})(?:[^a-z0-9]|$)/i
  );
  if (whMatch) {
    const w = Number.parseInt(whMatch[1], 10);
    const h = Number.parseInt(whMatch[2], 10);
    if (isValidDimension(w) && isValidDimension(h)) {
      width = w;
      height = h;
      inferredWidthHeight = true;
    }
  } else {
    const crossMatch = baseName.match(
      /(?:^|[^0-9])(\d{1,5})\s*[xX*×]\s*(\d{1,5})(?:$|[^0-9])/
    );
    if (crossMatch) {
      const w = Number.parseInt(crossMatch[1], 10);
      const h = Number.parseInt(crossMatch[2], 10);
      if (isValidDimension(w) && isValidDimension(h)) {
        width = w;
        height = h;
        inferredWidthHeight = true;
      }
    }
  }

  // 2. Bit depth (allow optional le/be suffix directly attached, e.g., u16le, 16bitbe)
  const bit16Match = baseName.match(
    /(?:^|[^a-z0-9])(?:(?:16|14|12|10)[_-]?bits?|uint16|u16)(?=(?:le|be)?(?:[^a-z0-9]|$))/i
  );
  const bit8Match = baseName.match(
    /(?:^|[^a-z0-9])(?:8[_-]?bits?|uint8|u8)(?=(?:le|be)?(?:[^a-z0-9]|$))/i
  );

  if (bit16Match) {
    bitDepth = 16;
    inferredBitDepth = true;
  } else if (bit8Match) {
    bitDepth = 8;
    inferredBitDepth = true;
  }

  // 3. Endianness
  const beMatch = baseName.match(
    /(?:(?:^|[_\-.])be(?=$|[_\-.])|big[_-]?endian|(?:(?:16|14|12|10)[_-]?bits?|uint16|u16)be(?=$|[^a-z0-9]))/i
  );
  const leMatch = baseName.match(
    /(?:(?:^|[_\-.])le(?=$|[_\-.])|little[_-]?endian|(?:(?:16|14|12|10)[_-]?bits?|uint16|u16)le(?=$|[^a-z0-9]))/i
  );

  if (beMatch) {
    endian = 'be';
    inferredEndian = true;
  } else if (leMatch) {
    endian = 'le';
    inferredEndian = true;
  }

  return {
    config: { width, height, bitDepth, endian },
    inferredWidthHeight,
    inferredBitDepth,
    inferredEndian
  };
}

/**
 * Suggest candidate resolutions from COMMON_RAW_RESOLUTIONS that fit within fileSize.
 * Exact frame-size multiples (fileSize % frameBytes === 0) are prioritized first,
 * followed by largest fitting frame sizes.
 */
export function suggestResolutionsForSize(
  fileSize: number
): Array<{ width: number; height: number; bitDepth: RawBitDepth }> {
  if (!Number.isFinite(fileSize) || fileSize <= 0) {
    return [];
  }

  interface Candidate {
    width: number;
    height: number;
    bitDepth: RawBitDepth;
    frameBytes: number;
    isExact: boolean;
  }

  const candidates: Candidate[] = [];

  for (const res of COMMON_RAW_RESOLUTIONS) {
    for (const bitDepth of [16, 8] as const) {
      const bpp = bitDepth === 16 ? 2 : 1;
      const frameBytes = res.width * res.height * bpp;
      if (frameBytes > 0 && fileSize >= frameBytes) {
        candidates.push({
          width: res.width,
          height: res.height,
          bitDepth,
          frameBytes,
          isExact: fileSize % frameBytes === 0
        });
      }
    }
  }

  candidates.sort((a, b) => {
    if (a.isExact !== b.isExact) {
      return a.isExact ? -1 : 1;
    }
    if (b.frameBytes !== a.frameBytes) {
      return b.frameBytes - a.frameBytes;
    }
    return b.bitDepth - a.bitDepth;
  });

  return candidates.map(({ width, height, bitDepth }) => ({
    width,
    height,
    bitDepth
  }));
}
