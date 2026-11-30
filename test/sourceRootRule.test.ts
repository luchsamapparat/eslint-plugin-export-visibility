import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ESLint } from "eslint";
import tseslint from "typescript-eslint";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { format } from "node:util";
import plugin from "../src/index.js";

let project: string;

function eslint(sourceRootDirectory?: string): ESLint {
  return new ESLint({
    cwd: project,
    overrideConfigFile: true,
    overrideConfig: [
      {
        files: ["**/*.ts"],
        languageOptions: {
          // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion -- compatible with the oldest supported parser declarations
          parser: tseslint.parser as never,
          parserOptions: {
            // Repeated lint calls need full project information in CI too.
            disallowAutomaticSingleRunInference: true,
            project: "./tsconfig.json",
            tsconfigRootDir: project,
          },
        },
        plugins: { "export-visibility": plugin as unknown as ESLint.Plugin },
        rules: {
          "export-visibility/enforce": [
            "error",
            {
              ...(sourceRootDirectory === undefined
                ? {}
                : { sourceRootDirectory }),
              inferredBoundaries: { feature: { markerFiles: ["boundary.ts"] } },
            },
          ],
        },
      },
    ],
  });
}

void describe("configured source roots through ESLint", () => {
  before(() => {
    project = fs.mkdtempSync(
      path.join(os.tmpdir(), "export-visibility-roots-"),
    );
    const files: Record<string, string> = {
      "tsconfig.json": JSON.stringify({
        compilerOptions: {
          module: "ESNext",
          moduleResolution: "Bundler",
          strict: true,
        },
        include: ["**/*.ts"],
      }),
      "source/feature/private.ts":
        "export const value = 1; export type Model = number;",
      "source/feature/public.ts":
        "/** @visibility * */ export const value = 1;",
      "source/feature/scoped.ts":
        "/** @visibility consumer */ export const value = 1;",
      "source/feature/boundary.ts": "export {};",
      "source/feature/inferred.ts":
        "/** @visibility #feature */ export const value = 1;",
      "source/feature/consumer.ts": "import { value } from './inferred';",
      "source/consumer/main.ts": "export {};",
      "source/nested/source/private.ts": "export const value = 1;",
      "other/source/private.ts": "export const value = 1;",
      "src/feature/private.ts": "export const value = 1;",
      "src/consumer/main.ts": "import { value } from '../feature/private';",
      "outside.ts": "export * from './source/feature/private';",
    };
    for (const [file, content] of Object.entries(files)) {
      const target = path.join(project, file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content);
    }
  });
  after(() => fs.rmSync(project, { recursive: true, force: true }));

  for (const [caseIndex, text] of [
    "import { value } from '../feature/private';",
    "export { value } from '../feature/private';",
    "type Model = import('../feature/private').Model;",
    "void import('../feature/private');",
    "import value = require('../feature/private');",
    "declare function require(name: string): unknown; require('../feature/private');",
    "import { value } from '../feature/inferred';",
  ].entries()) {
    void it(
      format("checks custom-root dependency access: %s", text) +
        " [" +
        (caseIndex + 1) +
        "]",
      async () => {
        const [result] = await eslint("source").lintText(text, {
          filePath: path.join(project, "source/consumer/main.ts"),
        });
        assert.strictEqual(result!.messages.length, 1);
        assert.match(result!.messages[0]!.message, /Inaccessible|prohibited/);
      },
    );
  }

  void it("resolves explicit paths, wildcard visibility and inferred boundaries under a custom root", async () => {
    const checker = eslint("source");
    const [result] = await checker.lintText(
      "import { value as a } from '../feature/public'; import { value as b } from '../feature/scoped';",
      { filePath: path.join(project, "source/consumer/main.ts") },
    );
    assert.deepStrictEqual(result!.messages, []);
    const results = await checker.lintFiles(["source/feature/consumer.ts"]);
    assert.deepStrictEqual(
      results.flatMap((item) => item.messages),
      [],
    );
  });

  for (const [caseIndex, specifier] of [
    "../nested/source/private",
    "../../other/source/private",
  ].entries()) {
    void it(
      format("skips access across a separate root: %s", specifier) +
        " [" +
        (caseIndex + 1) +
        "]",
      async () => {
        const [result] = await eslint("source").lintText(
          `import { value } from '${specifier}';`,
          { filePath: path.join(project, "source/consumer/main.ts") },
        );
        assert.deepStrictEqual(result!.messages, []);
      },
    );
  }

  void it("preserves the default and skips files outside the selected root", async () => {
    for (const name of [undefined, "src"]) {
      const [result] = await eslint(name).lintFiles(["src/consumer/main.ts"]);
      assert.strictEqual(result!.messages.length, 1);
    }
    const results = await eslint("source").lintFiles([
      "src/consumer/main.ts",
      "outside.ts",
    ]);
    assert.deepStrictEqual(
      results.flatMap((item) => item.messages),
      [],
    );
    const [result] = await eslint().lintText(
      "export * from '../feature/private';",
      { filePath: path.join(project, "source/consumer/main.ts") },
    );
    assert.deepStrictEqual(result!.messages, []);
  });

  for (const [caseIndex, name] of [
    "",
    " ",
    ".",
    "..",
    "parent/source",
    "parent\\source",
    "/source",
    "C:\\source",
  ].entries()) {
    void it(
      format("rejects invalid configuration even outside a root: %j", name) +
        " [" +
        (caseIndex + 1) +
        "]",
      async () => {
        await assert.rejects(
          eslint(name).lintFiles(["outside.ts"]),
          name === "" ? /shorter than 1/ : /sourceRootDirectory/,
        );
      },
    );
  }
});
