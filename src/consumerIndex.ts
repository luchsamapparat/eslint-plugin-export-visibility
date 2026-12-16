import path from "node:path";
import type ts from "typescript";
import { visitDependencies } from "./dependencies.js";
import { resolveModule } from "./moduleResolver.js";
import { inferSourceRoot } from "./sourceRoot.js";

interface ModuleConsumers {
  readonly wholeModule: Set<string>;
  readonly named: Map<string, Set<string>>;
}

const programIndexes = new WeakMap<
  ts.Program,
  Map<string, Map<ts.SourceFile, ModuleConsumers>>
>();

export function getModuleConsumers(
  program: ts.Program,
  sourceRoot: string,
  exporter: ts.SourceFile,
): ModuleConsumers | undefined {
  let project = programIndexes.get(program);
  if (!project) {
    project = new Map();
    programIndexes.set(program, project);
  }
  let index = project.get(sourceRoot);
  if (!index) {
    index = indexConsumers(program, sourceRoot);
    project.set(sourceRoot, index);
  }
  return index.get(exporter);
}

function indexConsumers(
  program: ts.Program,
  sourceRoot: string,
): Map<ts.SourceFile, ModuleConsumers> {
  const index = new Map<ts.SourceFile, ModuleConsumers>();
  const rootName = path.basename(sourceRoot);
  for (const importer of program.getSourceFiles()) {
    if (
      program.isSourceFileDefaultLibrary(importer) ||
      program.isSourceFileFromExternalLibrary(importer) ||
      inferSourceRoot(importer.fileName, program, rootName) !== sourceRoot
    )
      continue;

    visitDependencies(importer, program, (_node, specifier, names) => {
      if (names?.length === 0) return;
      const exporter = resolveModule(program, importer, specifier);
      if (
        !exporter ||
        program.isSourceFileFromExternalLibrary(exporter) ||
        inferSourceRoot(exporter.fileName, program, rootName) !== sourceRoot
      )
        return;

      let consumers = index.get(exporter);
      if (!consumers) {
        consumers = { wholeModule: new Set(), named: new Map() };
        index.set(exporter, consumers);
      }
      if (!names) {
        consumers.wholeModule.add(importer.fileName);
        return;
      }
      for (const name of names) {
        let files = consumers.named.get(name);
        if (!files) {
          files = new Set();
          consumers.named.set(name, files);
        }
        files.add(importer.fileName);
      }
    });
  }
  return index;
}
