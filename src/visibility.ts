import path from "node:path";
import ts from "typescript";
import { fileDefaultValues } from "./annotations.js";
import {
  matchesAudience,
  type CompiledAudience,
  type CompiledAudiences,
} from "./audience.js";
import type { ExportSurface } from "./exportSurface.js";
import { surfaceVisibilityValues } from "./exportSurface.js";
import {
  inferBoundaryRoot,
  validateInferredBoundaryConfig,
  type InferredBoundaries,
} from "./inferredBoundary.js";
import { isInside, relativePath, resolveDirectoryValue } from "./paths.js";

export type VisibilityOrigin =
  "@visibility" | "@defaultVisibility" | "implicit directory default";
export interface EffectiveVisibility {
  readonly values: readonly string[];
  readonly origin: VisibilityOrigin;
  readonly boundaries: readonly string[];
  readonly fileGrants: readonly {
    readonly audience: CompiledAudience;
    readonly sourceRoot: string;
  }[];
  readonly errors: readonly string[];
  readonly implicitDirectoryBoundary?: string;
}

export function effectiveVisibility(
  surface: ExportSurface,
  exporter: ts.SourceFile,
  sourceRoot: string,
  program?: ts.Program,
  inferredBoundaries: InferredBoundaries = {},
  implicitDirectoryBoundary = true,
  audiences: CompiledAudiences = new Map(),
): EffectiveVisibility {
  const direct = surfaceVisibilityValues(surface);
  const defaults = fileDefaultValues(exporter);
  const values =
    direct.length > 0
      ? direct
      : defaults.length > 0
        ? defaults
        : [relativePath(sourceRoot, path.dirname(exporter.fileName))];
  const origin: VisibilityOrigin =
    direct.length > 0
      ? "@visibility"
      : defaults.length > 0
        ? "@defaultVisibility"
        : "implicit directory default";
  const boundaries: string[] = [];
  const errors: string[] = [];
  const fileGrants = new Map<
    string,
    { audience: CompiledAudience; sourceRoot: string }
  >();

  if (origin === "implicit directory default") {
    return {
      values,
      origin,
      boundaries: [path.dirname(exporter.fileName)],
      errors,
      fileGrants: [],
    };
  }

  for (const value of values) {
    if (value === "*") {
      boundaries.push(sourceRoot);
      continue;
    }
    if (value.startsWith("#")) {
      const name = value.slice(1);
      const audience = audiences.get(name);
      if (audience) {
        fileGrants.set(name, { audience, sourceRoot });
        continue;
      }
      const config = Object.hasOwn(inferredBoundaries, name)
        ? inferredBoundaries[name]
        : undefined;
      if (!config) {
        errors.push(
          `Unknown visibility reference '${value}'. Configure it in inferredBoundaries or audiences.`,
        );
        continue;
      }
      const configError = validateInferredBoundaryConfig(name, config);
      if (configError) {
        errors.push(configError);
        continue;
      }
      const root = inferBoundaryRoot(
        exporter.fileName,
        sourceRoot,
        name,
        config,
        program,
      );
      if (root) boundaries.push(root);
      else
        errors.push(
          `Cannot infer boundary '${value}' for '${relativePath(sourceRoot, exporter.fileName)}'. Ensure the file is inside a qualifying directory beneath the configured ancestorDirectory (or source root).`,
        );
      continue;
    }
    const result = resolveDirectoryValue(sourceRoot, value);
    if (result.valid && result.absolutePath)
      boundaries.push(result.absolutePath);
    else errors.push(result.message ?? `Invalid visibility '${value}'.`);
  }
  const directory = path.resolve(path.dirname(exporter.fileName));
  if (implicitDirectoryBoundary) boundaries.push(directory);
  return {
    values,
    origin,
    boundaries: [...new Set(boundaries)],
    errors,
    fileGrants: [...fileGrants.values()],
    ...(implicitDirectoryBoundary
      ? { implicitDirectoryBoundary: directory }
      : {}),
  };
}

export function isVisibleTo(
  visibility: EffectiveVisibility,
  importerFileName: string,
): boolean {
  return (
    visibility.errors.length === 0 &&
    (visibility.boundaries.some((boundary) =>
      isInside(boundary, importerFileName),
    ) ||
      visibility.fileGrants.some(({ audience, sourceRoot }) =>
        matchesAudience(audience, sourceRoot, importerFileName),
      ))
  );
}

export function describeVisibility(
  visibility: EffectiveVisibility,
  sourceRoot: string,
): string {
  const boundary =
    visibility.boundaries
      .map((item) => relativePath(sourceRoot, item))
      .join(", ") ||
    (visibility.fileGrants.length ? "none" : "invalid boundary");
  const files = visibility.fileGrants.length
    ? `; file audiences: ${visibility.fileGrants.map(({ audience }) => `#${audience.name} [${audience.files.join(", ")}]`).join("; ")}`
    : "";
  const implicit = visibility.implicitDirectoryBoundary
    ? `; implicit directory boundary: ${relativePath(sourceRoot, visibility.implicitDirectoryBoundary)}`
    : "";
  return `${visibility.values.join(" | ")} from ${visibility.origin}; boundary: ${boundary}${files}${implicit}`;
}
