import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
import { ESLint } from "eslint";
import tseslint from "typescript-eslint";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import plugin from "../src/index.js";
import {
  getResolutionStats,
  resetResolutionStats,
} from "../src/moduleResolver.js";

const moduleCount = 120;
const exportsPerModule = 32;
const scopeMode = process.env.EXPORT_VISIBILITY_PERFORMANCE_SCOPE;
let project: string;

if (scopeMode === undefined) {
  for (const mode of ["disabled", "enabled"]) {
    void it(`characterizes visibility scope performance with the audit ${mode}`, () => {
      // Peak RSS is process-wide; isolate the two measurements.
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        EXPORT_VISIBILITY_PERFORMANCE_SCOPE: mode,
      };
      delete env.NODE_TEST_CONTEXT;
      const output = execFileSync(
        process.execPath,
        ["--test", fileURLToPath(import.meta.url)],
        {
          env,
          encoding: "utf8",
        },
      );
      const metrics = output
        .split("\n")
        .find((line) => line.includes('"resolutionRequests":'));
      assert.ok(metrics, output);
      console.info(metrics);
    });
  }
} else
  void describe("performance characterization", () => {
    before(() => {
      project = fs.mkdtempSync(
        path.join(os.tmpdir(), "export-visibility-perf-"),
      );
      fs.mkdirSync(path.join(project, "src", "shared"), { recursive: true });
      fs.mkdirSync(path.join(project, "src", "consumers"), { recursive: true });
      fs.writeFileSync(
        path.join(project, "tsconfig.json"),
        JSON.stringify({
          compilerOptions: {
            module: "ESNext",
            moduleResolution: "Bundler",
            strict: true,
            noEmit: true,
          },
          include: ["src"],
        }),
      );
      for (let index = 0; index < moduleCount; index++) {
        const declarations = [
          `value${index} = ${index}`,
          ...Array.from(
            { length: exportsPerModule - 1 },
            (_unused, extra) => `extra${extra} = ${extra}`,
          ),
        ];
        fs.writeFileSync(
          path.join(project, "src", "shared", `module-${index}.ts`),
          `/** @visibility consumers */ export const ${declarations.join(", ")};\n`,
        );
        fs.writeFileSync(
          path.join(project, "src", "consumers", `consumer-${index}.ts`),
          `import { value${index} } from '../shared/module-${index}';\n` +
            `export const value = value${index};\n` +
            `export const load = () => import('../shared/module-${index}');\n`,
        );
      }
    });

    after(() => fs.rmSync(project, { recursive: true, force: true }));

    void it("reports rule duration, resolver cache use, and process peak RSS without a wall-clock assertion", async () => {
      const enabled = scopeMode === "enabled";
      resetResolutionStats();
      const peakRssBefore = process.resourceUsage().maxRSS;
      const started = performance.now();
      const eslint = new ESLint({
        cwd: project,
        overrideConfigFile: true,
        overrideConfig: [
          {
            files: ["**/*.ts"],
            languageOptions: {
              // ESLint 9.0 and current types disagree about the parser module shape.
              // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion -- needed by the oldest supported declarations
              parser: tseslint.parser as never,
              parserOptions: {
                project: "./tsconfig.json",
                tsconfigRootDir: project,
              },
            },
            plugins: {
              "export-visibility": plugin as unknown as ESLint.Plugin,
            },
            rules: {
              "export-visibility/enforce": [
                "error",
                { checkVisibilityScope: enabled },
              ],
            },
          },
        ],
      });
      const results = await eslint.lintFiles(["src/**/*.ts"]);
      const durationMs = performance.now() - started;
      const stats = getResolutionStats();
      const peakRssKiB = process.resourceUsage().maxRSS;
      console.info(
        JSON.stringify({
          modules: moduleCount,
          exportsPerModule,
          checkVisibilityScope: enabled,
          durationMs: Math.round(durationMs),
          resolutionRequests: stats.requests,
          resolutions: stats.resolutions,
          cacheHits: stats.cacheHits,
          peakRssKiB,
          peakRssDeltaKiB: Math.max(0, peakRssKiB - peakRssBefore),
        }),
      );
      assert.deepStrictEqual(
        results.flatMap((result) => result.messages),
        [],
      );
      // The audit adds one traversal of the import edges, regardless of how
      // many exporters or named exports are checked.
      assert.deepStrictEqual(stats, {
        requests: moduleCount * (enabled ? 4 : 2),
        resolutions: moduleCount,
        cacheHits: moduleCount * (enabled ? 3 : 1),
      });
    });
  });
