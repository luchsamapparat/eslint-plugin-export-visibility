import ts from "typescript";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  enumerateExportSurfaces,
  surfaceVisibilityValues,
} from "../src/exportSurface.js";

void describe("export surfaces", () => {
  void it("enumerates declarations, default exports, later exports, and named re-exports", () => {
    const file = ts.createSourceFile(
      "sample.ts",
      `
      /** @visibility common */ const local = 1;
      /** @visibility application */ export const a = 1, b = 2;
      export default function named() {}
      /** @visibility * */ export { local as exposed };
      export type { Model as PublicModel } from './model';
    `,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS,
    );
    const surfaces = enumerateExportSurfaces(file);
    assert.deepStrictEqual(
      surfaces.map((item) => item.name),
      ["a", "b", "default", "exposed", "PublicModel"],
    );
    assert.deepStrictEqual(surfaceVisibilityValues(surfaces[3]!), ["*"]);
    assert.deepStrictEqual(
      {
        moduleSpecifier: surfaces[4]!.moduleSpecifier,
        reExportedName: surfaces[4]!.reExportedName,
      },
      {
        moduleSpecifier: "./model",
        reExportedName: "Model",
      },
    );
  });
});
