import path from "node:path";
import ts from "typescript";
import { fileDefaultValues } from "./annotations.js";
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

  if (origin === "implicit directory default") {
    return {
      values,
      origin,
      boundaries: [path.dirname(exporter.fileName)],
      errors,
    };
  }

  for (const value of values) {
    if (value === "*") {
      boundaries.push(sourceRoot);
      continue;
    }
    if (value.startsWith("#")) {
      const name = value.slice(1);
      const config = inferredBoundaries[name];
      if (!config) {
        errors.push(
          `Unknown inferred boundary '${value}'. Configure it in inferredBoundaries.`,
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
    visibility.boundaries.some((boundary) =>
      isInside(boundary, importerFileName),
    )
  );
}

export function describeVisibility(
  visibility: EffectiveVisibility,
  sourceRoot: string,
): string {
  const boundary =
    visibility.boundaries
      .map((item) => relativePath(sourceRoot, item))
      .join(", ") || "invalid boundary";
  const implicit = visibility.implicitDirectoryBoundary
    ? `; implicit directory boundary: ${relativePath(sourceRoot, visibility.implicitDirectoryBoundary)}`
    : "";
  return `${visibility.values.join(" | ")} from ${visibility.origin}; boundary: ${boundary}${implicit}`;
}
