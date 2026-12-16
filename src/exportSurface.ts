import ts from "typescript";
import { visibilityAnnotations, type Annotation } from "./annotations.js";

export interface ExportSurface {
  readonly name: string;
  readonly node: ts.Node;
  readonly declaration?: ts.Node;
  readonly reExportedName?: string;
  readonly moduleSpecifier?: string;
}

const programCaches = new WeakMap<
  ts.Program,
  Map<ts.SourceFile, readonly ExportSurface[]>
>();

export function enumerateExportSurfaces(
  sourceFile: ts.SourceFile,
  program?: ts.Program,
): readonly ExportSurface[] {
  if (program) {
    let cache = programCaches.get(program);
    if (!cache) {
      cache = new Map();
      programCaches.set(program, cache);
    }
    const cached = cache.get(sourceFile);
    if (cached) return cached;
    const result = enumerate(sourceFile);
    cache.set(sourceFile, result);
    return result;
  }
  return enumerate(sourceFile);
}

export function findExportSurface(
  sourceFile: ts.SourceFile,
  name: string,
  program?: ts.Program,
): ExportSurface | undefined {
  return enumerateExportSurfaces(sourceFile, program).find(
    (surface) => surface.name === name,
  );
}

function enumerate(sourceFile: ts.SourceFile): readonly ExportSurface[] {
  const surfaces: ExportSurface[] = [];
  const localDeclarations = collectLocalDeclarations(sourceFile);
  for (const statement of sourceFile.statements) {
    if (ts.isExportDeclaration(statement)) {
      if (statement.exportClause && ts.isNamedExports(statement.exportClause)) {
        const moduleSpecifier = stringModuleSpecifier(
          statement.moduleSpecifier,
        );
        for (const element of statement.exportClause.elements) {
          const localName = element.propertyName?.text ?? element.name.text;
          const declaration = localDeclarations.get(localName);
          surfaces.push({
            name: element.name.text,
            node: statement,
            ...(moduleSpecifier
              ? { moduleSpecifier, reExportedName: localName }
              : {}),
            ...(declaration ? { declaration } : {}),
          });
        }
      }
      continue;
    }
    if (ts.isExportAssignment(statement)) {
      surfaces.push({ name: "default", node: statement });
      continue;
    }
    if (!hasModifier(statement, ts.SyntaxKind.ExportKeyword)) continue;
    if (hasModifier(statement, ts.SyntaxKind.DefaultKeyword)) {
      surfaces.push({ name: "default", node: statement });
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        for (const name of bindingNames(declaration.name))
          surfaces.push({ name, node: statement, declaration: statement });
      }
    } else {
      const name = statementName(statement);
      if (name)
        surfaces.push({ name, node: statement, declaration: statement });
    }
  }
  return surfaces;
}

function collectLocalDeclarations(
  sourceFile: ts.SourceFile,
): Map<string, ts.Node> {
  const result = new Map<string, ts.Node>();
  for (const statement of sourceFile.statements) {
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        for (const name of bindingNames(declaration.name))
          result.set(name, statement);
      }
    } else {
      const name = statementName(statement);
      if (name) result.set(name, statement);
    }
  }
  return result;
}

function bindingNames(name: ts.BindingName): readonly string[] {
  if (ts.isIdentifier(name)) return [name.text];
  return name.elements.flatMap((element) =>
    ts.isOmittedExpression(element) ? [] : bindingNames(element.name),
  );
}

function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
  return (
    ts.canHaveModifiers(node) &&
    (ts.getModifiers(node)?.some((modifier) => modifier.kind === kind) ?? false)
  );
}

function stringModuleSpecifier(
  node: ts.Expression | undefined,
): string | undefined {
  return node && ts.isStringLiteralLike(node) ? node.text : undefined;
}

function statementName(statement: ts.Statement): string | undefined {
  if (
    ts.isFunctionDeclaration(statement) ||
    ts.isClassDeclaration(statement) ||
    ts.isInterfaceDeclaration(statement) ||
    ts.isTypeAliasDeclaration(statement) ||
    ts.isEnumDeclaration(statement) ||
    ts.isModuleDeclaration(statement)
  ) {
    return statement.name && ts.isIdentifier(statement.name)
      ? statement.name.text
      : undefined;
  }
  return undefined;
}

export function surfaceVisibilityValues(
  surface: ExportSurface,
): readonly string[] {
  return surfaceVisibilityAnnotations(surface).map((item) => item.value);
}

export function surfaceVisibilityAnnotations(
  surface: ExportSurface,
): readonly Annotation[] {
  const direct = visibilityAnnotations(surface.node);
  return direct.length > 0
    ? direct
    : surface.declaration && surface.declaration !== surface.node
      ? visibilityAnnotations(surface.declaration)
      : [];
}
