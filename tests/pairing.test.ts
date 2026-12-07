import { describe, expect, it } from 'vitest';
import { DEFAULT_RAW_CONFIG } from '../src/shared/constants';
import {
  computePairedStep,
  getFileStem,
  naturalCompare
} from '../src/shared/pairing';
import {
  inferRawConfigFromFilename,
  suggestResolutionsForSize
} from '../src/shared/rawInference';
import type { DirectoryEntryNode } from '../src/shared/types';

function makeFiles(names: string[]): DirectoryEntryNode[] {
  return names.map((name) => ({
    name,
    path: `/dir/${name}`,
    isDirectory: false
  }));
}

describe('rawInference', () => {
  it('infers WxH, bit depth, and endianness across supported filename patterns', () => {
    const r1 = inferRawConfigFromFilename(
      'capture_1920x1080_16bit_be.raw',
      DEFAULT_RAW_CONFIG
    );
    expect(r1).toEqual({
      config: { width: 1920, height: 1080, bitDepth: 16, endian: 'be' },
      inferredWidthHeight: true,
      inferredBitDepth: true,
      inferredEndian: true
    });

    const r2 = inferRawConfigFromFilename(
      'sensor_1280X720_u16le.bin',
      DEFAULT_RAW_CONFIG
    );
    expect(r2).toEqual({
      config: { width: 1280, height: 720, bitDepth: 16, endian: 'le' },
      inferredWidthHeight: true,
      inferredBitDepth: true,
      inferredEndian: true
    });

    const r3 = inferRawConfigFromFilename(
      'isp_w1024_h768_12bit_bigendian.yuv',
      DEFAULT_RAW_CONFIG
    );
    expect(r3).toEqual({
      config: { width: 1024, height: 768, bitDepth: 16, endian: 'be' },
      inferredWidthHeight: true,
      inferredBitDepth: true,
      inferredEndian: true
    });

    const r4 = inferRawConfigFromFilename(
      'cam_640*480_u8-le.raw',
      DEFAULT_RAW_CONFIG
    );
    expect(r4).toEqual({
      config: { width: 640, height: 480, bitDepth: 8, endian: 'le' },
      inferredWidthHeight: true,
      inferredBitDepth: true,
      inferredEndian: true
    });
  });

  it('preserves fallback for missing or out-of-bounds tokens', () => {
    const res = inferRawConfigFromFilename(
      'invalid_99999x1080_10bit_littleendian.raw',
      { width: 640, height: 480, bitDepth: 8, endian: 'be' }
    );
    expect(res).toEqual({
      config: { width: 640, height: 480, bitDepth: 16, endian: 'le' },
      inferredWidthHeight: false,
      inferredBitDepth: true,
      inferredEndian: true
    });
  });

  it('suggests exact-multiple resolutions before non-exact fitting resolutions', () => {
    // 512x512 @ 16-bit = 524288 bytes (also exact for 512x512 @ 8-bit, 256x256 @ 16/8-bit, etc.)
    const suggestions = suggestResolutionsForSize(512 * 512 * 2);
    expect(suggestions[0]).toEqual({ width: 512, height: 512, bitDepth: 16 });
    expect(suggestions).toContainEqual({ width: 512, height: 512, bitDepth: 8 });
  });
});

describe('pairing & natural sort', () => {
  it('sorts filenames naturally with numeric awareness', () => {
    const unsorted = ['img10.png', 'img2.png', 'img1.png', 'img20.png'];
    expect([...unsorted].sort(naturalCompare)).toEqual([
      'img1.png',
      'img2.png',
      'img10.png',
      'img20.png'
    ]);
  });

  it('extracts lowercased file stem without last extension', () => {
    expect(getFileStem('Frame_01.PNG')).toBe('frame_01');
    expect(getFileStem('shot.01.raw')).toBe('shot.01');
    expect(getFileStem('README')).toBe('readme');
  });

  it('steps paired directories in sequence mode and stops at boundary', () => {
    const left = makeFiles(['a.png', 'b.png', 'c.png']);
    const right = makeFiles(['x.png', 'y.png']);

    expect(computePairedStep(left, right, 0, 0, 1, 'sequence')).toEqual({
      moved: true,
      nextLeftIndex: 1,
      nextRightIndex: 1
    });

    // Right directory is at end (index 1 of 2), even though left could advance
    expect(computePairedStep(left, right, 1, 1, 1, 'sequence')).toEqual({
      moved: false,
      reason: 'boundary'
    });

    // Stepping before index 0 stops at boundary
    expect(computePairedStep(left, right, 0, 1, -1, 'sequence')).toEqual({
      moved: false,
      reason: 'boundary'
    });
  });

  it('steps paired directories in stem mode and reports missing stems', () => {
    const left = makeFiles(['001.png', '002.png', '003.png']);
    const right = makeFiles(['003.raw', '001.raw']);

    // Advancing from 001 -> 002 fails with missing_stem: '002'
    expect(computePairedStep(left, right, 0, 1, 1, 'stem')).toEqual({
      moved: false,
      reason: 'missing_stem',
      missingStem: '002'
    });

    // Advancing from 002 -> 003 finds '003.raw' at right index 0
    expect(computePairedStep(left, right, 1, 0, 1, 'stem')).toEqual({
      moved: true,
      nextLeftIndex: 2,
      nextRightIndex: 0
    });

    // Boundary check at end of left list
    expect(computePairedStep(left, right, 2, 0, 1, 'stem')).toEqual({
      moved: false,
      reason: 'boundary'
    });
  });
});
