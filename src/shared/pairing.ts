import type { DirectoryEntryNode, PairingMode } from './types';

const naturalCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base'
});

/**
 * Natural alphanumeric comparison (e.g. img2 < img10), case-insensitive.
 */
export function naturalCompare(a: string, b: string): number {
  return naturalCollator.compare(a, b);
}

/**
 * Return the lowercased filename stem (strip the last extension dot).
 */
export function getFileStem(fileName: string): string {
  const baseName = fileName.split(/[\\/]/).pop() ?? fileName;
  const lastDot = baseName.lastIndexOf('.');
  if (lastDot > 0) {
    return baseName.slice(0, lastDot).toLowerCase();
  }
  return baseName.toLowerCase();
}

export type PairedStepResult =
  | { moved: true; nextLeftIndex: number; nextRightIndex: number }
  | { moved: false; reason: 'boundary' | 'missing_stem'; missingStem?: string };

/**
 * Compute the next indices for paired left/right directory navigation.
 */
export function computePairedStep(
  leftFiles: DirectoryEntryNode[],
  rightFiles: DirectoryEntryNode[],
  leftIndex: number,
  rightIndex: number,
  delta: -1 | 1,
  mode: PairingMode
): PairedStepResult {
  if (mode === 'sequence') {
    const nextLeftIndex = leftIndex + delta;
    const nextRightIndex = rightIndex + delta;
    if (
      nextLeftIndex < 0 ||
      nextLeftIndex >= leftFiles.length ||
      nextRightIndex < 0 ||
      nextRightIndex >= rightFiles.length
    ) {
      return { moved: false, reason: 'boundary' };
    }
    return { moved: true, nextLeftIndex, nextRightIndex };
  }

  // mode === 'stem'
  const nextLeftIndex = leftIndex + delta;
  if (nextLeftIndex < 0 || nextLeftIndex >= leftFiles.length) {
    return { moved: false, reason: 'boundary' };
  }

  const targetStem = getFileStem(leftFiles[nextLeftIndex].name);
  const nextRightIndex = rightFiles.findIndex(
    (entry) => getFileStem(entry.name) === targetStem
  );

  if (nextRightIndex < 0) {
    return {
      moved: false,
      reason: 'missing_stem',
      missingStem: targetStem
    };
  }

  return { moved: true, nextLeftIndex, nextRightIndex };
}
