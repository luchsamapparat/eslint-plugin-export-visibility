import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { format } from "node:util";
import {
  isInside,
  normalizePath,
  relativePath,
  resolveDirectoryValue,
} from "../src/paths.js";

const sourceRoot = path.resolve("test/fixtures/project/src");

void describe("paths", () => {
  void it("normalizes Windows and POSIX separators", () =>
    assert.strictEqual(normalizePath("a\\b/c/"), "a/b/c"));
  void it("compares containment without prefix mistakes", () => {
    assert.strictEqual(
      isInside(
        path.join(sourceRoot, "common"),
        path.join(sourceRoot, "common", "x.ts"),
      ),
      true,
    );
    assert.strictEqual(
      isInside(
        path.join(sourceRoot, "common"),
        path.join(sourceRoot, "common-other", "x.ts"),
      ),
      false,
    );
  });
  void it("creates source-relative paths", () =>
    assert.strictEqual(
      relativePath(sourceRoot, path.join(sourceRoot, "common", "x.ts")),
      "common/x.ts",
    ));
  void it("validates existing, case-sensitive directory values", () => {
    assert.strictEqual(resolveDirectoryValue(sourceRoot, "common").valid, true);
    assert.strictEqual(
      resolveDirectoryValue(sourceRoot, "Common").valid,
      false,
    );
    assert.strictEqual(
      resolveDirectoryValue(sourceRoot, "../outside").valid,
      false,
    );
    assert.strictEqual(fs.existsSync(sourceRoot), true);
  });
  for (const [caseIndex, name] of ["src", "app", "useCases"].entries()) {
    void it(
      format(
        "resolves '%s' as an ordinary directory under any source root",
        name,
      ) +
        " [" +
        (caseIndex + 1) +
        "]",
      () => {
        const temporary = fs.mkdtempSync(
          path.join(os.tmpdir(), "export-visibility-paths-"),
        );
        try {
          for (const rootName of ["src", "source"]) {
            const root = path.join(temporary, rootName);
            fs.mkdirSync(root, { recursive: true });
            assert.strictEqual(resolveDirectoryValue(root, name).valid, false);
            const directory = path.join(root, name);
            fs.mkdirSync(directory);
            assert.deepStrictEqual(resolveDirectoryValue(root, name), {
              valid: true,
              absolutePath: directory,
            });
          }
        } finally {
          fs.rmSync(temporary, { recursive: true, force: true });
        }
      },
    );
  }
  void it("accepts backslashes in directory paths", () => {
    assert.deepStrictEqual(
      resolveDirectoryValue(sourceRoot, "useCases\\claims\\ui"),
      resolveDirectoryValue(sourceRoot, "useCases/claims/ui"),
    );
    assert.strictEqual(
      resolveDirectoryValue(sourceRoot, "useCases\\claims\\ui").valid,
      true,
    );
  });
});
