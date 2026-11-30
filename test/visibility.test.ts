import path from "node:path";
import ts from "typescript";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { format } from "node:util";
import { enumerateExportSurfaces } from "../src/exportSurface.js";
import { compileAudiences } from "../src/audience.js";
import {
  effectiveVisibility,
  isVisibleTo,
  describeVisibility,
} from "../src/visibility.js";

const root = path.resolve("test/fixtures/project/src");
const source = (fileName: string, text: string) =>
  ts.createSourceFile(
    fileName,
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );

void describe("named file audience visibility", () => {
  const audiences = compileAudiences({
    routes: { files: ["routes.ts", "useCases/**/controller/routes.ts"] },
    serverEntry: { files: ["entry.server.tsx"] },
  });
  function visibility(text: string, implicit: boolean) {
    const file = source(path.join(root, "feature/example.ts"), text);
    return effectiveVisibility(
      enumerateExportSurfaces(file)[0]!,
      file,
      root,
      undefined,
      {},
      implicit,
      audiences,
    );
  }
  for (const implicit of [true, false]) {
    void it(`unions file audiences with the directory when implicit=${implicit}`, () => {
      const result = visibility(
        "/** @visibility #routes */ export const routes = [];",
        implicit,
      );
      assert.deepStrictEqual(result.errors, []);
      for (const importer of [
        "routes.ts",
        "useCases/claims/controller/routes.ts",
        "useCases/a/b/controller/routes.ts",
      ]) {
        assert.ok(isVisibleTo(result, path.join(root, importer)), importer);
      }
      assert.strictEqual(
        isVisibleTo(result, path.join(root, "feature/ordinary.ts")),
        implicit,
      );
      assert.strictEqual(
        isVisibleTo(result, path.join(root, "feature/nested/ordinary.ts")),
        implicit,
      );
      assert.ok(!isVisibleTo(result, path.join(root, "outside/ordinary.ts")));
      const unannotated = visibility("export const routes = [];", implicit);
      assert.ok(
        isVisibleTo(unannotated, path.join(root, "feature/ordinary.ts")),
      );
      assert.ok(!isVisibleTo(unannotated, path.join(root, "routes.ts")));
      const description = describeVisibility(result, root);
      assert.ok(
        description.includes(
          "#routes [routes.ts, useCases/**/controller/routes.ts]",
        ),
      );
      assert.strictEqual(
        description.includes("implicit directory boundary"),
        implicit,
      );
    });
  }
  void it("keeps precedence, deduplicates file grants, and unions literal and inferred grants", () => {
    const file = source(
      path.join(root, "feature/example.ts"),
      `/** @defaultVisibility #routes */
      /** @visibility #serverEntry
       * @visibility #serverEntry
       * @visibility #feature
       * @visibility application */
      export const value = 1;`,
    );
    const result = effectiveVisibility(
      enumerateExportSurfaces(file)[0]!,
      file,
      root,
      undefined,
      { feature: { directoryPattern: "feature" } },
      false,
      audiences,
    );
    assert.deepStrictEqual(result.errors, []);
    assert.strictEqual(result.fileGrants.length, 1);
    for (const file of [
      "entry.server.tsx",
      "feature/local.ts",
      "application/x.ts",
    ])
      assert.ok(isVisibleTo(result, path.join(root, file)));
    assert.ok(!isVisibleTo(result, path.join(root, "routes.ts")));
    assert.ok(!isVisibleTo(result, path.join(root, "entry.server.tsx.child")));
    const defaults = visibility(
      "/** @defaultVisibility #routes */ export const value = 1;",
      false,
    );
    assert.ok(isVisibleTo(defaults, path.join(root, "routes.ts")));
  });
  void it("does not hide errors behind matching grants", () => {
    for (const value of [
      "#missing",
      "#constructor",
      "#toString",
      "../invalid",
    ]) {
      const result = visibility(
        `/** @visibility #routes\n * @visibility ${value} */ export const value = 1;`,
        true,
      );
      assert.strictEqual(result.errors.length, 1);
      assert.ok(!isVisibleTo(result, path.join(root, "routes.ts")));
      assert.ok(!isVisibleTo(result, path.join(root, "feature/local.ts")));
    }
  });
  void it("resolves configured prototype names in both namespaces", () => {
    for (const name of ["constructor", "toString"]) {
      const file = source(
        path.join(root, "feature/example.ts"),
        `/** @visibility #${name} */ export const value = 1;`,
      );
      const surface = enumerateExportSurfaces(file)[0]!;
      const named = effectiveVisibility(
        surface,
        file,
        root,
        undefined,
        {},
        false,
        compileAudiences({ [name]: { files: ["routes.ts"] } }),
      );
      assert.deepStrictEqual(named.errors, []);
      assert.ok(isVisibleTo(named, path.join(root, "routes.ts")));
      const inferred = effectiveVisibility(
        surface,
        file,
        root,
        undefined,
        { [name]: { directoryPattern: "feature" } },
        false,
      );
      assert.deepStrictEqual(inferred.errors, []);
      assert.ok(isVisibleTo(inferred, path.join(root, "feature/local.ts")));
    }
  });
  void it("reuses the compiled matchers across repeated imports and many export surfaces", () => {
    const file = source(
      path.join(root, "feature/example.ts"),
      "/** @defaultVisibility #routes */\nexport const a=1, b=2; export const c=3;",
    );
    const compiled = audiences.get("routes")!;
    for (let request = 0; request < 20; request++) {
      for (const surface of enumerateExportSurfaces(file)) {
        const result = effectiveVisibility(
          surface,
          file,
          root,
          undefined,
          {},
          false,
          audiences,
        );
        assert.strictEqual(result.fileGrants[0]!.audience, compiled);
        assert.strictEqual(
          result.fileGrants[0]!.audience.patterns,
          compiled.patterns,
        );
        assert.ok(isVisibleTo(result, path.join(root, "routes.ts")));
      }
    }
  });
});

void describe("effective visibility", () => {
  void it("limits a literal useCases audience to that directory and descendants", () => {
    const file = source(
      path.join(root, "feature/example.ts"),
      "/** @visibility useCases */ export const value = 1;",
    );
    const visibility = effectiveVisibility(
      enumerateExportSurfaces(file)[0]!,
      file,
      root,
    );
    assert.deepStrictEqual(visibility.errors, []);
    assert.strictEqual(
      isVisibleTo(visibility, path.join(root, "useCases/claims/ui/x.ts")),
      true,
    );
    assert.strictEqual(
      isVisibleTo(visibility, path.join(root, "application/x.ts")),
      false,
    );
  });
  void it("retains the file default when the first export has separate visibility JSDoc", () => {
    const file = source(
      path.join(root, "common/example.ts"),
      "/** @defaultVisibility application */\n/** @visibility * */\nexport function first() {}\nexport function second() {}",
    );
    const surfaces = enumerateExportSurfaces(file);
    assert.deepStrictEqual(
      effectiveVisibility(surfaces[0]!, file, root).values,
      ["*"],
    );
    const second = effectiveVisibility(surfaces[1]!, file, root);
    assert.strictEqual(second.origin, "@defaultVisibility");
    assert.strictEqual(
      isVisibleTo(second, path.join(root, "application/consumer.ts")),
      true,
    );
    assert.strictEqual(
      isVisibleTo(second, path.join(root, "common/consumer.ts")),
      true,
    );
  });
  void it("uses the exporting directory implicitly", () => {
    const file = source(
      path.join(root, "feature/example.ts"),
      "export const value = 1;",
    );
    const visibility = effectiveVisibility(
      enumerateExportSurfaces(file)[0]!,
      file,
      root,
    );
    assert.strictEqual(visibility.origin, "implicit directory default");
    assert.strictEqual(
      isVisibleTo(visibility, path.join(root, "feature/child.ts")),
      true,
    );
    assert.strictEqual(
      isVisibleTo(visibility, path.join(root, "outside/child.ts")),
      false,
    );
  });
  void it("treats an export directly under src as source-root visible", () => {
    const file = source(path.join(root, "root.ts"), "export const value = 1;");
    const visibility = effectiveVisibility(
      enumerateExportSurfaces(file)[0]!,
      file,
      root,
    );
    assert.deepStrictEqual(visibility.errors, []);
    assert.strictEqual(
      isVisibleTo(visibility, path.join(root, "outside/child.ts")),
      true,
    );
  });
  void it("lets an export override a file default and unions repeated tags", () => {
    const file = source(
      path.join(root, "feature/example.ts"),
      `/** @defaultVisibility application */
      /** @visibility common
       * @visibility application */
      export const value = 1;`,
    );
    const visibility = effectiveVisibility(
      enumerateExportSurfaces(file)[0]!,
      file,
      root,
    );
    assert.deepStrictEqual(
      {
        values: visibility.values,
        origin: visibility.origin,
        errors: visibility.errors,
      },
      {
        values: ["common", "application"],
        origin: "@visibility",
        errors: [],
      },
    );
    assert.strictEqual(
      isVisibleTo(visibility, path.join(root, "common/x.ts")),
      true,
    );
    assert.strictEqual(
      isVisibleTo(visibility, path.join(root, "application/x.ts")),
      true,
    );
  });
  void it("supports source-wide visibility and configured inferred boundaries", () => {
    const globalFile = source(
      path.join(root, "feature/example.ts"),
      "/** @visibility * */ export const value = 1;",
    );
    assert.strictEqual(
      isVisibleTo(
        effectiveVisibility(
          enumerateExportSurfaces(globalFile)[0]!,
          globalFile,
          root,
        ),
        path.join(root, "outside/x.ts"),
      ),
      true,
    );
    const useCaseFile = source(
      path.join(root, "useCases/claims/controller/example.ts"),
      "/** @visibility #useCase */ export const value = 1;",
    );
    const useCaseVisibility = effectiveVisibility(
      enumerateExportSurfaces(useCaseFile)[0]!,
      useCaseFile,
      root,
      undefined,
      { useCase: { markerFiles: ["*UseCase.ts"] } },
    );
    assert.strictEqual(
      isVisibleTo(
        useCaseVisibility,
        path.join(root, "useCases/claims/ui/x.ts"),
      ),
      true,
    );
    assert.strictEqual(
      isVisibleTo(useCaseVisibility, path.join(root, "outside/x.ts")),
      false,
    );
  });
  void it("resolves configured inferred boundary references prefixed with #", () => {
    const file = source(
      path.join(root, "useCases/claims/controller/example.ts"),
      "/** @visibility #feature */ export const value = 1;",
    );
    const visibility = effectiveVisibility(
      enumerateExportSurfaces(file)[0]!,
      file,
      root,
      undefined,
      {
        feature: {
          ancestorDirectory: "useCases",
          markerFiles: ["*UseCase.ts"],
        },
      },
    );
    assert.deepStrictEqual(visibility.errors, []);
    assert.strictEqual(
      isVisibleTo(visibility, path.join(root, "useCases/claims/ui/x.ts")),
      true,
    );
    assert.strictEqual(
      isVisibleTo(visibility, path.join(root, "useCases/billing/ui/x.ts")),
      false,
    );
  });
  void it("reports unknown configured boundary references", () => {
    const file = source(
      path.join(root, "feature/example.ts"),
      "/** @visibility #missing */ export const value = 1;",
    );
    assert.ok(
      effectiveVisibility(
        enumerateExportSurfaces(file)[0]!,
        file,
        root,
      ).errors[0]?.includes("Unknown visibility reference '#missing'"),
    );
  });
  void it("treats useCase as an ordinary directory independently of #useCase", () => {
    const file = source(
      path.join(root, "feature/example.ts"),
      "/** @visibility useCase */ export const value = 1;",
    );
    const visibility = effectiveVisibility(
      enumerateExportSurfaces(file)[0]!,
      file,
      root,
      undefined,
      { useCase: { directoryPattern: "feature" } },
    );
    assert.deepStrictEqual(visibility.errors, []);
    assert.strictEqual(
      isVisibleTo(visibility, path.join(root, "useCase/model.ts")),
      true,
    );
    assert.strictEqual(
      isVisibleTo(visibility, path.join(root, "feature/consumer.ts")),
      true,
    );
  });
  void it("requires explicit configuration for #useCase", () => {
    const file = source(
      path.join(root, "feature/example.ts"),
      "/** @visibility #useCase */ export const value = 1;",
    );
    assert.ok(
      effectiveVisibility(
        enumerateExportSurfaces(file)[0]!,
        file,
        root,
      ).errors[0]?.includes("Unknown visibility reference '#useCase'"),
    );
  });

  for (const [caseIndex, enabled] of [undefined, true, false].entries()) {
    void it(
      format("applies directory boundaries with option %s", enabled) +
        " [" +
        (caseIndex + 1) +
        "]",
      () => {
        const file = source(
          path.join(root, "feature/nested/model.ts"),
          "/** @visibility application */ export const value = 1;",
        );
        const visibility = effectiveVisibility(
          enumerateExportSurfaces(file)[0]!,
          file,
          root,
          undefined,
          {},
          enabled,
        );
        for (const importer of [
          "feature/nested/consumer.ts",
          "feature/nested/deeper/consumer.ts",
        ]) {
          assert.strictEqual(
            isVisibleTo(visibility, path.join(root, importer)),
            enabled !== false,
          );
        }
        for (const importer of [
          "feature/consumer.ts",
          "feature/sibling/consumer.ts",
          "feature/nested-other/consumer.ts",
          "consumer.ts",
        ]) {
          assert.strictEqual(
            isVisibleTo(visibility, path.join(root, importer)),
            false,
          );
        }
        assert.strictEqual(
          isVisibleTo(visibility, path.join(root, "application/consumer.ts")),
          true,
        );
        if (enabled !== false)
          assert.ok(
            describeVisibility(visibility, root).includes(
              "implicit directory boundary: feature/nested",
            ),
          );
      },
    );
  }
  for (const [caseIndex, enabled] of [undefined, true, false].entries()) {
    void it(
      format(
        "keeps unannotated exports directory-private with option %s",
        enabled,
      ) +
        " [" +
        (caseIndex + 1) +
        "]",
      () => {
        const file = source(
          path.join(root, "feature/model.ts"),
          "export const value = 1;",
        );
        const visibility = effectiveVisibility(
          enumerateExportSurfaces(file)[0]!,
          file,
          root,
          undefined,
          {},
          enabled,
        );
        assert.strictEqual(
          isVisibleTo(visibility, path.join(root, "feature/deep/consumer.ts")),
          true,
        );
        assert.strictEqual(
          isVisibleTo(visibility, path.join(root, "outside/consumer.ts")),
          false,
        );
      },
    );
  }
  void it("preserves annotation precedence while adding the directory boundary", () => {
    const file = source(
      path.join(root, "feature/model.ts"),
      "/** @defaultVisibility common */\n/** @visibility application */ export const value = 1;",
    );
    const surface = enumerateExportSurfaces(file)[0]!;
    for (const enabled of [true, false]) {
      const visibility = effectiveVisibility(
        surface,
        file,
        root,
        undefined,
        {},
        enabled,
      );
      assert.strictEqual(
        isVisibleTo(visibility, path.join(root, "common/consumer.ts")),
        false,
      );
      assert.strictEqual(
        isVisibleTo(visibility, path.join(root, "application/consumer.ts")),
        true,
      );
      assert.strictEqual(
        isVisibleTo(visibility, path.join(root, "feature/consumer.ts")),
        enabled,
      );
    }
  });
  void it("can disable the additional boundary for file defaults", () => {
    const file = source(
      path.join(root, "feature/model.ts"),
      "/** @defaultVisibility application */ export const value = 1;",
    );
    const visibility = effectiveVisibility(
      enumerateExportSurfaces(file)[0]!,
      file,
      root,
      undefined,
      {},
      false,
    );
    assert.strictEqual(
      isVisibleTo(visibility, path.join(root, "feature/consumer.ts")),
      false,
    );
    assert.strictEqual(
      isVisibleTo(visibility, path.join(root, "application/consumer.ts")),
      true,
    );
  });
  void it("deduplicates an inferred boundary matching the exporting directory", () => {
    const file = source(
      path.join(root, "feature/model.ts"),
      "/** @visibility #audience */ export const value = 1;",
    );
    const visibility = effectiveVisibility(
      enumerateExportSurfaces(file)[0]!,
      file,
      root,
      undefined,
      { audience: { directoryPattern: "feature" } },
    );
    assert.deepStrictEqual(visibility.errors, []);
    assert.strictEqual(
      isVisibleTo(visibility, path.join(root, "feature/deep/consumer.ts")),
      true,
    );
    assert.deepStrictEqual(visibility.boundaries, [path.join(root, "feature")]);
  });
  void it("deduplicates repeated directory boundaries", () => {
    const file = source(
      path.join(root, "feature/model.ts"),
      "/** @visibility feature\n * @visibility feature */ export const value = 1;",
    );
    assert.deepStrictEqual(
      effectiveVisibility(enumerateExportSurfaces(file)[0]!, file, root)
        .boundaries,
      [path.join(root, "feature")],
    );
  });
  for (const [caseIndex, enabled] of [true, false].entries()) {
    void it(
      format(
        "handles annotated exports directly under the source root with option %s",
        enabled,
      ) +
        " [" +
        (caseIndex + 1) +
        "]",
      () => {
        const file = source(
          path.join(root, "model.ts"),
          "/** @visibility application */ export const value = 1;",
        );
        const visibility = effectiveVisibility(
          enumerateExportSurfaces(file)[0]!,
          file,
          root,
          undefined,
          {},
          enabled,
        );
        assert.strictEqual(
          isVisibleTo(visibility, path.join(root, "outside/consumer.ts")),
          enabled,
        );
      },
    );
  }
  for (const [caseIndex, value] of [
    "#missing",
    "missing-directory",
    "../escape",
  ].entries()) {
    void it(
      format("does not grant local access for invalid annotation %s", value) +
        " [" +
        (caseIndex + 1) +
        "]",
      () => {
        const file = source(
          path.join(root, "feature/model.ts"),
          "/** @visibility " + value + " */ export const value = 1;",
        );
        const visibility = effectiveVisibility(
          enumerateExportSurfaces(file)[0]!,
          file,
          root,
        );
        assert.notDeepStrictEqual(visibility.errors, []);
        assert.strictEqual(
          isVisibleTo(visibility, path.join(root, "feature/consumer.ts")),
          false,
        );
      },
    );
  }
});
