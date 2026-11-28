import fs from "node:fs";
import path from "node:path";
import type ts from "typescript";
import { isInside, normalizePath } from "./paths.js";

export type MarkerGroup = string | readonly string[];

export interface InferredBoundaryConfig {
  readonly directoryPattern?: string;
  readonly markerFiles?: readonly MarkerGroup[];
  readonly markerChildDirectories?: readonly MarkerGroup[];
  readonly ancestorDirectory?: string;
  readonly excludedDirectories?: readonly string[];
}

export type InferredBoundaries = Readonly<
  Record<string, InferredBoundaryConfig>
>;

const programCaches = new WeakMap<
  ts.Program,
  Map<string, string | undefined>
>();

export function inferBoundaryRoot(
  fileName: string,
  sourceRoot: string,
  name: string,
  config: InferredBoundaryConfig,
  program?: ts.Program,
): string | undefined {
  const directory = path.dirname(path.resolve(fileName));
  const cacheKey = JSON.stringify([sourceRoot, directory, name, config]);
  let cache: Map<string, string | undefined> | undefined;
  if (program) {
    cache = programCaches.get(program) ?? new Map();
    programCaches.set(program, cache);
  }
  if (cache?.has(cacheKey)) return cache.get(cacheKey);

  const scope = resolveScope(sourceRoot, config.ancestorDirectory);
  if (scope && !isInside(scope, directory)) {
    cache?.set(cacheKey, undefined);
    return undefined;
  }
  if (config.ancestorDirectory && !scope) {
    cache?.set(cacheKey, undefined);
    return undefined;
  }

  let current = directory;
  while (isInside(sourceRoot, current) && current !== sourceRoot) {
    if ((!scope || isInside(scope, current)) && qualifies(current, config)) {
      cache?.set(cacheKey, current);
      return current;
    }
    if (scope && current === scope) break;
    current = path.dirname(current);
  }
  cache?.set(cacheKey, undefined);
  return undefined;
}

export function validateInferredBoundaryConfig(
  name: string,
  config: InferredBoundaryConfig,
): string | undefined {
  if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(name))
    return `Invalid inferred boundary name '${name}'. Use letters, digits, '_' or '-' and start with a letter.`;
  if (
    !config.directoryPattern &&
    !config.markerFiles?.length &&
    !config.markerChildDirectories?.length
  )
    return `Inferred boundary '#${name}' needs a directoryPattern, markerFiles, or markerChildDirectories identifier.`;
  if (config.directoryPattern && !isBasenamePattern(config.directoryPattern))
    return `Invalid directoryPattern for inferred boundary '#${name}'. Patterns must match a directory basename and may contain only letters, digits, '.', '_', '-', and '*'.`;
  for (const [option, groups] of [
    ["markerFiles", config.markerFiles],
    ["markerChildDirectories", config.markerChildDirectories],
  ] as const) {
    for (const group of groups ?? []) {
      const entries = typeof group === "string" ? [group] : group;
      if (
        entries.length === 0 ||
        entries.some((entry) => !isSafeBasename(entry))
      )
        return `Invalid ${option} entry for inferred boundary '#${name}'. Use non-empty direct-child basenames without path separators.`;
    }
  }
  if (
    config.excludedDirectories?.some((directory) => !isSafeBasename(directory))
  )
    return `Invalid excludedDirectories entry for inferred boundary '#${name}'. Use direct directory basenames.`;
  if (
    config.ancestorDirectory !== undefined &&
    !isSafeRelativePath(config.ancestorDirectory)
  )
    return `Invalid ancestorDirectory for inferred boundary '#${name}'. Use a non-empty path relative to the source root without '.' or '..' segments.`;
  return undefined;
}

function qualifies(directory: string, config: InferredBoundaryConfig): boolean {
  const basename = path.basename(directory);
  if (config.excludedDirectories?.includes(basename)) return false;
  if (
    config.directoryPattern &&
    matchesPattern(config.directoryPattern, basename)
  )
    return true;
  return (
    matchesGroups(directory, config.markerFiles, false) ||
    matchesGroups(directory, config.markerChildDirectories, true)
  );
}

function matchesGroups(
  directory: string,
  groups: readonly MarkerGroup[] | undefined,
  directories: boolean,
): boolean {
  if (!groups?.length) return false;
  try {
    const children = fs.readdirSync(directory, { withFileTypes: true });
    return groups.some((group) => {
      const entries = typeof group === "string" ? [group] : group;
      return entries.every((entry) =>
        children.some((candidate) =>
          directories
            ? candidate.isDirectory() && candidate.name === entry
            : candidate.isFile() && matchesPattern(entry, candidate.name),
        ),
      );
    });
  } catch {
    return false;
  }
}

function resolveScope(
  sourceRoot: string,
  ancestorDirectory: string | undefined,
): string | undefined {
  if (!ancestorDirectory) return undefined;
  const segments = normalizePath(ancestorDirectory).split("/");
  let current = sourceRoot;
  for (const segment of segments) {
    try {
      const entry = fs
        .readdirSync(current, { withFileTypes: true })
        .find(
          (candidate) => candidate.name === segment && candidate.isDirectory(),
        );
      if (!entry) return undefined;
      current = path.join(current, entry.name);
    } catch {
      return undefined;
    }
  }
  return current;
}

function isSafeRelativePath(value: string): boolean {
  return (
    value.length > 0 &&
    !path.isAbsolute(value) &&
    !/^[A-Za-z]:/.test(value) &&
    normalizePath(value)
      .split("/")
      .every((segment) => segment && segment !== "." && segment !== "..")
  );
}

function isSafeBasename(value: string): boolean {
  return (
    value.length > 0 && !/[\\/]/.test(value) && value !== "." && value !== ".."
  );
}

function isBasenamePattern(value: string): boolean {
  return /^[A-Za-z0-9._*-]+$/.test(value) && !value.includes("/");
}

function matchesPattern(pattern: string, value: string): boolean {
  const expression = new RegExp(
    `^${pattern.split("*").map(escapeRegExp).join(".*")}$`,
  );
  return expression.test(value);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
}
