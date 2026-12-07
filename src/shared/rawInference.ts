import { COMMON_RAW_RESOLUTIONS } from './constants';
import type { Endianness, RawBitDepth, RawParseConfig, SampleType } from './types';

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
 * - Sample type / bit depth:
 *   - `fp32`/`f32`/`float32`/`float`/`32bit` -> 32-bit float (`float32`)
 *   - `fp16`/`f16`/`float16`/`16bit_float`/`half` -> 16-bit half float (`float16`)
 *   - `16bit`/`uint16`/`u16`/`10bit`/`12bit`/`14bit` -> 16-bit uint
 *   - `8bit`/`uint8`/`u8` -> 8-bit uint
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
  let sampleType: SampleType | undefined = fallback.sampleType;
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

  // 2. Sample type & bit depth (check float tokens before integer bit depths)
  const fp32Match = baseName.match(
    /(?:^|[^a-z0-9])(?:fp32|f32|float32|32[_-]?bits?[_-]?f(?:loat)?|32f|32[_-]?bits?|float)(?=(?:le|be)?(?:[^a-z0-9]|$))/i
  );
  const fp16Match = baseName.match(
    /(?:^|[^a-z0-9])(?:fp16|f16|float16|16[_-]?bits?[_-]?f(?:loat)?|16f|half)(?=(?:le|be)?(?:[^a-z0-9]|$))/i
  );
  const bit16Match = baseName.match(
    /(?:^|[^a-z0-9])(?:(?:16|14|12|10)[_-]?bits?|uint16|u16)(?=(?:le|be)?(?:[^a-z0-9]|$))/i
  );
  const bit8Match = baseName.match(
    /(?:^|[^a-z0-9])(?:8[_-]?bits?|uint8|u8)(?=(?:le|be)?(?:[^a-z0-9]|$))/i
  );

  if (fp32Match) {
    bitDepth = 32;
    sampleType = 'float32';
    inferredBitDepth = true;
  } else if (fp16Match) {
    bitDepth = 16;
    sampleType = 'float16';
    inferredBitDepth = true;
  } else if (bit16Match) {
    bitDepth = 16;
    sampleType = undefined;
    inferredBitDepth = true;
  } else if (bit8Match) {
    bitDepth = 8;
    sampleType = undefined;
    inferredBitDepth = true;
  }

  // 3. Endianness
  const beMatch = baseName.match(
    /(?:(?:^|[_\-.])be(?=$|[_\-.])|big[_-]?endian|(?:fp32|f32|float32|fp16|f16|float16|32[_-]?bits?|float|(?:16|14|12|10)[_-]?bits?|uint16|u16)be(?=$|[^a-z0-9]))/i
  );
  const leMatch = baseName.match(
    /(?:(?:^|[_\-.])le(?=$|[_\-.])|little[_-]?endian|(?:fp32|f32|float32|fp16|f16|float16|32[_-]?bits?|float|(?:16|14|12|10)[_-]?bits?|uint16|u16)le(?=$|[^a-z0-9]))/i
  );

  if (beMatch) {
    endian = 'be';
    inferredEndian = true;
  } else if (leMatch) {
    endian = 'le';
    inferredEndian = true;
  }

  const config: RawParseConfig =
    sampleType !== undefined
      ? { width, height, bitDepth, endian, sampleType }
      : { width, height, bitDepth, endian };

  return {
    config,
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
    for (const bitDepth of [16, 8, 32] as const) {
      const bpp = bitDepth === 32 ? 4 : bitDepth === 16 ? 2 : 1;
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
    // Prefer standard integer bit depths over 32-bit float on exact byte-size ties
    if ((a.bitDepth === 32) !== (b.bitDepth === 32)) {
      return a.bitDepth === 32 ? 1 : -1;
    }
    return b.bitDepth - a.bitDepth;
  });

  return candidates.map(({ width, height, bitDepth }) => ({
    width,
    height,
    bitDepth
  }));
}
