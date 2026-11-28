import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { describe, it } from "node:test";

void describe("package metadata", () => {
  const packageJson = JSON.parse(
    fs.readFileSync(path.resolve("package.json"), "utf8"),
  ) as Record<string, unknown>;
  void it("publishes only compiled output and documentation", () => {
    assert.deepStrictEqual(
      {
        type: packageJson.type,
        files: packageJson.files,
        exports: packageJson.exports,
      },
      {
        type: "module",
        files: ["dist", "README.md", "LICENSE"],
        exports: {
          ".": { types: "./dist/index.d.ts", import: "./dist/index.js" },
        },
      },
    );
  });
  void it("does not track build output", () =>
    assert.ok(
      fs.readFileSync(path.resolve(".gitignore"), "utf8").includes("dist/"),
    ));
});
