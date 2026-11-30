import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { format } from "node:util";
import { inferBoundaryRoot } from "../src/inferredBoundary.js";

const root = path.resolve("test/fixtures/project/src");

void describe("configured boundary inference", () => {
  // Use-case names are fixture configuration, not built-in library conventions.
  const config = {
    ancestorDirectory: "useCases",
    excludedDirectories: [
      "controller",
      "infrastructure",
      "ui",
      "locales",
      "test",
    ],
    markerFiles: ["*UseCase.ts", "*UseCase.tsx", "*kontext.ts", "*kontext.tsx"],
    markerChildDirectories: ["controller", "infrastructure", "ui"],
  };
  void it("finds the nearest qualifying boundary while excluding configured directories", () => {
    const file = path.join(root, "useCases/claims/controller/model.ts");
    assert.strictEqual(
      inferBoundaryRoot(file, root, "useCase", config),
      path.join(root, "useCases/claims"),
    );
  });
  void it("selects a nested marked boundary", () => {
    const file = path.join(root, "useCases/claims/nested/controller/file.ts");
    assert.strictEqual(
      inferBoundaryRoot(file, root, "useCase", config),
      path.join(root, "useCases/claims/nested"),
    );
  });
  void it("returns undefined outside the configured ancestor directory", () =>
    assert.strictEqual(
      inferBoundaryRoot(
        path.join(root, "feature/x.ts"),
        root,
        "useCase",
        config,
      ),
      undefined,
    ));
});

void describe("configurable inferred boundaries", () => {
  void it("preserves literal punctuation and repeated stars in marker basenames", () => {
    const temporary = fs.mkdtempSync(
      path.join(os.tmpdir(), "inferred-pattern-"),
    );
    try {
      const directory = path.join(temporary, "feature");
      fs.mkdirSync(directory);
      fs.writeFileSync(path.join(directory, "Claim+(UseCase)[1].ts"), "");
      for (const marker of ["Claim+(UseCase)[1].ts", "C**+(UseCase)[1].ts"]) {
        assert.strictEqual(
          inferBoundaryRoot(
            path.join(directory, "file.ts"),
            temporary,
            "feature",
            { markerFiles: [marker] },
          ),
          directory,
        );
      }
      assert.strictEqual(
        inferBoundaryRoot(
          path.join(directory, "file.ts"),
          temporary,
          "feature",
          { markerFiles: ["Claim?(UseCase)[1].ts"] },
        ),
        undefined,
      );
    } finally {
      fs.rmSync(temporary, { recursive: true, force: true });
    }
  });
  for (const [caseIndex, [config, matches]] of (
    [
      [{ markerChildDirectories: ["ui"] }, true],
      [{ markerChildDirectories: ["UI"] }, false],
      [{ markerFiles: ["ClaimsUseCase.ts"] }, true],
      [{ markerFiles: ["claimsUseCase.ts"] }, false],
      [{ markerFiles: ["*UseCase.ts"] }, true],
      [{ markerFiles: ["*usecase.ts"] }, false],
    ] as const
  ).entries()) {
    void it(
      format("matches marker basenames case-sensitively: %j", config, matches) +
        " [" +
        (caseIndex + 1) +
        "]",
      () => {
        const result = inferBoundaryRoot(
          path.join(root, "useCases/claims/controller/model.ts"),
          root,
          "claim",
          config,
        );
        assert.strictEqual(
          result,
          matches ? path.join(root, "useCases/claims") : undefined,
        );
      },
    );
  }
  void it("supports basename patterns, grouped AND/OR markers, scope, and exclusions", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "inferred-boundary-"));
    try {
      const scoped = path.join(root, "features");
      const candidate = path.join(scoped, "ordersFeature");
      const child = path.join(candidate, "controller");
      const excluded = path.join(scoped, "excludedFeature");
      const markerOnly = path.join(scoped, "markerOnly");
      const groupedChildren = path.join(scoped, "groupedChildren");
      const alternativeChild = path.join(scoped, "alternativeChild");
      const partialChildren = path.join(scoped, "partialChildren");
      fs.mkdirSync(child, { recursive: true });
      fs.mkdirSync(path.join(candidate, "ui"));
      fs.mkdirSync(path.join(candidate, "infrastructure"));
      fs.mkdirSync(path.join(excluded, "controller"), { recursive: true });
      fs.mkdirSync(markerOnly, { recursive: true });
      fs.mkdirSync(path.join(groupedChildren, "controller"), {
        recursive: true,
      });
      fs.mkdirSync(path.join(groupedChildren, "ui"), { recursive: true });
      fs.mkdirSync(path.join(alternativeChild, "infrastructure"), {
        recursive: true,
      });
      fs.mkdirSync(path.join(partialChildren, "controller"), {
        recursive: true,
      });
      fs.writeFileSync(path.join(candidate, "one.marker"), "");
      fs.writeFileSync(path.join(candidate, "two.marker"), "");
      fs.writeFileSync(path.join(excluded, "one.marker"), "");
      fs.writeFileSync(path.join(excluded, "two.marker"), "");
      fs.writeFileSync(path.join(markerOnly, "one.marker"), "");
      fs.writeFileSync(path.join(markerOnly, "two.marker"), "");
      const sourceRoot = root;
      const config = {
        directoryPattern: "*Feature",
        markerFiles: [["one.marker", "two.marker"]],
        markerChildDirectories: [["controller", "ui"], "infrastructure"],
        ancestorDirectory: "features",
        excludedDirectories: ["excludedFeature"],
      } as const;
      assert.strictEqual(
        inferBoundaryRoot(
          path.join(child, "model.ts"),
          sourceRoot,
          "feature",
          config,
        ),
        candidate,
      );
      assert.strictEqual(
        inferBoundaryRoot(
          path.join(markerOnly, "export.ts"),
          sourceRoot,
          "feature",
          config,
        ),
        markerOnly,
      );
      assert.strictEqual(
        inferBoundaryRoot(
          path.join(groupedChildren, "export.ts"),
          sourceRoot,
          "feature",
          config,
        ),
        groupedChildren,
      );
      assert.strictEqual(
        inferBoundaryRoot(
          path.join(alternativeChild, "export.ts"),
          sourceRoot,
          "feature",
          config,
        ),
        alternativeChild,
      );
      assert.strictEqual(
        inferBoundaryRoot(
          path.join(partialChildren, "export.ts"),
          sourceRoot,
          "feature",
          config,
        ),
        undefined,
      );
      assert.strictEqual(
        inferBoundaryRoot(
          path.join(excluded, "controller/model.ts"),
          sourceRoot,
          "feature",
          config,
        ),
        undefined,
      );
      assert.strictEqual(
        inferBoundaryRoot(
          path.join(root, "outside/model.ts"),
          sourceRoot,
          "feature",
          config,
        ),
        undefined,
      );
      assert.strictEqual(
        inferBoundaryRoot(path.join(root, "root-export.ts"), root, "feature", {
          directoryPattern: "*",
        }),
        undefined,
      );
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
