import ts from "typescript";

type DependencyVisitor = (
  node: ts.Node,
  specifier: string,
  names: readonly string[] | undefined,
  opaque?: "importEquals" | "require",
) => void;

export function visitDependencies(
  sourceFile: ts.SourceFile,
  program: ts.Program,
  dependency: DependencyVisitor,
): void {
  for (const statement of sourceFile.statements) {
    if (
      ts.isImportDeclaration(statement) &&
      ts.isStringLiteralLike(statement.moduleSpecifier)
    ) {
      dependency(
        statement,
        statement.moduleSpecifier.text,
        importedNames(statement.importClause),
      );
    } else if (
      ts.isExportDeclaration(statement) &&
      statement.moduleSpecifier &&
      ts.isStringLiteralLike(statement.moduleSpecifier) &&
      statement.exportClause &&
      ts.isNamedExports(statement.exportClause)
    ) {
      dependency(
        statement,
        statement.moduleSpecifier.text,
        statement.exportClause.elements.map(
          (element) => element.propertyName?.text ?? element.name.text,
        ),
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
      dependency(
        node,
        node.argument.literal.text,
        qualifier ? [qualifier.text] : undefined,
      );
    }
    if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      node.moduleReference.expression &&
      ts.isStringLiteralLike(node.moduleReference.expression)
    ) {
      dependency(
        node,
        node.moduleReference.expression.text,
        undefined,
        "importEquals",
      );
    }
    const argument = ts.isCallExpression(node) ? node.arguments[0] : undefined;
    if (
      ts.isCallExpression(node) &&
      argument &&
      ts.isStringLiteralLike(argument)
    ) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        dependency(node, argument.text, undefined);
      } else if (
        ts.isIdentifier(node.expression) &&
        node.expression.text === "require" &&
        isModuleRequire(node.expression, program)
      ) {
        dependency(node, argument.text, undefined, "require");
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
