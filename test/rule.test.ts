import path from "node:path";
import { ESLint } from "eslint";
import tseslint from "typescript-eslint";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { format } from "node:util";
import plugin from "../src/index.js";

const project = path.resolve("test/fixtures/project");

function eslint(
  inferredBoundaries: Record<string, unknown> = {
    claim: {
      ancestorDirectory: "useCases",
      markerFiles: ["*UseCase.ts"],
    },
  },
  implicitDirectoryBoundary?: unknown,
): ESLint {
  return new ESLint({
    cwd: project,
    overrideConfigFile: true,
    overrideConfig: [
      {
        files: ["**/*.ts"],
        languageOptions: {
          // ESLint 9.0 and current types disagree about the parser module shape.
          // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion -- needed by the oldest supported declarations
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
              inferredBoundaries,
              ...(implicitDirectoryBoundary === undefined
                ? {}
                : { implicitDirectoryBoundary }),
            },
          ],
        },
      },
    ],
  });
}

void describe("export-visibility/enforce", () => {
  for (const [caseIndex, inferredBoundaries] of [
    { bad: { ancestorDirectory: "../escape", directoryPattern: "feature" } },
    { "bad/name": { directoryPattern: "feature" } },
    { bad: { directoryPattern: "feature/path" } },
    { bad: { markerFiles: ["../marker.ts"] } },
    { bad: { markerChildDirectories: ["parent/child"] } },
    { bad: { directoryPattern: "feature", excludedDirectories: ["../test"] } },
  ].entries()) {
    void it(
      format(
        "rejects invalid boundary configuration even when unused: %j",
        inferredBoundaries,
      ) +
        " [" +
        (caseIndex + 1) +
        "]",
      async () => {
        await assert.rejects(
          eslint(inferredBoundaries).lintText("export const value = 1;", {
            filePath: path.join(project, "src/outside/invalid.ts"),
          }),
          /Invalid/,
        );
      },
    );
  }
  for (const [caseIndex, text] of [
    "/** @visibility * */ export const value = 1;",
    "/** @visibility * */ export const one = 1, two = 2;",
    "/** @visibility * */ export const { value } = { value: 1 };",
    "/** @defaultVisibility common */ export const value = 1;",
  ].entries()) {
    void it(
      format(
        "accepts variable statement annotations without inherited-tag errors: %s",
        text,
      ) +
        " [" +
        (caseIndex + 1) +
        "]",
      async () => {
        const [result] = await eslint().lintText(text, {
          filePath: path.join(project, "src/outside/invalid.ts"),
        });
        assert.deepStrictEqual(result!.messages, []);
      },
    );
  }
  void it("reports a misplaced variable annotation only once", async () => {
    const [result] = await eslint().lintText(
      "/** @visibility * */ const value = 1;",
      { filePath: path.join(project, "src/outside/invalid.ts") },
    );
    assert.strictEqual(result!.messages.length, 1);
    assert.ok(
      result!.messages[0]!.message.includes("@visibility is only valid"),
    );
  });
  void it("reports duplicate defaults across separate leading JSDoc blocks", async () => {
    const [result] = await eslint().lintText(
      "/** @defaultVisibility common */\n/** @defaultVisibility application */\nexport function value() {}",
      { filePath: path.join(project, "src/outside/invalid.ts") },
    );
    assert.strictEqual(result!.messages.length, 1);
    assert.ok(
      result!.messages[0]!.message.includes("Only one @defaultVisibility"),
    );
  });
  void it("reports inaccessible named and default imports with actionable context", async () => {
    const [result] = await eslint().lintFiles(["src/outside/invalid.ts"]);
    assert.strictEqual(result!.messages.length, 1);
    assert.ok(result!.messages[0]!.message.includes("'default'"));
    assert.ok(result!.messages[0]!.message.includes("'privateValue'"));
    assert.ok(result!.messages[0]!.message.includes("outside/invalid.ts"));
    assert.ok(result!.messages[0]!.message.includes("feature/private.ts"));
  });
  void it("accepts visible named, type-only, and configured-boundary imports", async () => {
    const results = await eslint().lintFiles([
      "src/common/valid.ts",
      "src/useCases/claims/ui/consumer.ts",
    ]);
    assert.deepStrictEqual(
      results.flatMap((result) => result.messages),
      [],
    );
  });
  void it("enforces a configured #boundary through the ESLint rule", async () => {
    const configured = eslint({
      claim: {
        ancestorDirectory: "useCases",
        markerFiles: ["*UseCase.ts"],
      },
    });
    const results = await configured.lintFiles([
      "src/useCases/claims/ui/consumer.ts",
    ]);
    assert.deepStrictEqual(
      results.flatMap((result) => result.messages),
      [],
    );
  });
  void it("reports invalid exporter visibility even when only the importer is linted", async () => {
    const [result] = await eslint({}).lintText(
      "import type { ClaimModel } from '../useCases/claims/controller/model';",
      { filePath: path.join(project, "src/outside/invalid.ts") },
    );
    assert.strictEqual(result!.messages.length, 1);
    assert.ok(
      result!.messages[0]!.message.includes(
        "Cannot validate access to export 'ClaimModel'",
      ),
    );
    assert.ok(
      result!.messages[0]!.message.includes(
        "Unknown visibility reference '#claim'",
      ),
    );
  });
  for (const [caseIndex, file] of [
    "namespace.ts",
    "dynamic.ts",
    "side-effect.ts",
  ].entries()) {
    void it(
      format("requires every exposed symbol for opaque import form %s", file) +
        " [" +
        (caseIndex + 1) +
        "]",
      async () => {
        const [result] = await eslint().lintFiles([`src/outside/${file}`]);
        assert.ok(result!.messages[0]!.message.includes("Use named imports"));
        assert.ok(result!.messages[0]!.message.includes("privateValue"));
      },
    );
  }
  void it("rejects opaque internal require calls", async () => {
    const [result] = await eslint().lintFiles(["src/outside/require.ts"]);
    assert.ok(result!.messages[0]!.message.includes("Opaque internal require"));
  });
  for (const [caseIndex, text] of [
    "function run(require: (value: string) => unknown) { return require('../feature/private'); }",
    "function require(value: string) { return value; } export const result = require('../feature/private');",
    "const require = (value: string) => value; export const result = require('../feature/private');",
  ].entries()) {
    void it(
      format(
        "does not confuse a shadowed require with module loading: %s",
        text,
      ) +
        " [" +
        (caseIndex + 1) +
        "]",
      async () => {
        const [result] = await eslint().lintText(text, {
          filePath: path.join(project, "src/outside/invalid.ts"),
        });
        assert.deepStrictEqual(result!.messages, []);
      },
    );
  }
  void it("still rejects an ambient CommonJS require", async () => {
    const [result] = await eslint().lintText(
      "declare const require: (value: string) => unknown; export const result = require('../feature/private');",
      { filePath: path.join(project, "src/outside/invalid.ts") },
    );
    assert.strictEqual(result!.messages.length, 1);
    assert.ok(result!.messages[0]!.message.includes("require"));
  });
  for (const [caseIndex, text] of [
    "export type Leak = import('../feature/private').CommonValue;",
    "export type Leak = typeof import('../feature/private').privateValue;",
    "export type Leak = typeof import('../feature/private');",
  ].entries()) {
    void it(
      format("checks import-type expressions: %s", text) +
        " [" +
        (caseIndex + 1) +
        "]",
      async () => {
        const [result] = await eslint().lintText(text, {
          filePath: path.join(project, "src/outside/invalid.ts"),
        });
        assert.strictEqual(result!.messages.length, 1);
        assert.ok(result!.messages[0]!.message.includes("Inaccessible export"));
      },
    );
  }
  void it("accepts an accessible qualified import type", async () => {
    const [result] = await eslint().lintText(
      "export type Allowed = typeof import('../feature/private').publicValue;",
      { filePath: path.join(project, "src/outside/invalid.ts") },
    );
    assert.deepStrictEqual(result!.messages, []);
  });
  for (const [caseIndex, text] of [
    "export const leak = import('../feature/private', {});",
    "export const leak = import('../feature/private', { with: { type: 'json' } });",
  ].entries()) {
    void it(
      format("checks dynamic imports with options: %s", text) +
        " [" +
        (caseIndex + 1) +
        "]",
      async () => {
        const [result] = await eslint().lintText(text, {
          filePath: path.join(project, "src/outside/invalid.ts"),
        });
        assert.strictEqual(result!.messages.length, 1);
        assert.ok(result!.messages[0]!.message.includes("privateValue"));
      },
    );
  }
  void it("rejects internal import = require instead of exposing its exports", async () => {
    const [result] = await eslint().lintText(
      "import model = require('../feature/private'); export const leak = model.publicValue;",
      { filePath: path.join(project, "src/outside/invalid.ts") },
    );
    assert.strictEqual(result!.messages.length, 1);
    assert.ok(result!.messages[0]!.message.includes("import = require"));
    assert.ok(result!.messages[0]!.message.includes("prohibited"));
  });
  void it("checks re-export access but preserves the consumer-facing surface", async () => {
    const results = await eslint().lintFiles([
      "src/outside/reexport.ts",
      "src/application/reexport-consumer.ts",
    ]);
    assert.ok(results[0]!.messages[0]!.message.includes("'privateValue'"));
    assert.deepStrictEqual(results[1]!.messages, []);
  });
  void it("rejects export stars and misplaced annotations", async () => {
    const results = await eslint().lintFiles([
      "src/outside/star.ts",
      "src/outside/bad-annotations.ts",
    ]);
    assert.strictEqual(
      results[0]!.messages.some((message) =>
        message.message.includes("export *"),
      ),
      true,
    );
    for (const expected of [
      "Invalid annotation spelling",
      "@visibility is only valid",
      "@defaultVisibility is only valid",
    ]) {
      assert.strictEqual(
        results[1]!.messages.some(({ message }) => message.includes(expected)),
        true,
      );
    }
  });

  void it("allows index modules and checks their named re-export audiences", async () => {
    const configured = eslint();
    const [index] = await configured.lintFiles(["src/outside/index.ts"]);
    assert.deepStrictEqual(index!.messages, []);
    for (const [file, allowed] of [
      ["common/valid.ts", true],
      ["application/reexport-consumer.ts", false],
    ] as const) {
      const [consumer] = await configured.lintText(
        "import { publicValue } from '../outside/index';",
        { filePath: path.join(project, "src", file) },
      );
      if (allowed) assert.deepStrictEqual(consumer!.messages, []);
      else {
        assert.strictEqual(consumer!.messages.length, 1);
        assert.ok(
          consumer!.messages[0]!.message.includes("Inaccessible export"),
        );
      }
    }
    const [invalid] = await configured.lintText(
      "export { privateValue } from '../feature/private';",
      { filePath: path.join(project, "src/outside/index.ts") },
    );
    assert.strictEqual(invalid!.messages.length, 1);
    assert.ok(invalid!.messages[0]!.message.includes("Inaccessible export"));
  });

  for (const [caseIndex, enabled] of [undefined, true, false].entries()) {
    void it(
      format(
        "applies the directory option to all supported import forms (%s)",
        enabled,
      ) +
        " [" +
        (caseIndex + 1) +
        "]",
      async () => {
        const configured = eslint(undefined, enabled);
        for (const text of [
          "import { value } from './audience';",
          "import type { Model } from './audience';",
          "import * as audience from './audience';",
          "import './audience';",
          "export const loaded = import('./audience');",
          "export type T = import('./audience').Model;",
          "export { value } from './audience';",
        ]) {
          const [result] = await configured.lintText(text, {
            filePath: path.join(project, "src/feature/nested/consumer.ts"),
          });
          if (enabled === false)
            assert.ok(
              result!.messages[0]!.message.includes("Inaccessible export"),
            );
          else assert.deepStrictEqual(result!.messages, []);
        }
        const [outside] = await configured.lintText(
          "import { value } from './nested/audience';",
          { filePath: path.join(project, "src/feature/consumer.ts") },
        );
        assert.ok(
          outside!.messages[0]!.message.includes("Inaccessible export"),
        );
      },
    );
  }
  for (const [caseIndex, enabled] of [undefined, true, false].entries()) {
    void it(
      format(
        "uses the re-exporting directory for the new surface (%s)",
        enabled,
      ) +
        " [" +
        (caseIndex + 1) +
        "]",
      async () => {
        const configured = eslint(undefined, enabled);
        const [facade] = await configured.lintFiles([
          "src/feature/nested/facade.ts",
        ]);
        assert.deepStrictEqual(facade!.messages, []);
        const [local] = await configured.lintText(
          "import { exposed } from './facade';",
          { filePath: path.join(project, "src/feature/nested/consumer.ts") },
        );
        assert.strictEqual(local!.messages.length, enabled === false ? 1 : 0);
        const [parent] = await configured.lintText(
          "import { exposed } from './nested/facade'; import { privateValue } from './private';",
          { filePath: path.join(project, "src/feature/consumer.ts") },
        );
        assert.strictEqual(parent!.messages.length, 1);
        assert.ok(parent!.messages[0]!.message.includes("'exposed'"));
      },
    );
  }
  void it("does not hide invalid exporter annotations for local imports", async () => {
    const [result] = await eslint().lintText(
      "import { invalid } from './invalid';",
      { filePath: path.join(project, "src/feature/nested/consumer.ts") },
    );
    assert.strictEqual(result!.messages.length, 1);
    assert.ok(
      result!.messages[0]!.message.includes(
        "Unknown visibility reference '#missing'",
      ),
    );
    const [own] = await eslint().lintFiles(["src/feature/nested/invalid.ts"]);
    assert.ok(
      own!.messages[0]!.message.includes(
        "Unknown visibility reference '#missing'",
      ),
    );
  });
  for (const [caseIndex, value] of ["true", 1, null].entries()) {
    void it(
      format("rejects nonboolean implicitDirectoryBoundary: %s", value) +
        " [" +
        (caseIndex + 1) +
        "]",
      async () => {
        await assert.rejects(
          eslint(undefined, value).lintText("export {};", {
            filePath: path.join(project, "src/feature/nested/consumer.ts"),
          }),
          /boolean/,
        );
      },
    );
  }
});
