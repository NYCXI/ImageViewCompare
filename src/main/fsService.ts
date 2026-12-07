import fs from 'node:fs';
import path from 'node:path';
import { isSupportedExtension } from '../shared/constants';
import { naturalCompare } from '../shared/pairing';
import type {
  DirectoryEntryNode,
  DirectoryListing,
  DroppedPathInfo
} from '../shared/types';

/**
 * Inspect a list of file/directory paths and classify each as directory or file with parentDir.
 */
export async function inspectPaths(paths: string[]): Promise<DroppedPathInfo[]> {
  const results: DroppedPathInfo[] = [];
  for (const inputPath of paths) {
    if (!inputPath) continue;
    const resolved = path.resolve(inputPath);
    try {
      const stat = await fs.promises.stat(resolved);
      const isDirectory = stat.isDirectory();
      results.push({
        path: resolved,
        isDirectory,
        parentDir: isDirectory ? resolved : path.dirname(resolved)
      });
    } catch {
      // Skip paths that cannot be stat'd
    }
  }
  return results;
}

/**
 * List immediate non-hidden subdirectories and supported image files in a directory,
 * each naturally sorted by filename.
 */
export async function readDirectory(dirPath: string): Promise<DirectoryListing> {
  const resolvedDir = path.resolve(dirPath);
  const dirents = await fs.promises.readdir(resolvedDir, { withFileTypes: true });

  const dirs: DirectoryEntryNode[] = [];
  const files: DirectoryEntryNode[] = [];

  for (const entry of dirents) {
    if (entry.name.startsWith('.')) {
      continue;
    }
    const fullPath = path.join(resolvedDir, entry.name);

    let isDir = entry.isDirectory();
    let isFile = entry.isFile();

    if (entry.isSymbolicLink()) {
      try {
        const targetStat = await fs.promises.stat(fullPath);
        isDir = targetStat.isDirectory();
        isFile = targetStat.isFile();
      } catch {
        continue;
      }
    }

    if (isDir) {
      dirs.push({
        name: entry.name,
        path: fullPath,
        isDirectory: true
      });
    } else if (isFile) {
      const ext = path.extname(entry.name).toLowerCase();
      if (isSupportedExtension(ext)) {
        files.push({
          name: entry.name,
          path: fullPath,
          isDirectory: false,
          extension: ext
        });
      }
    }
  }

  dirs.sort((a, b) => naturalCompare(a.name, b.name));
  files.sort((a, b) => naturalCompare(a.name, b.name));

  return {
    dirPath: resolvedDir,
    dirs,
    files
  };
}

/**
 * Find the first supported image file in `dirPath`, searching root first
 * and falling back to BFS up to depth 2 through subdirectories.
 */
export async function findFirstImageInDirectory(
  dirPath: string
): Promise<string | null> {
  const rootListing = await readDirectory(dirPath);
  if (rootListing.files.length > 0) {
    return rootListing.files[0].path;
  }

  const queue: Array<{ dir: string; depth: number }> = rootListing.dirs.map((d) => ({
    dir: d.path,
    depth: 1
  }));

  while (queue.length > 0) {
    const next = queue.shift()!;
    try {
      const listing = await readDirectory(next.dir);
      if (listing.files.length > 0) {
        return listing.files[0].path;
      }
      if (next.depth < 2) {
        for (const subDir of listing.dirs) {
          queue.push({ dir: subDir.path, depth: next.depth + 1 });
        }
      }
    } catch {
      // Ignore unreadable subdirectories during BFS
    }
  }

  return null;
}

/**
 * Read a file into an independent Uint8Array safe for IPC structured clone.
 */
export async function readFileBytes(filePath: string): Promise<Uint8Array> {
  const buf = await fs.promises.readFile(filePath);
  return new Uint8Array(
    buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
  );
}
