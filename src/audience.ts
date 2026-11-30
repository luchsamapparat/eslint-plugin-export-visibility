import type { InferredBoundaries } from "./inferredBoundary.js";
import { isInside, relativePath } from "./paths.js";
import { compilePattern } from "./pattern.js";

export type Audiences = Readonly<
  Record<string, { readonly files: readonly string[] }>
>;

export interface CompiledAudience {
  readonly name: string;
  readonly files: readonly string[];
  readonly patterns: readonly RegExp[];
}

export type CompiledAudiences = ReadonlyMap<string, CompiledAudience>;

/** Validate and compile once in the rule's per-file create invocation. */
export function compileAudiences(
  audiences: Audiences = {},
  inferredBoundaries: InferredBoundaries = {},
): CompiledAudiences {
  const compiled = new Map<string, CompiledAudience>();
  for (const [name, config] of Object.entries(audiences)) {
    if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(name))
      throw new Error(
        `Invalid audience name '${name}'. Use letters, digits, '_' or '-' and start with a letter.`,
      );
    if (Object.hasOwn(inferredBoundaries, name))
      throw new Error(
        `Name '#${name}' is defined in both audiences and inferredBoundaries. Use distinct names.`,
      );
    if (config.files.length === 0)
      throw new Error(`Audience '#${name}' needs a non-empty files array.`);
    for (const pattern of config.files) {
      if (
        pattern.trim().length === 0 ||
        pattern.includes("\\") ||
        pattern.startsWith("/") ||
        /^[A-Za-z]:/.test(pattern) ||
        pattern
          .split("/")
          .some((segment) => !segment || segment === "." || segment === "..")
      )
        throw new Error(
          `Invalid file pattern '${pattern}' for audience '#${name}'. Use a non-empty source-relative file pattern with '/' separators, without absolute paths, empty, '.' or '..' segments, or trailing separators.`,
        );
    }
    compiled.set(name, {
      name,
      files: [...config.files],
      patterns: config.files.map((pattern) =>
        compilePattern(pattern, "relative-path"),
      ),
    });
  }
  return compiled;
}

export function matchesAudience(
  audience: CompiledAudience,
  sourceRoot: string,
  importerFileName: string,
): boolean {
  return (
    isInside(sourceRoot, importerFileName) &&
    audience.patterns.some((pattern) =>
      pattern.test(relativePath(sourceRoot, importerFileName)),
    )
  );
}
