import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { ESLint } from "eslint";
import tseslint from "typescript-eslint";
import plugin from "../src/index.js";
import {
  getResolutionStats,
  resetResolutionStats,
} from "../src/moduleResolver.js";

let project: string;

async function lint(file: string, options: Record<string, unknown> = {}) {
  const eslint = new ESLint({
    cwd: project,
    overrideConfigFile: true,
    overrideConfig: [
      {
        files: ["**/*.ts"],
        languageOptions: {
          // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion -- compatible with the oldest supported parser declarations
          parser: tseslint.parser as never,
          parserOptions: {
            // Repeated lint calls must use the full project, including in CI.
            disallowAutomaticSingleRunInference: true,
            project: "./tsconfig.json",
            tsconfigRootDir: project,
          },
        },
        plugins: { "export-visibility": plugin as unknown as ESLint.Plugin },
        rules: { "export-visibility/enforce": ["error", options] },
      },
    ],
  });
  const [result] = await eslint.lintFiles([file]);
  return result!.messages;
}

void describe("checkVisibilityScope", () => {
  before(() => {
    project = fs.mkdtempSync(
      path.join(os.tmpdir(), "export-visibility-scope-"),
    );
    const files: Record<string, string> = {
      "tsconfig.json": JSON.stringify({
        compilerOptions: {
          module: "ESNext",
          moduleResolution: "Bundler",
          noEmit: true,
        },
        include: ["**/*.ts"],
        exclude: ["excluded"],
      }),
      "src/shared/model.ts": [
        "/** @defaultVisibility app */",
        "export const fallback = 0;",
        "/** @visibility * */ export const publicValue = 0;",
        "/** @visibility app */ export const value = 0;",
        "/** @visibility app */ export type Model = string;",
        "/** @visibility app */ export default 0;",
        "/** @visibility app */ export const unused = 0;",
        "/** @visibility app */ export const rootUse = 0;",
        "/** @visibility app */ export const one = 0, two = 0;",
        "/** @visibility app */ const local = 0;",
        "export { local as renamed };",
        "/** @visibility app */ const overridden = 0;",
        "/** @visibility * */ export { overridden };",
        "/** @visibility nope */ export const invalid = 0;",
      ].join("\n"),
      "src/app/foo/bar/use.ts": [
        "import valueDefault, { value as alias, one, renamed } from '../../../shared/model';",
        "import type { Model } from '../../../shared/model';",
        "type Inline = import('../../../shared/model').Model;",
      ].join("\n"),
      "src/app/other/use.ts": "import { two } from '../../shared/model';",
      "src/app/use.ts":
        "import { rootUse } from '../shared/model'; import { mixed } from '../shared/mixed';",
      // Other source roots and files outside the TS program cannot affect reach.
      "src/other/src/use.ts": "import { value } from '../../shared/model';",
      "excluded/src/use.ts": "import { unused } from '../../src/shared/model';",
      "src/shared/whole.ts":
        "/** @visibility app */ export const a = 0, b = 0;",
      "src/app/whole.ts": "const load = () => import('../shared/whole');",
      "src/shared/original.ts":
        "/** @visibility app */ export const original = 0;",
      "src/app/facade.ts":
        "/** @visibility app */ export { original as renamed } from '../shared/original';",
      "src/app/foo/bar/facadeUse.ts": "import { renamed } from '../../facade';",
      "src/app/audited.ts": [
        "/** @visibility app */ export const implicit = 0;",
        "/**",
        " * @visibility app",
        " * @visibility #views",
        " */ export const overlap = 0;",
        "/** @visibility #views */ export const usedAudience = 0;",
        "/** @visibility #views */ export const unusedAudience = 0;",
        "/** @visibility #application */ export const inferred = 0;",
      ].join("\n"),
      "src/app/foo/bar/audienceUse.ts":
        "import { implicit, overlap, usedAudience, inferred } from '../../audited';",
      "src/app/inferredUnused.ts":
        "/** @visibility #application */ export const unusedInferred = 0;",
      "src/app/foo/bar/other.ts": "export {};",
      "src/shared/mixed.ts":
        "/**\n * @visibility *\n * @visibility app\n */ export const mixed = 0;",
    };
    for (const [file, contents] of Object.entries(files)) {
      const target = path.join(project, file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, contents);
    }
  });
  after(() => fs.rmSync(project, { recursive: true, force: true }));

  void it("is opt-in and audits the exact tag using all same-root program consumers", async () => {
    const file = "src/shared/model.ts";
    const baseline = await lint(file);
    assert.deepStrictEqual(
      baseline.map(({ message }) => message),
      [
        "Visibility 'nope' does not name an existing directory with matching case. Correct the annotation without widening visibility unnecessarily.",
      ],
    );
    assert.deepStrictEqual(
      await lint(file, { checkVisibilityScope: false }),
      baseline,
    );
    const messages = await lint(file, { checkVisibilityScope: true });
    const scope = messages.filter(
      (message) => message.messageId === "visibilityScope",
    );
    assert.deepStrictEqual(
      scope.map(({ line, column }) => [line, column]),
      [
        [4, 5],
        [5, 5],
        [6, 5],
        [7, 5],
        [10, 5],
      ],
    );
    assert.deepStrictEqual(
      scope.map(({ message }) => message),
      ["value", "Model", "default", "unused", "renamed"].map((name) =>
        name === "unused"
          ? "@visibility app on 'unused' is unused or redundant; no observed consumer needs this grant."
          : `@visibility app on '${name}' is broader than observed usage; 'app/foo/bar' covers the consumers that need this grant.`,
      ),
    );
    assert.deepStrictEqual(
      messages.filter(({ messageId }) => messageId !== "visibilityScope"),
      baseline,
    );
  });

  void it("retains whole-module access and audits named re-export surfaces separately", async () => {
    const options = { checkVisibilityScope: true };
    assert.deepStrictEqual(await lint("src/shared/whole.ts", options), []);
    assert.deepStrictEqual(await lint("src/shared/original.ts", options), []);
    const [facade] = await lint("src/app/facade.ts", {
      ...options,
      implicitDirectoryBoundary: false,
    });
    assert.match(facade!.message, /'renamed'.*broader.*'app\/foo\/bar'/);
  });

  void it("accounts for overlapping grants, implicit access, and partial named audiences", async () => {
    const options = {
      checkVisibilityScope: true,
      audiences: { views: { files: ["app/foo/bar/*.ts"] } },
      inferredBoundaries: { application: { directoryPattern: "app" } },
    };
    const file = "src/app/audited.ts";
    const strict = await lint(file, {
      ...options,
      implicitDirectoryBoundary: false,
    });
    const expected = [
      /@visibility app on 'implicit'.*broader.*'app\/foo\/bar'/,
      /@visibility app on 'overlap'.*redundant/,
      /@visibility #views on 'overlap'.*redundant/,
      /@visibility #views on 'unusedAudience'.*redundant/,
      /@visibility #application on 'inferred'.*broader.*'app\/foo\/bar'/,
    ];
    assert.equal(strict.length, expected.length);
    for (const [index, pattern] of expected.entries()) {
      assert.match(strict[index]!.message, pattern);
    }
    const implicit = await lint(file, options);
    assert.equal(implicit.length, 6);
    assert.ok(
      implicit.every(({ message }) => message.includes("unused or redundant")),
    );
    const mixed = await lint("src/shared/mixed.ts", options);
    assert.equal(mixed.length, 1);
    assert.match(mixed[0]!.message, /@visibility app on 'mixed'.*redundant/);
  });

  void it("reports only unused inferred grants without suggesting narrower paths", async () => {
    const options = {
      implicitDirectoryBoundary: false,
      inferredBoundaries: { application: { directoryPattern: "app" } },
      audiences: { views: { files: ["app/foo/bar/*.ts"] } },
    };
    const file = "src/app/audited.ts";
    assert.deepStrictEqual(
      await lint(file, { ...options, checkVisibilityScope: {} }),
      await lint(file, { ...options, checkVisibilityScope: true }),
    );
    const checkVisibilityScope = {
      inferredBoundaries: "unused",
      paths: false,
      audiences: false,
    };
    assert.deepStrictEqual(
      await lint(file, { ...options, checkVisibilityScope }),
      [],
    );
    const messages = await lint("src/app/inferredUnused.ts", {
      ...options,
      checkVisibilityScope,
    });
    assert.equal(messages.length, 1);
    assert.match(
      messages[0]!.message,
      /#application on 'unusedInferred'.*redundant/,
    );
  });

  void it("still counts exempt grants for redundancy and import enforcement", async () => {
    const options = {
      implicitDirectoryBoundary: false,
      inferredBoundaries: { application: { directoryPattern: "app" } },
      audiences: { views: { files: ["app/foo/bar/*.ts"] } },
      checkVisibilityScope: {
        paths: "unused",
        inferredBoundaries: false,
        audiences: false,
      },
    };
    const messages = await lint("src/app/audited.ts", options);
    assert.equal(messages.length, 1);
    assert.match(messages[0]!.message, /app on 'overlap'.*redundant/);
    assert.deepStrictEqual(
      await lint("src/app/foo/bar/audienceUse.ts", options),
      [],
    );
  });

  void it("does not index imports when all grants in the exporter are exempt", async () => {
    resetResolutionStats();
    assert.deepStrictEqual(
      await lint("src/app/inferredUnused.ts", {
        inferredBoundaries: { application: { directoryPattern: "app" } },
        checkVisibilityScope: { inferredBoundaries: false },
      }),
      [],
    );
    assert.equal(getResolutionStats().requests, 0);
  });

  void it("rejects unsupported scope modes and unknown scope options", async () => {
    for (const checkVisibilityScope of [
      { audiences: "unused" },
      { paths: "all" },
      { inferredBoundaries: null },
      { unknown: true },
    ]) {
      await assert.rejects(
        lint("src/app/audited.ts", { checkVisibilityScope }),
        /export-visibility\/enforce/,
      );
    }
  });
});
