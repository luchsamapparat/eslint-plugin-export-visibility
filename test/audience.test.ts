import path from "node:path";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { compileAudiences, matchesAudience } from "../src/audience.js";
import type { InferredBoundaries } from "../src/inferredBoundary.js";

void describe("audience definitions", () => {
  for (const name of ["", "1name", "bad/name", "bad name"]) {
    void it(`rejects invalid name ${JSON.stringify(name)}`, () => {
      assert.throws(
        () => compileAudiences({ [name]: { files: ["routes.ts"] } }),
        /Invalid audience name/,
      );
    });
  }
  for (const pattern of [
    "",
    " ",
    "/routes.ts",
    "C:/routes.ts",
    "C:routes.ts",
    "//host/share/routes.ts",
    "routes\\main.ts",
    "a//b.ts",
    "./routes.ts",
    "a/../routes.ts",
    "a/",
  ]) {
    void it(`rejects invalid pattern ${JSON.stringify(pattern)}`, () => {
      assert.throws(
        () => compileAudiences({ routes: { files: [pattern] } }),
        /Invalid file pattern/,
      );
    });
  }
  void it("requires alternatives and rejects own-entry collisions", () => {
    assert.throws(
      () => compileAudiences({ routes: { files: [] } }),
      /non-empty files/,
    );
    assert.throws(
      () =>
        compileAudiences(
          { routes: { files: ["routes.ts"] } },
          { routes: { directoryPattern: "feature" } },
        ),
      /both audiences and inferredBoundaries/,
    );
    assert.deepStrictEqual([...compileAudiences().keys()], []);
  });
  void it("uses only own definitions, including prototype names", () => {
    const definitions = {
      constructor: { files: ["routes.ts"] },
      toString: { files: ["entry.server.tsx"] },
    };
    assert.deepStrictEqual(
      [...compileAudiences(definitions).keys()],
      ["constructor", "toString"],
    );
    const inherited = Object.create(definitions) as typeof definitions;
    assert.strictEqual(compileAudiences(inherited).size, 0);
    assert.strictEqual(
      compileAudiences(
        definitions,
        Object.create({
          constructor: { directoryPattern: "feature" },
        }) as InferredBoundaries,
      ).size,
      2,
    );
    assert.throws(
      () =>
        compileAudiences(definitions, {
          constructor: { directoryPattern: "feature" },
        }),
      /both/,
    );
  });
  void it("normalizes actual paths, matches alternatives case-sensitively, and guards the root", () => {
    const root = path.resolve("test/fixtures/project/src");
    const audience = compileAudiences({
      routes: {
        files: [
          "routes.ts",
          "useCases/**/controller/routes.tsx",
          "future/not-created.ts",
        ],
      },
    }).get("routes")!;
    for (const file of [
      "routes.ts",
      "useCases/a/controller/routes.tsx",
      "future/not-created.ts",
    ]) {
      assert.ok(matchesAudience(audience, root, path.join(root, file)));
    }
    for (const file of [
      "Routes.ts",
      "other.ts",
      "useCases/a/controller/Routes.tsx",
      "../routes.ts",
    ]) {
      assert.ok(!matchesAudience(audience, root, path.join(root, file)));
    }
    if (process.platform === "win32") {
      assert.ok(
        matchesAudience(
          audience,
          root.replaceAll("\\", "/"),
          `${root}\\useCases\\a\\controller\\routes.tsx`,
        ),
      );
    }
  });
});
