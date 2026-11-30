import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { ESLint, type Linter } from "eslint";
import tseslint from "typescript-eslint";
import plugin from "../src/index.js";
import { compilePattern } from "../src/pattern.js";

let project: string;
const audiences = {
  routes: {
    files: [
      "routes.ts",
      "useCases/**/controller/routes.ts",
      "useCases/**/controller/routes.tsx",
    ],
  },
  serverEntry: { files: ["entry.server.tsx"] },
};

function eslint(
  options: Record<string, unknown> = {},
  overrides: Linter.Config[] = [],
): ESLint {
  return new ESLint({
    cwd: project,
    overrideConfigFile: true,
    overrideConfig: [
      {
        files: ["**/*.ts", "**/*.tsx"],
        languageOptions: {
          // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion -- compatible with the oldest supported parser declarations
          parser: tseslint.parser as never,
          parserOptions: {
            disallowAutomaticSingleRunInference: true,
            project: "./tsconfig.json",
            tsconfigRootDir: project,
          },
        },
        plugins: { "export-visibility": plugin as unknown as ESLint.Plugin },
        rules: {
          "export-visibility/enforce": ["error", { audiences, ...options }],
        },
      },
      ...overrides,
    ],
  });
}

async function messages(
  instance: ESLint,
  text: string,
  file = "src/routes.ts",
) {
  const [result] = await instance.lintText(text, {
    filePath: path.join(project, file),
  });
  return result!.messages;
}

void describe("named audiences through typed ESLint modules", () => {
  before(() => {
    project = fs.mkdtempSync(
      path.join(os.tmpdir(), "export-visibility-audiences-"),
    );
    const files: Record<string, string> = {
      "tsconfig.json": JSON.stringify({
        compilerOptions: {
          module: "ESNext",
          moduleResolution: "Bundler",
          strict: true,
          jsx: "preserve",
          noEmit: true,
        },
        include: ["**/*.ts", "**/*.tsx"],
      }),
      "src/useCases/a/controller/routes.ts":
        "/** @defaultVisibility #routes */\nexport const routes = [];\nexport default routes;\nexport type Route = string;",
      "src/useCases/b/controller/routes.ts":
        "/** @defaultVisibility #routes */\nexport { routes } from '../../a/controller/routes';",
      "src/useCases/b/nested/controller/routes.tsx":
        "import { routes } from '../../../a/controller/routes';",
      "src/useCases/controller/routes.ts":
        "import { routes } from '../a/controller/routes';",
      "src/useCases/a/controller/local.ts":
        "import { routes } from './routes';",
      "src/useCases/a/controller/plain.ts": "export const plain = 1;",
      "src/routes.ts":
        "import { routes } from './useCases/a/controller/routes';",
      "src/ui/main.ts":
        "import { routes } from '../useCases/a/controller/routes';",
      "src/context/validate.ts":
        "/** @visibility #serverEntry */ export const validate = () => true;",
      "src/entry.server.tsx": "import { validate } from './context/validate';",
      "src/other.ts": "import { validate } from './context/validate';",
      "src/mixed.ts":
        "/** @visibility * */ export const open = 1;\n/** @visibility #serverEntry */ export const secret = 2;",
      "src/facade.ts":
        "/** @visibility #routes */ export { validate } from './context/validate';",
      "src/bad.ts": "/** @visibility #missing */ export const bad = 1;",
      "other/src/value.ts":
        "/** @visibility #routes */ export const value = 1;",
      "source/value.ts": "/** @visibility #routes */ export const value = 1;",
      "source/routes.ts": "import { value } from './value';",
      "outside.ts": "export const outside = 1;",
    };
    for (const [file, text] of Object.entries(files)) {
      const absolute = path.join(project, file);
      fs.mkdirSync(path.dirname(absolute), { recursive: true });
      fs.writeFileSync(absolute, text);
    }
  });
  after(() => fs.rmSync(project, { recursive: true, force: true }));

  void it("supports route composition at zero, one and several directories, including TSX", async () => {
    const results = await eslint({
      implicitDirectoryBoundary: false,
    }).lintFiles([
      "src/routes.ts",
      "src/useCases/b/controller/routes.ts",
      "src/useCases/b/nested/controller/routes.tsx",
      "src/useCases/controller/routes.ts",
    ]);
    assert.deepStrictEqual(
      results.flatMap((result) => result.messages),
      [],
    );
    const rejected = await messages(
      eslint(),
      "import { routes } from '../useCases/a/controller/routes';",
      "src/ui/main.ts",
    );
    assert.strictEqual(rejected.length, 1);
    for (const expected of [
      "#routes",
      "useCases/**/controller/routes.ts",
      "ui/main.ts",
      "implicit directory boundary",
    ])
      assert.ok(rejected[0]!.message.includes(expected), expected);
  });
  void it("preserves both implicit settings and unannotated directory defaults", async () => {
    for (const implicitDirectoryBoundary of [true, false]) {
      const instance = eslint({ implicitDirectoryBoundary });
      const local = await messages(
        instance,
        "import { routes } from './routes';",
        "src/useCases/a/controller/local.ts",
      );
      assert.strictEqual(local.length, implicitDirectoryBoundary ? 0 : 1);
      assert.deepStrictEqual(
        await messages(
          instance,
          "import { plain } from './plain';",
          "src/useCases/a/controller/local.ts",
        ),
        [],
      );
      assert.strictEqual(
        (
          await messages(
            instance,
            "import { plain } from './useCases/a/controller/plain';",
          )
        ).length,
        1,
      );
    }
  });
  void it("grants exact server-entry access without granting other root files", async () => {
    const results = await eslint().lintFiles([
      "src/entry.server.tsx",
      "src/other.ts",
    ]);
    assert.deepStrictEqual(results[0]!.messages, []);
    assert.strictEqual(results[1]!.messages.length, 1);
  });
  const allowedForms = [
    "import { routes as renamed } from './useCases/a/controller/routes';",
    "import routes from './useCases/a/controller/routes';",
    "import type { Route } from './useCases/a/controller/routes';",
    "import * as routeModule from './useCases/a/controller/routes';",
    "import './useCases/a/controller/routes';",
    "const load = () => import('./useCases/a/controller/routes');",
    "type Route = import('./useCases/a/controller/routes').Route;",
    "type Module = typeof import('./useCases/a/controller/routes');",
    "/** @visibility #routes */ export { routes as renamed } from './useCases/a/controller/routes';",
  ];
  for (const text of allowedForms) {
    void it(`checks the audience for ${text}`, async () => {
      const instance = eslint({ implicitDirectoryBoundary: false });
      assert.deepStrictEqual(await messages(instance, text), []);
      const rejected = await messages(instance, text, "src/other.ts");
      assert.strictEqual(rejected.length, 1);
      assert.ok(rejected[0]!.message.includes("Inaccessible export"));
    });
  }
  void it("requires every direct export for whole-module imports", async () => {
    const instance = eslint({ implicitDirectoryBoundary: false });
    assert.deepStrictEqual(
      await messages(instance, "import { open } from './mixed';"),
      [],
    );
    for (const text of [
      "import * as all from './mixed';",
      "import './mixed';",
      "const load = () => import('./mixed');",
      "type All = typeof import('./mixed');",
    ]) {
      const result = await messages(instance, text);
      assert.strictEqual(result.length, 1);
      assert.ok(result[0]!.message.includes("'secret'"));
    }
  });
  void it("checks excluded exporter visibility without recursively checking facade dependencies", async () => {
    const instance = eslint({ implicitDirectoryBoundary: false });
    assert.deepStrictEqual(
      await messages(instance, "import { validate } from './facade';"),
      [],
    );
    const [facade] = await instance.lintFiles(["src/facade.ts"]);
    assert.strictEqual(facade!.messages.length, 1);
    assert.ok(facade!.messages[0]!.message.includes("'validate'"));
    const excluded = eslint({ implicitDirectoryBoundary: false }, [
      { ignores: ["src/facade.ts", "src/bad.ts"] },
    ]);
    assert.deepStrictEqual(
      await messages(excluded, "import { validate } from './facade';"),
      [],
    );
    const invalid = await messages(excluded, "import { bad } from './bad';");
    assert.strictEqual(invalid.length, 1);
    assert.ok(
      invalid[0]!.message.includes("Unknown visibility reference '#missing'"),
    );
  });
  void it("uses importer overrides for definitions and strictness", async () => {
    const instance = eslint({}, [
      {
        files: ["src/useCases/a/controller/routes.ts"],
        rules: {
          "export-visibility/enforce": [
            "error",
            { audiences, implicitDirectoryBoundary: false },
          ],
        },
      },
      {
        files: ["src/ui/main.ts"],
        rules: {
          "export-visibility/enforce": [
            "error",
            {
              audiences: { routes: { files: ["ui/main.ts"] } },
              implicitDirectoryBoundary: false,
            },
          ],
        },
      },
    ]);
    assert.deepStrictEqual(
      await messages(
        instance,
        "import { routes } from '../useCases/a/controller/routes';",
        "src/ui/main.ts",
      ),
      [],
    );
    assert.deepStrictEqual(
      await messages(
        instance,
        "import { routes } from './routes';",
        "src/useCases/a/controller/local.ts",
      ),
      [],
    );
    const unknown = eslint({}, [
      {
        files: ["src/ui/main.ts"],
        rules: { "export-visibility/enforce": ["error", { audiences: {} }] },
      },
    ]);
    const result = await messages(
      unknown,
      "import { routes } from '../useCases/a/controller/routes';",
      "src/ui/main.ts",
    );
    assert.ok(
      result[0]!.message.includes("Unknown visibility reference '#routes'"),
    );
  });
  void it("accepts prototype names through option validation and own-file checking", async () => {
    for (const name of ["constructor", "toString"]) {
      const result = await messages(
        eslint({ audiences: { [name]: { files: ["routes.ts"] } } }),
        `/** @visibility #${name} */ export const value=1;`,
      );
      assert.deepStrictEqual(result, []);
      const inferred = await messages(
        eslint({
          audiences: {},
          inferredBoundaries: { [name]: { directoryPattern: "useCases" } },
        }),
        `/** @visibility #${name} */ export const value=1;`,
        "src/useCases/a/controller/local.ts",
      );
      assert.deepStrictEqual(inferred, []);
    }
  });
  void it("retains separate roots, custom roots, and outside-root skipping", async () => {
    assert.deepStrictEqual(
      await messages(
        eslint(),
        "import { value } from '../other/src/value';",
        "src/other.ts",
      ),
      [],
    );
    assert.deepStrictEqual(
      await messages(
        eslint({
          sourceRootDirectory: "source",
          implicitDirectoryBoundary: false,
        }),
        "import { value } from './value';",
        "source/routes.ts",
      ),
      [],
    );
    assert.deepStrictEqual(
      await messages(
        eslint(),
        "/** @visibility #missing */ export const x=1;",
        "outside.ts",
      ),
      [],
    );
  });
  void it("compiles once per create invocation across own exports and repeated imports", async () => {
    const expectedExpression = compilePattern(
      "routes.ts",
      "relative-path",
    ).source;
    const original = globalThis.RegExp;
    let compilations = 0;
    globalThis.RegExp = new Proxy(original, {
      construct(target, args) {
        if (args[0] === expectedExpression) compilations++;
        return Reflect.construct(target, args) as RegExp;
      },
    });
    try {
      const instance = eslint({
        audiences: { routes: { files: ["routes.ts"] } },
        implicitDirectoryBoundary: false,
      });
      const text = `/** @defaultVisibility #routes */
        import { routes } from './useCases/a/controller/routes';
        export const a=1, b=2;
        export const load=()=>import('./useCases/a/controller/routes');`;
      assert.deepStrictEqual(await messages(instance, text), []);
      assert.strictEqual(compilations, 1);
      assert.deepStrictEqual(await messages(instance, text), []);
      assert.strictEqual(compilations, 2);
    } finally {
      globalThis.RegExp = original;
    }
  });
  const invalidOptions: readonly [Record<string, unknown>, RegExp][] = [
    [{ audiences: [] }, /should be object/],
    [{ audiences: { routes: {} } }, /required property 'files'/],
    [{ audiences: { routes: { files: [] } } }, /fewer than 1/],
    [{ audiences: { routes: { files: "routes.ts" } } }, /should be array/],
    [{ audiences: { routes: { files: [1] } } }, /should be string/],
    [{ audiences: { routes: { files: [""] } } }, /shorter than 1/],
    [
      { audiences: { routes: { files: ["routes.ts"], extra: true } } },
      /additional properties/,
    ],
    [
      { audiences: { "1bad": { files: ["routes.ts"] } } },
      /Invalid audience name/,
    ],
    [{ audiences: { routes: { files: [" "] } } }, /Invalid file pattern/],
    [
      { audiences: { routes: { files: ["../routes.ts"] } } },
      /Invalid file pattern/,
    ],
    [
      { inferredBoundaries: { routes: { directoryPattern: "feature" } } },
      /both audiences and inferredBoundaries/,
    ],
  ];
  for (const [index, [options, expected]] of invalidOptions.entries()) {
    void it(`rejects unused invalid audience configuration outside a source root ${index}`, async () => {
      await assert.rejects(
        () => messages(eslint(options), "export const x=1;", "outside.ts"),
        expected,
      );
    });
  }
});
