import path from "node:path";
import type ts from "typescript";
import type { Annotation } from "./annotations.js";
import { matchesAudience, type CompiledAudiences } from "./audience.js";
import { getModuleConsumers } from "./consumerIndex.js";
import {
  surfaceVisibilityAnnotations,
  type ExportSurface,
} from "./exportSurface.js";
import type { InferredBoundaries } from "./inferredBoundary.js";
import { isInside, relativePath } from "./paths.js";
import { resolveVisibilityGrant } from "./visibility.js";

type VisibilityScopeMode = boolean | "unused";

export interface VisibilityScopeOptions {
  /** Audit explicit directory grants. Defaults to true. */
  paths?: VisibilityScopeMode;
  /** Audit inferred directory grants. Defaults to true. */
  inferredBoundaries?: VisibilityScopeMode;
  /** Audit unused or redundant named file audiences. Defaults to true. */
  audiences?: boolean;
}

export function checkVisibilityScope(
  surfaces: readonly ExportSurface[],
  exporter: ts.SourceFile,
  sourceRoot: string,
  program: ts.Program,
  inferredBoundaries: InferredBoundaries,
  implicitDirectoryBoundary: boolean,
  audiences: CompiledAudiences,
  options: Required<VisibilityScopeOptions>,
  report: (annotation: Annotation, message: string) => void,
): void {
  const groups = new Map<
    number,
    {
      annotations: readonly Annotation[];
      names: Set<string>;
    }
  >();
  for (const surface of surfaces) {
    const annotations = surfaceVisibilityAnnotations(surface);
    if (!annotations.some(({ value }) => value !== "*")) continue;
    const first = annotations[0]!;
    let group = groups.get(first.pos);
    if (!group) {
      group = { annotations, names: new Set() };
      groups.set(first.pos, group);
    }
    group.names.add(surface.name);
  }

  const implicitDirectory = implicitDirectoryBoundary
    ? path.dirname(exporter.fileName)
    : undefined;
  for (const { annotations, names } of groups.values()) {
    const grants = annotations.map(({ value }) =>
      resolveVisibilityGrant(
        value,
        exporter,
        sourceRoot,
        program,
        inferredBoundaries,
        audiences,
      ),
    );
    if (grants.some((grant) => "error" in grant)) continue;

    const modes = annotations.map(({ value }, index) => {
      if (value === "*") return false;
      if ("audience" in grants[index]!) return options.audiences;
      return value.startsWith("#") ? options.inferredBoundaries : options.paths;
    });
    if (!modes.some(Boolean)) continue;

    const consumers = getModuleConsumers(program, sourceRoot, exporter);
    const files = new Set(consumers?.wholeModule);
    for (const name of names) {
      for (const file of consumers?.named.get(name) ?? []) files.add(file);
    }

    // Analyze each tag in isolation: only a consumer with one matching grant
    // needs that grant. Files already covered implicitly need no explicit grant.
    const requiredDirectories = new Map<number, string>();
    for (const file of files) {
      if (implicitDirectory && isInside(implicitDirectory, file)) continue;
      const matching = grants.findIndex((grant) => matchesGrant(grant, file));
      if (
        matching === -1 ||
        !modes[matching] ||
        grants.some(
          (grant, index) => index > matching && matchesGrant(grant, file),
        )
      )
        continue;
      const directory = path.dirname(file);
      let common = requiredDirectories.get(matching) ?? directory;
      while (!isInside(common, directory)) common = path.dirname(common);
      requiredDirectories.set(matching, common);
    }

    const exports = [...names].map((name) => `'${name}'`).join(", ");
    for (const [index, annotation] of annotations.entries()) {
      const mode = modes[index];
      if (!mode) continue;
      const target = `@visibility ${annotation.value} on ${exports}`;
      const directory = requiredDirectories.get(index);
      const grant = grants[index]!;
      if (!directory) {
        report(
          annotation,
          `${target} is unused or redundant; no observed consumer needs this grant.`,
        );
      } else if (
        mode === true &&
        "boundary" in grant &&
        !isInside(directory, grant.boundary)
      ) {
        report(
          annotation,
          `${target} is broader than observed usage; '${relativePath(sourceRoot, directory)}' covers the consumers that need this grant.`,
        );
      }
    }
  }
}

function matchesGrant(
  grant: ReturnType<typeof resolveVisibilityGrant>,
  file: string,
): boolean {
  if ("boundary" in grant) return isInside(grant.boundary, file);
  return (
    "audience" in grant &&
    matchesAudience(grant.audience, grant.sourceRoot, file)
  );
}
