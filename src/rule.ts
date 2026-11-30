import path from "node:path";
import ts from "typescript";
import { ESLintUtils } from "@typescript-eslint/utils";
import { leadingFileAnnotations } from "./annotations.js";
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

type Options = [
  {
    sourceRootDirectory?: string;
    implicitDirectoryBoundary?: boolean;
    inferredBoundaries?: InferredBoundaries;
    audiences?: Audiences;
  }?,
];
type MessageIds = "violation";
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
    messages: { violation: "{{message}}" },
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
        validateOwnFile(
          sourceFile,
          sourceRoot,
          program,
          options?.inferredBoundaries ?? {},
          options?.implicitDirectoryBoundary ?? true,
          audiences,
          report,
        );
        validateDependencies(
          sourceFile,
          sourceRoot,
          program,
          options?.inferredBoundaries ?? {},
          options?.implicitDirectoryBoundary ?? true,
          audiences,
          report,
        );
      },
    };
  },
});

function validateOwnFile(
  sourceFile: ts.SourceFile,
  sourceRoot: string,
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
  for (const surface of enumerateExportSurfaces(sourceFile)) {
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
  for (const statement of sourceFile.statements) {
    if (
      ts.isImportDeclaration(statement) &&
      ts.isStringLiteralLike(statement.moduleSpecifier)
    ) {
      const names = importedNames(statement.importClause);
      checkModuleAccess(
        statement,
        statement.moduleSpecifier.text,
        names,
        sourceFile,
        sourceRoot,
        program,
        inferredBoundaries,
        implicitDirectoryBoundary,
        audiences,
        report,
      );
    } else if (
      ts.isExportDeclaration(statement) &&
      statement.moduleSpecifier &&
      ts.isStringLiteralLike(statement.moduleSpecifier) &&
      statement.exportClause &&
      ts.isNamedExports(statement.exportClause)
    ) {
      const names = statement.exportClause.elements.map(
        (element) => element.propertyName?.text ?? element.name.text,
      );
      checkModuleAccess(
        statement,
        statement.moduleSpecifier.text,
        names,
        sourceFile,
        sourceRoot,
        program,
        inferredBoundaries,
        implicitDirectoryBoundary,
        audiences,
        report,
      );
    }
  }
  const visit = (node: ts.Node): void => {
    if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteralLike(node.argument.literal)
    ) {
      let qualifier = node.qualifier;
      while (qualifier && ts.isQualifiedName(qualifier))
        qualifier = qualifier.left;
      checkModuleAccess(
        node,
        node.argument.literal.text,
        qualifier ? [qualifier.text] : undefined,
        sourceFile,
        sourceRoot,
        program,
        inferredBoundaries,
        implicitDirectoryBoundary,
        audiences,
        report,
      );
    }
    if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      node.moduleReference.expression &&
      ts.isStringLiteralLike(node.moduleReference.expression)
    ) {
      const specifier = node.moduleReference.expression.text;
      const target = resolveModule(program, sourceFile, specifier);
      if (
        target &&
        inferSourceRoot(target.fileName, program, path.basename(sourceRoot)) ===
          sourceRoot
      )
        report(
          node,
          `Internal import = require('${specifier}') is prohibited. Use an import declaration with explicit export names.`,
        );
    }
    const argument = ts.isCallExpression(node) ? node.arguments[0] : undefined;
    if (
      ts.isCallExpression(node) &&
      argument &&
      ts.isStringLiteralLike(argument)
    ) {
      const specifier = argument.text;
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        checkModuleAccess(
          node,
          specifier,
          undefined,
          sourceFile,
          sourceRoot,
          program,
          inferredBoundaries,
          implicitDirectoryBoundary,
          audiences,
          report,
        );
      } else if (
        ts.isIdentifier(node.expression) &&
        node.expression.text === "require" &&
        isModuleRequire(node.expression, program)
      ) {
        const target = resolveModule(program, sourceFile, specifier);
        if (
          target &&
          inferSourceRoot(
            target.fileName,
            program,
            path.basename(sourceRoot),
          ) === sourceRoot
        )
          report(
            node,
            `Opaque internal require('${specifier}') is prohibited. Use a typed import with explicit export names.`,
          );
      }
    }
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(sourceFile, visit);
}

function isModuleRequire(
  identifier: ts.Identifier,
  program: ts.Program,
): boolean {
  const symbol = program.getTypeChecker().getSymbolAtLocation(identifier);
  // An unresolved or ambient require may be the CommonJS loader. Concrete
  // lexical declarations (parameters, functions, imports, variables) shadow it.
  return !symbol?.declarations?.some(
    (declaration) =>
      !declaration.getSourceFile().isDeclarationFile &&
      !(ts.getCombinedModifierFlags(declaration) & ts.ModifierFlags.Ambient),
  );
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

function importedNames(
  clause: ts.ImportClause | undefined,
): readonly string[] | undefined {
  if (!clause) return undefined;
  const result: string[] = [];
  if (clause.name) result.push("default");
  if (clause.namedBindings) {
    if (ts.isNamespaceImport(clause.namedBindings)) return undefined;
    for (const element of clause.namedBindings.elements)
      result.push(element.propertyName?.text ?? element.name.text);
  }
  return result;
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
