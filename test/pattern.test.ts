import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { compilePattern } from "../src/pattern.js";

void describe("shared pattern grammar", () => {
  const cases: readonly [string, readonly string[], readonly string[]][] = [
    [
      "routes.ts",
      ["routes.ts"],
      [
        "xroutes.ts",
        "routes.tsx",
        "routes.ts/child",
        "nested/routes.ts",
        "routes.ts\n",
      ],
    ],
    ["a/*.ts", ["a/x.ts", "a/.ts"], ["a/nested/x.ts", "b/x.ts"]],
    [
      "useCases/**/controller/routes.ts",
      [
        "useCases/controller/routes.ts",
        "useCases/a/controller/routes.ts",
        "useCases/a/b/controller/routes.ts",
      ],
      [
        "useCases/a/controller/routes.tsx",
        "other/useCases/a/controller/routes.ts",
      ],
    ],
    ["**", ["routes.ts", "a/b/routes.ts"], ["", "/routes.ts"]],
    [
      "foo/**",
      ["foo/routes.ts", "foo/a/b/routes.ts"],
      ["foo", "foobar/routes.ts", "foo/"],
    ],
    ["**/**/routes.ts", ["routes.ts", "a/b/routes.ts"], ["a/routes.tsx"]],
    ["a**b.ts", ["ab.ts", "axxb.ts"], ["a/b.ts"]],
    [
      "!a[1]?{x}+(b).ts",
      ["!a[1]?{x}+(b).ts"],
      ["a1zxb.ts", "!a[1]z{x}+(b).ts"],
    ],
  ];
  for (const [pattern, allowed, rejected] of cases) {
    void it(`matches relative paths for ${pattern}`, () => {
      const matcher = compilePattern(pattern, "relative-path");
      for (const value of allowed) assert.ok(matcher.test(value), value);
      for (const value of rejected) assert.ok(!matcher.test(value), value);
    });
  }
  void it("preserves basename star and literal semantics without recursion", () => {
    for (const mode of ["basename", "relative-path"] as const) {
      assert.ok(compilePattern("a**b", mode).test("axb"));
      assert.ok(compilePattern("a?b", mode).test("a?b"));
      assert.ok(!compilePattern("a?b", mode).test("axb"));
      assert.ok(!compilePattern("*Feature.ts", mode).test("testfeature.ts"));
      assert.ok(compilePattern("*Feature.ts", mode).test("OrderFeature.ts"));
    }
    assert.ok(compilePattern("**", "basename").test(""));
    assert.ok(!compilePattern("**", "relative-path").test(""));
  });
});
