import fs from "node:fs";
import path from "node:path";

export function normalizePath(value: string): string {
  return value
    .replaceAll("\\", "/")
    .replace(/\/{2,}/g, "/")
    .replace(/\/$/, "");
}

export function isInside(parent: string, candidate: string): boolean {
  const relative = path.relative(path.resolve(parent), path.resolve(candidate));
  return (
    relative === "" ||
    (!relative.startsWith(`..${path.sep}`) &&
      relative !== ".." &&
      !path.isAbsolute(relative))
  );
}

export function relativePath(root: string, file: string): string {
  return normalizePath(path.relative(root, file)) || ".";
}

export interface DirectoryValueResult {
  readonly valid: boolean;
  readonly absolutePath?: string;
  readonly message?: string;
}

export function resolveDirectoryValue(
  sourceRoot: string,
  value: string,
): DirectoryValueResult {
  if (value.length === 0)
    return { valid: false, message: "Visibility requires a value." };
  if (path.isAbsolute(value) || /^[A-Za-z]:[\\/]/.test(value)) {
    return {
      valid: false,
      message: `Visibility '${value}' must be source-relative, not absolute.`,
    };
  }
  const segments = normalizePath(value).split("/");
  if (
    segments.some(
      (segment) => segment === "" || segment === "." || segment === "..",
    )
  ) {
    return {
      valid: false,
      message: `Visibility '${value}' must not contain empty, '.' or '..' segments.`,
    };
  }
  const absolutePath = path.resolve(sourceRoot, ...segments);
  if (!isInside(sourceRoot, absolutePath))
    return {
      valid: false,
      message: `Visibility '${value}' escapes the source root.`,
    };
  if (!directoryExistsCaseSensitively(sourceRoot, segments)) {
    return {
      valid: false,
      message: `Visibility '${value}' does not name an existing directory with matching case.`,
    };
  }
  return { valid: true, absolutePath };
}

function directoryExistsCaseSensitively(
  root: string,
  segments: readonly string[],
): boolean {
  let current = root;
  for (const segment of segments) {
    try {
      const matching = fs
        .readdirSync(current, { withFileTypes: true })
        .find((entry) => entry.name === segment && entry.isDirectory());
      if (!matching) return false;
      current = path.join(current, matching.name);
    } catch {
      return false;
    }
  }
  return true;
}
