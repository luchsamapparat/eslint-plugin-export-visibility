import path from "node:path";
import type ts from "typescript";

type RootCache = Map<string, string | undefined>;
const standaloneCache = new Map<string, RootCache>();
const programCaches = new WeakMap<ts.Program, Map<string, RootCache>>();

export function inferSourceRoot(
  fileName: string,
  program?: ts.Program,
  sourceRootDirectory = "src",
): string | undefined {
  let caches = standaloneCache;
  if (program) {
    caches = programCaches.get(program) ?? new Map<string, RootCache>();
    programCaches.set(program, caches);
  }
  const cache =
    caches.get(sourceRootDirectory) ?? new Map<string, string | undefined>();
  caches.set(sourceRootDirectory, cache);
  let current = path.dirname(path.resolve(fileName));
  const visited: string[] = [];
  while (current !== path.dirname(current)) {
    if (cache.has(current)) {
      const cached = cache.get(current);
      for (const directory of visited) cache.set(directory, cached);
      return cached;
    }
    visited.push(current);
    if (path.basename(current) === sourceRootDirectory) {
      for (const directory of visited) cache.set(directory, current);
      return current;
    }
    current = path.dirname(current);
  }
  for (const directory of visited) cache.set(directory, undefined);
  return undefined;
}

export function clearSourceRootCache(): void {
  standaloneCache.clear();
}
