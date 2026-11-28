import ts from "typescript";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { format } from "node:util";
import {
  annotationsOnNode,
  fileDefaultValues,
  visibilityValues,
} from "../src/annotations.js";

const parse = (text: string) =>
  ts.createSourceFile(
    "sample.ts",
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );

void describe("annotations", () => {
  void it("reads repeated export JSDoc tags", () => {
    const file = parse(
      "/** @visibility common\n * @visibility application */\nexport const x = 1;",
    );
    assert.deepStrictEqual(visibilityValues(file.statements[0]!), [
      "common",
      "application",
    ]);
  });
  void it("reads a leading file default", () => {
    const file = parse(
      "/** @defaultVisibility application */\n\nexport const x = 1;",
    );
    assert.deepStrictEqual(fileDefaultValues(file), ["application"]);
  });
  void it("ignores non-JSDoc comments", () => {
    const file = parse(
      "/* @visibility * */\n// @visibility *\nexport const x = 1;",
    );
    assert.deepStrictEqual(annotationsOnNode(file.statements[0]!), []);
  });
  for (const [caseIndex, comment] of [
    "/** Documentation for the first export. */",
    "/** @visibility * */",
    "// A normal comment\n/** First export documentation. */",
  ].entries()) {
    void it(
      format(
        "keeps the file default before separate export documentation: %s",
        comment,
      ) +
        " [" +
        (caseIndex + 1) +
        "]",
      () => {
        const file = parse(
          `/** @defaultVisibility application */\n${comment}\nexport function first() {}\nexport function second() {}`,
        );
        assert.deepStrictEqual(fileDefaultValues(file), ["application"]);
      },
    );
  }
});
