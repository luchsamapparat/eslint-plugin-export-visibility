import path from "node:path";
import ts from "typescript";

const programCaches = new WeakMap<
  ts.Program,
  Map<string, ts.SourceFile | undefined>
>();
export interface ResolutionStats {
  readonly requests: number;
  readonly resolutions: number;
  readonly cacheHits: number;
}
let aggregateStats = { requests: 0, resolutions: 0, cacheHits: 0 };

export function resolveModule(
  program: ts.Program,
  importer: ts.SourceFile,
  specifier: string,
): ts.SourceFile | undefined {
  aggregateStats.requests++;
  let cache = programCaches.get(program);
  if (!cache) {
    cache = new Map();
    programCaches.set(program, cache);
  }
  const key = `${importer.fileName}\0${specifier}`;
  if (cache.has(key)) {
    aggregateStats.cacheHits++;
    return cache.get(key);
  }
  aggregateStats.resolutions++;
  const fileName = ts.resolveModuleName(
    specifier,
    importer.fileName,
    program.getCompilerOptions(),
    ts.sys,
  ).resolvedModule?.resolvedFileName;
  const sourceFile = fileName
    ? (program.getSourceFile(fileName) ??
      program
        .getSourceFiles()
        .find(
          (candidate) =>
            path.resolve(candidate.fileName) === path.resolve(fileName),
        ))
    : undefined;
  cache.set(key, sourceFile);
  return sourceFile;
}

export function getResolutionStats(): ResolutionStats {
  return { ...aggregateStats };
}

export function resetResolutionStats(): void {
  aggregateStats = { requests: 0, resolutions: 0, cacheHits: 0 };
}
