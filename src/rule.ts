import path from "node:path";
import ts from "typescript";
import { ESLintUtils } from "@typescript-eslint/utils";
import { leadingFileAnnotations } from "./annotations.js";
import { visitDependencies } from "./dependencies.js";
import {
  compileAudiences,
  type Audiences,
  type CompiledAudiences,
} from "./audience.js";
import {
  enumerateExportSurfaces,
  findExportSurface,
  type ExportSurface,
} from "./exportSurface.js";
import { resolveModule } from "./moduleResolver.js";
import { inferSourceRoot } from "./sourceRoot.js";
import { isInside, relativePath } from "./paths.js";
import {
  validateInferredBoundaryConfig,
  type InferredBoundaries,
} from "./inferredBoundary.js";
import {
  describeVisibility,
  effectiveVisibility,
  isVisibleTo,
} from "./visibility.js";
import {
  checkVisibilityScope,
  type VisibilityScopeOptions,
} from "./visibilityScope.js";

type Options = [
  {
    sourceRootDirectory?: string;
    implicitDirectoryBoundary?: boolean;
    checkVisibilityScope?: boolean | VisibilityScopeOptions;
    inferredBoundaries?: InferredBoundaries;
    audiences?: Audiences;
  }?,
];
type MessageIds = "violation" | "visibilityScope";
const directoryScopeModeSchema = {
  anyOf: [
    { type: "boolean" as const },
    { type: "string" as const, enum: ["unused"] },
  ],
};
const createRule = ESLintUtils.RuleCreator(
  (name) =>
    `https://www.npmjs.com/package/eslint-plugin-export-visibility#export-visibility${name}`,
);

export const enforceRule = createRule<Options, MessageIds>({
  name: "enforce",
  meta: {
    type: "problem",
    docs: {
      description: "Enforce per-export TypeScript visibility annotations.",
    },
    schema: [
      {
        type: "object",
        additionalProperties: false,
        properties: {
          sourceRootDirectory: { type: "string", minLength: 1 },
          implicitDirectoryBoundary: { type: "boolean" },
          checkVisibilityScope: {
            anyOf: [
              { type: "boolean" },
              {
                type: "object",
                additionalProperties: false,
                properties: {
                  paths: directoryScopeModeSchema,
                  inferredBoundaries: directoryScopeModeSchema,
                  audiences: { type: "boolean" },
                },
              },
            ],
          },
          audiences: {
            type: "object",
            additionalProperties: {
              type: "object",
              additionalProperties: false,
              required: ["files"],
              properties: {
                files: {
                  type: "array",
                  minItems: 1,
                  items: { type: "string", minLength: 1 },
                },
              },
            },
          },
          inferredBoundaries: {
            type: "object",
            additionalProperties: {
              type: "object",
              additionalProperties: false,
              properties: {
                directoryPattern: { type: "string", minLength: 1 },
                markerFiles: {
                  type: "array",
                  items: {
                    anyOf: [
                      { type: "string", minLength: 1 },
                      {
                        type: "array",
                        minItems: 1,
                        items: { type: "string", minLength: 1 },
                      },
                    ],
                  },
                },
                markerChildDirectories: {
                  type: "array",
                  items: {
                    anyOf: [
                      { type: "string", minLength: 1 },
                      {
                        type: "array",
                        minItems: 1,
                        items: { type: "string", minLength: 1 },
                      },
                    ],
                  },
                },
                ancestorDirectory: { type: "string", minLength: 1 },
                excludedDirectories: {
                  type: "array",
                  items: { type: "string", minLength: 1 },
                },
              },
              anyOf: [
                { type: "object", required: ["directoryPattern"] },
                {
                  type: "object",
                  required: ["markerFiles"],
                  properties: {
                    markerFiles: { type: "array", minItems: 1 },
                  },
                },
                {
                  type: "object",
                  required: ["markerChildDirectories"],
                  properties: {
                    markerChildDirectories: { type: "array", minItems: 1 },
                  },
                },
              ],
            },
          },
        },
      },
    ],
    messages: { violation: "{{message}}", visibilityScope: "{{message}}" },
  },
  defaultOptions: [{}],
  create(context, [options]) {
    const sourceRootDirectory = options?.sourceRootDirectory ?? "src";
    if (
      sourceRootDirectory.trim().length === 0 ||
      sourceRootDirectory === "." ||
      sourceRootDirectory === ".." ||
      /[\\/]/.test(sourceRootDirectory)
    ) {
      throw new Error(
        "Invalid sourceRootDirectory. Use a non-empty directory basename without path separators, '.' or '..'.",
      );
    }
    for (const [name, config] of Object.entries(
      options?.inferredBoundaries ?? {},
    )) {
      const error = validateInferredBoundaryConfig(name, config);
      if (error) throw new Error(error);
    }
    const audiences = compileAudiences(
      options?.audiences,
      options?.inferredBoundaries,
    );
    const services = ESLintUtils.getParserServices(context);
    const program = services.program;
    const sourceFile = services.esTreeNodeToTSNodeMap.get(
      context.sourceCode.ast,
    );
    const sourceRoot = inferSourceRoot(
      sourceFile.fileName,
      program,
      sourceRootDirectory,
    );
    if (!sourceRoot || !program) return {};
    const scopeOptions =
      options?.checkVisibilityScope === true
        ? {}
        : options?.checkVisibilityScope;
    const scopeModes = scopeOptions && {
      paths: scopeOptions.paths ?? true,
      inferredBoundaries: scopeOptions.inferredBoundaries ?? true,
      audiences: scopeOptions.audiences ?? true,
    };

    const report = (node: ts.Node, message: string): void => {
      const mapped =
        services.tsNodeToESTreeNodeMap.get(node) ?? context.sourceCode.ast;
      context.report({
        node: mapped,
        messageId: "violation",
        data: { message },
      });
    };

    return {
      "Program:exit"() {
        const surfaces = enumerateExportSurfaces(sourceFile);
        const inferredBoundaries = options?.inferredBoundaries ?? {};
        const implicitDirectoryBoundary =
          options?.implicitDirectoryBoundary ?? true;
        validateOwnFile(
          sourceFile,
          sourceRoot,
          surfaces,
          program,
          inferredBoundaries,
          implicitDirectoryBoundary,
          audiences,
          report,
        );
        validateDependencies(
          sourceFile,
          sourceRoot,
          program,
          inferredBoundaries,
          implicitDirectoryBoundary,
          audiences,
          report,
        );
        if (scopeModes && Object.values(scopeModes).some(Boolean)) {
          checkVisibilityScope(
            surfaces,
            sourceFile,
            sourceRoot,
            program,
            inferredBoundaries,
            implicitDirectoryBoundary,
            audiences,
            scopeModes,
            (annotation, message) =>
              context.report({
                loc: {
                  start: context.sourceCode.getLocFromIndex(annotation.pos),
                  end: context.sourceCode.getLocFromIndex(annotation.end),
                },
                messageId: "visibilityScope",
                data: { message },
              }),
          );
        }
      },
    };
  },
});

function validateOwnFile(
  sourceFile: ts.SourceFile,
  sourceRoot: string,
  surfaces: readonly ExportSurface[],
  program: ts.Program,
  inferredBoundaries: InferredBoundaries,
  implicitDirectoryBoundary: boolean,
  audiences: CompiledAudiences,
  report: Reporter,
): void {
  const leadingDefaults = leadingFileAnnotations(sourceFile).filter(
    (item) => item.name === "defaultVisibility",
  );
  if (leadingDefaults.length > 1)
    report(
      sourceFile.statements[0] ?? sourceFile,
      "Only one @defaultVisibility tag is allowed in the leading file JSDoc.",
    );

  const laterExportNames = new Set<string>();
  const permittedVisibilityNodes = new Set<ts.Node>();
  for (const statement of sourceFile.statements) {
    if (
      ts.isExportDeclaration(statement) &&
      statement.exportClause &&
      ts.isNamedExports(statement.exportClause) &&
      !statement.moduleSpecifier
    ) {
      for (const element of statement.exportClause.elements)
        laterExportNames.add(element.propertyName?.text ?? element.name.text);
    }
  }
  for (const statement of sourceFile.statements) {
    if (isExportSurface(statement, laterExportNames))
      permittedVisibilityNodes.add(statement);
    if (
      ts.isExportDeclaration(statement) &&
      (!statement.exportClause || ts.isNamespaceExport(statement.exportClause))
    )
      report(
        statement,
        "export * is not supported because it bypasses per-export visibility. Use explicit named re-exports.",
      );
  }
  const firstStatement = sourceFile.statements[0];
  const inspectedTags = new Set<ts.JSDocTag>();
  const inspectAnnotations = (node: ts.Node): void => {
    for (const tag of ts.getJSDocTags(node)) {
      // TypeScript exposes a variable statement's tags on its declarations too.
      // The first visit owns the attachment; do not validate inherited tags again.
      if (inspectedTags.has(tag)) continue;
      inspectedTags.add(tag);
      const spelling = tag.tagName.text;
      const normalized = spelling.toLowerCase();
      if (
        (normalized === "visibility" || normalized === "defaultvisibility") &&
        spelling !==
          (normalized === "visibility" ? "visibility" : "defaultVisibility")
      ) {
        report(
          node,
          `Invalid annotation spelling '@${spelling}'. Use '${normalized === "visibility" ? "@visibility" : "@defaultVisibility"}'.`,
        );
      }
      if (spelling === "visibility" && !permittedVisibilityNodes.has(node)) {
        report(
          node,
          "@visibility is only valid on an exported declaration or named export statement. Export the declaration or remove the annotation.",
        );
      }
      if (spelling === "defaultVisibility" && node !== firstStatement) {
        report(
          node,
          "@defaultVisibility is only valid in the leading file-level JSDoc.",
        );
      }
    }
    ts.forEachChild(node, inspectAnnotations);
  };
  ts.forEachChild(sourceFile, inspectAnnotations);
  for (const surface of surfaces) {
    const visibility = effectiveVisibility(
      surface,
      sourceFile,
      sourceRoot,
      program,
      inferredBoundaries,
      implicitDirectoryBoundary,
      audiences,
    );
    for (const error of visibility.errors)
      report(
        surface.node,
        `${error} Correct the annotation without widening visibility unnecessarily.`,
      );
  }
}

function validateDependencies(
  sourceFile: ts.SourceFile,
  sourceRoot: string,
  program: ts.Program,
  inferredBoundaries: InferredBoundaries,
  implicitDirectoryBoundary: boolean,
  audiences: CompiledAudiences,
  report: Reporter,
): void {
  visitDependencies(sourceFile, program, (node, specifier, names, opaque) => {
    if (!opaque) {
      checkModuleAccess(
        node,
        specifier,
        names,
        sourceFile,
        sourceRoot,
        program,
        inferredBoundaries,
        implicitDirectoryBoundary,
        audiences,
        report,
      );
      return;
    }
    const target = resolveModule(program, sourceFile, specifier);
    if (
      target &&
      inferSourceRoot(target.fileName, program, path.basename(sourceRoot)) ===
        sourceRoot
    ) {
      report(
        node,
        opaque === "importEquals"
          ? `Internal import = require('${specifier}') is prohibited. Use an import declaration with explicit export names.`
          : `Opaque internal require('${specifier}') is prohibited. Use a typed import with explicit export names.`,
      );
    }
  });
}

function checkModuleAccess(
  node: ts.Node,
  specifier: string,
  names: readonly string[] | undefined,
  importer: ts.SourceFile,
  sourceRoot: string,
  program: ts.Program,
  inferredBoundaries: InferredBoundaries,
  implicitDirectoryBoundary: boolean,
  audiences: CompiledAudiences,
  report: Reporter,
): void {
  const exporter = resolveModule(program, importer, specifier);
  if (
    !exporter ||
    inferSourceRoot(exporter.fileName, program, path.basename(sourceRoot)) !==
      sourceRoot ||
    !isInside(sourceRoot, exporter.fileName)
  )
    return;
  const surfaces = names
    ? names
        .map((name) => findExportSurface(exporter, name, program))
        .filter((item): item is ExportSurface => item !== undefined)
    : enumerateExportSurfaces(exporter, program);
  const inaccessible: string[] = [];
  for (const surface of surfaces) {
    const visibility = effectiveVisibility(
      surface,
      exporter,
      sourceRoot,
      program,
      inferredBoundaries,
      implicitDirectoryBoundary,
      audiences,
    );
    if (visibility.errors.length > 0) {
      report(
        node,
        `Cannot validate access to export '${surface.name}' from '${relativePath(sourceRoot, exporter.fileName)}': ${visibility.errors.join(" ")} Correct the export's visibility annotation or boundary configuration.`,
      );
    } else if (!isVisibleTo(visibility, importer.fileName)) {
      inaccessible.push(
        `'${surface.name}' (${describeVisibility(visibility, sourceRoot)})`,
      );
    }
  }
  if (inaccessible.length > 0) {
    const importerPath = relativePath(sourceRoot, importer.fileName);
    const exporterPath = relativePath(sourceRoot, exporter.fileName);
    const correction = names
      ? "Move the import to an allowed file or directory, or choose an accessible export."
      : "Use named imports containing only accessible exports.";
    report(
      node,
      `Inaccessible export${inaccessible.length === 1 ? "" : "s"} ${inaccessible.join(", ")} imported by '${importerPath}' from '${exporterPath}'. ${correction}`,
    );
  }
}

function isExportSurface(
  statement: ts.Statement,
  laterExportNames: ReadonlySet<string>,
): boolean {
  if (ts.isExportDeclaration(statement) || ts.isExportAssignment(statement))
    return true;
  if (
    ts.canHaveModifiers(statement) &&
    ts
      .getModifiers(statement)
      ?.some((item) => item.kind === ts.SyntaxKind.ExportKeyword)
  )
    return true;
  if (ts.isVariableStatement(statement))
    return statement.declarationList.declarations.some(
      (declaration) =>
        ts.isIdentifier(declaration.name) &&
        laterExportNames.has(declaration.name.text),
    );
  if (
    ts.isFunctionDeclaration(statement) ||
    ts.isClassDeclaration(statement) ||
    ts.isInterfaceDeclaration(statement) ||
    ts.isTypeAliasDeclaration(statement) ||
    ts.isEnumDeclaration(statement) ||
    ts.isModuleDeclaration(statement)
  ) {
    return (
      statement.name != null &&
      ts.isIdentifier(statement.name) &&
      laterExportNames.has(statement.name.text)
    );
  }
  return false;
}

type Reporter = (node: ts.Node, message: string) => void;
