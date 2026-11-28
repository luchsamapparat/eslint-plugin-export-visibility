import path from "node:path";
import ts from "typescript";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveModule } from "../src/moduleResolver.js";

void describe("module resolution", () => {
  void it("uses the active TypeScript program and its Bundler settings", () => {
    const project = path.resolve("test/fixtures/project");
    const configFile = ts.readConfigFile(
      path.join(project, "tsconfig.json"),
      (file) => ts.sys.readFile(file),
    );
    const parsed = ts.parseJsonConfigFileContent(
      configFile.config,
      ts.sys,
      project,
    );
    const program = ts.createProgram(parsed.fileNames, parsed.options);
    const importer = program.getSourceFile(
      path.join(project, "src/outside/invalid.ts"),
    )!;
    const resolved = resolveModule(program, importer, "../feature/private");
    assert.ok(resolved);
    assert.match(
      resolved.fileName.replaceAll("\\", "/"),
      /src\/feature\/private\.ts$/,
    );
  });
  void it("resolves NodeNext .js specifiers to TypeScript sources", () => {
    const project = path.resolve("test/fixtures/nodenext");
    const configFile = ts.readConfigFile(
      path.join(project, "tsconfig.json"),
      (file) => ts.sys.readFile(file),
    );
    const parsed = ts.parseJsonConfigFileContent(
      configFile.config,
      ts.sys,
      project,
    );
    const program = ts.createProgram(parsed.fileNames, parsed.options);
    const importer = program.getSourceFile(
      path.join(project, "src/consumer/consumer.ts"),
    )!;
    const resolved = resolveModule(program, importer, "../feature/model.js");
    assert.ok(resolved);
    assert.match(
      resolved.fileName.replaceAll("\\", "/"),
      /src\/feature\/model\.ts$/,
    );
  });
});
