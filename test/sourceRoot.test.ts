import path from "node:path";
import ts from "typescript";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { format } from "node:util";
import { inferSourceRoot } from "../src/sourceRoot.js";

void describe("source root discovery", () => {
  void it("defaults to src and selects the nearest matching ancestor", () => {
    const root = path.resolve("project/src/nested/src");
    assert.strictEqual(
      inferSourceRoot(path.join(root, "feature/model.ts")),
      root,
    );
    const customRoot = path.resolve("project/source/nested/source");
    assert.strictEqual(
      inferSourceRoot(path.join(customRoot, "model.ts"), undefined, "source"),
      customRoot,
    );
    assert.strictEqual(
      inferSourceRoot(path.resolve("project/source/model.ts")),
      undefined,
    );
  });

  for (const [caseIndex, program] of [
    undefined,
    ts.createProgram([], {}),
  ].entries()) {
    void it(
      format(
        "isolates cached matches and misses by configured name (with program: %s)",
        program !== undefined,
      ) +
        " [" +
        (caseIndex + 1) +
        "]",
      () => {
        const root = path.resolve("project/source");
        const file = path.join(root, "src/feature/model.ts");
        assert.strictEqual(
          inferSourceRoot(file, program, "missing"),
          undefined,
        );
        assert.strictEqual(inferSourceRoot(file, program, "source"), root);
        assert.strictEqual(
          inferSourceRoot(file, program),
          path.join(root, "src"),
        );
        assert.strictEqual(inferSourceRoot(file, program, "source"), root);
        assert.strictEqual(inferSourceRoot(file, program, "Source"), undefined);
        assert.strictEqual(
          inferSourceRoot(file, program, "missing"),
          undefined,
        );
      },
    );
  }
});
