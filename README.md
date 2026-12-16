# eslint-plugin-export-visibility

Declare who may import a TypeScript export, directly beside that export. The ESLint rule reports imports from files outside the allowed directories.

## Introduction

Suppose configuration code is stored in `src/common`, and application code should also be able to use it:

```ts
// src/common/runtime-config.ts
/** @visibility application */
export function readRuntimeConfig() {
  return { apiUrl: "/api" };
}
```

The JSDoc comment declares an allowed **importer location**, relative to the nearest ancestor directory named `src`:

```ts
// src/application/bootstrap.ts — ✅ allowed
import { readRuntimeConfig } from "../common/runtime-config";
```

```ts
// src/feature/reporting/report.ts — ❌ rejected
import { readRuntimeConfig } from "../../common/runtime-config";
```

An allowed directory and all its descendants form a **visibility boundary**. The annotation defines `src/application` as an allowed boundary.

By default, the exporting directory also forms an **implicit visibility boundary**, so files in `src/common` and all its descendants may import this export too.

```ts
// src/common/ui/form/config.ts — ✅ allowed by the implicit visibility boundary
import { readRuntimeConfig } from "../../runtime-config";
```

## Installation

You need Node 22 or later, ESLint 9 or 10, TypeScript 5, and typescript-eslint 8. With ESLint 10, use Node 22.13 or later in the Node 22 series, or Node 24 or later, and typescript-eslint 8.56.0 or later (including `@typescript-eslint/utils`). Earlier typescript-eslint 8 versions remain supported with ESLint 9.

Install the plugin and its linting tools as development dependencies:

```sh
npm install --save-dev eslint@^10 typescript@^5 typescript-eslint@^8.56.0 eslint-plugin-export-visibility
```

For ESLint 9, use `eslint@^9` instead. The same flat configuration works with both versions.

npm 12 is supported alongside the npm versions bundled with supported Node releases. npm 12 requires Node 22.22.2 or later in the Node 22 series, Node 24.15.0 or later in the Node 24 series, or Node 26 or later. See the [npm 12 release notes](https://docs.npmjs.com/cli/using-npm/changelog/). CI explicitly tests npm 12 with both ESLint 9 and 10, including package creation.

The rule requires an existing ESLint configuration with TypeScript type information enabled. Ensure your project's `tsconfig.json` includes the files you want to lint.

Add the plugin and rule to your ESLint flat config:

```js
import exportVisibility from "eslint-plugin-export-visibility";

export default [
  // Your existing configuration, including typed TypeScript parsing.
  {
    files: ["**/*.{ts,tsx}"],
    plugins: {
      "export-visibility": exportVisibility,
    },
    rules: {
      "export-visibility/enforce": "error",
    },
  },
];
```

Alternatively, append `exportVisibility.configs.recommended` to your existing config array. It registers the plugin and enables the same rule.

```js
import exportVisibility from "eslint-plugin-export-visibility";

export default [
  // Your existing configuration, including typed TypeScript parsing.
  exportVisibility.configs.recommended,
];
```

By default, files must be below a directory named `src` to be checked. Use `sourceRootDirectory` to choose another directory name. For example, to check files under `source`, change the rule entry in your config:

```js
rules: {
  "export-visibility/enforce": ["error", { sourceRootDirectory: "source" }],
},
```

If your project has several matching roots, each is evaluated separately. Imports outside the importing file's nearest matching source root are outside this rule's visibility checks.

## Features

The examples below use this project, extending the reporting feature later:

```text
src/
├── application/
│   └── bootstrap.ts
├── common/
│   ├── runtime-config.ts
│   └── ui/form/
└── feature/
    └── reporting/
        ├── internal.ts
        └── report.ts
```

`common`, `application`, and `feature` are illustrative directory names. They may represent architectural layers in your project, but these names and their roles are not hard-coded into the plugin. The rule controls individual imports; it does not prescribe dependency direction or grant access through a chain of dependencies.

### Choose an export's audience

#### Start with the directory-private default

In a file with no visibility annotations, an export is visible only inside its own directory and descendants:

```ts
// src/feature/reporting/internal.ts
export function countReportRows(rows: readonly unknown[]) {
  return rows.length;
}
```

| Importer                                  | Access      | Reason                                               |
| ----------------------------------------- | ----------- | ---------------------------------------------------- |
| `src/feature/reporting/report.ts`         | ✅ allowed  | In the exporting directory.                          |
| `src/feature/reporting/ui/report-view.ts` | ✅ allowed  | In a descendant of the exporting directory.          |
| `src/feature/other.ts`                    | ❌ rejected | Outside the exporting directory and its descendants. |
| `src/application/bootstrap.ts`            | ❌ rejected | Outside the exporting directory and its descendants. |

This is the default for local implementation details; an `export` keyword alone does not make a symbol source-wide.

#### Name one specific directory

To allow imports from another directory, name that directory in `@visibility`. The path is relative to the source root (`src` by default). For example, add this annotation to the export above:

```ts
// src/feature/reporting/internal.ts
/** @visibility common/ui/form */
export function countReportRows(rows: readonly unknown[]) {
  return rows.length;
}
```

With the default `implicitDirectoryBoundary: true`, these importers are checked as follows:

| Importer                             | Access      | Reason                                                     |
| ------------------------------------ | ----------- | ---------------------------------------------------------- |
| `src/common/ui/form/config.ts`       | ✅ allowed  | In the directory named by the annotation.                  |
| `src/common/ui/form/fields/input.ts` | ✅ allowed  | In a descendant of the named directory.                    |
| `src/feature/reporting/report.ts`    | ✅ allowed  | In the exporting directory's implicit visibility boundary. |
| `src/common/ui/button.ts`            | ❌ rejected | Outside both allowed visibility boundaries.                |
| `src/application/bootstrap.ts`       | ❌ rejected | Outside both allowed visibility boundaries.                |

The named directory must exist. For the existing directory `src/common/ui/form`, use a path relative to `src`:

| Annotation value    | Validity   | Reason                                                               |
| ------------------- | ---------- | -------------------------------------------------------------------- |
| `common/ui/form`    | ✅ valid   | Matches the existing directory relative to the source root.          |
| `common/ui/Form`    | ❌ invalid | Capitalization must match exactly.                                   |
| `common\ui\form`    | ✅ valid   | Backslashes are normalized to `/`, including on non-Windows systems. |
| `/common/ui/form`   | ❌ invalid | Absolute paths are not allowed.                                      |
| `./common/ui/form`  | ❌ invalid | `.` segments are not allowed.                                        |
| `../common/ui/form` | ❌ invalid | `..` segments are not allowed.                                       |

#### Allow every source file

Use `*` when an API is intended for every importer under the same `src` root:

```ts
// src/common/build-info.ts
/** @visibility * */
export const buildVersion = "1.0.0";
```

#### Allow several independent audiences

Repeat `@visibility` tags to form a union:

```ts
// src/common/locale.ts
/**
 * @visibility common
 * @visibility application
 */
export function normalizeLocale(value: string) {
  return value.trim().replaceAll("_", "-");
}
```

Files under either `src/common` or `src/application` may import this export. Files under `src/feature` may not.

### Set a file default

When most exports in a file have the same audience, declare it once in a leading JSDoc block:

```ts
// src/common/endpoints.ts
/** @defaultVisibility application */

export const ordersEndpoint = "/api/orders";
export const billingEndpoint = "/api/billing";

/** @visibility * */
export const healthEndpoint = "/health";
```

The endpoint constants without export annotations inherit `application`. The explicit `*` overrides that default for `healthEndpoint`.

The annotation precedence for each exported name is:

1. `@visibility` on the exported declaration or export statement.
2. `@defaultVisibility` in the file's leading JSDoc blocks.
3. The implicit visibility boundary of the exporting directory.

By default, the exporting directory and its descendants remain allowed in addition to the selected audience. See [Implicit visibility boundary](#implicit-visibility-boundary) to configure this behavior.

### Share within an inferred visibility boundary

An explicit visibility path names one fixed directory. When several directories follow the same architectural convention, an **inferred visibility boundary** lets the same annotation select the appropriate directory for each export.

The rule can identify that directory using criteria you configure, such as its name or the files it contains.

The following example groups related code into **features**, each identified by a file ending in `Feature.ts`. "Feature" is a project-defined architectural grouping; the same mechanism can represent domains, packages, or use cases.

```text
src/feature/
├── reporting/
│   ├── ReportingFeature.ts
│   ├── controller/report-model.ts
│   ├── ui/report-view.ts
│   └── infrastructure/report-repository.ts
└── search/
    ├── SearchFeature.ts
    └── ui/search-view.ts
```

Here, a direct child file matching `*Feature.ts` identifies its containing directory as a boundary. Such a file is called a **marker file**.

This ESLint configuration identifies feature directories by those marker files:

```js
import exportVisibility from "eslint-plugin-export-visibility";

export default [
  // Your existing configuration, including typed TypeScript parsing.
  {
    files: ["**/*.{ts,tsx}"],
    plugins: { "export-visibility": exportVisibility },
    rules: {
      "export-visibility/enforce": [
        "error",
        {
          inferredBoundaries: {
            feature: {
              ancestorDirectory: "feature",
              markerFiles: ["*Feature.ts", "*Feature.tsx"],
            },
          },
        },
      ],
    },
  },
];
```

The key `feature` names this boundary definition. `ancestorDirectory` limits discovery to `src/feature`, and `markerFiles` identifies qualifying directories by their direct child files. These names and patterns are configured here; they are not built-in conventions.

The annotation `@visibility #feature` selects the nearest feature directory containing the export:

```ts
// src/feature/reporting/controller/report-model.ts
/** @visibility #feature */
export interface ReportModel {
  id: string;
}
```

The rule starts at the exporter's directory and walks upward until it finds the nearest qualifying directory: `src/feature/reporting`, because it contains `ReportingFeature.ts`.

```ts
// src/feature/reporting/ui/report-view.ts — ✅ allowed
import type { ReportModel } from "../controller/report-model";
```

```ts
// src/feature/search/ui/search-view.ts — ❌ rejected
import type { ReportModel } from "../../reporting/controller/report-model";
```

The reporting controller, UI, and infrastructure can cooperate within that one visibility boundary. Other features do not gain access. `@defaultVisibility #feature` applies the same inference as a file default.

The `#` distinguishes a configured name from a literal directory path: `feature` refers to `src/feature`, while `#feature` requests inference.

#### Nested boundaries

A nested feature has its own marker file:

```text
src/feature/reporting/
├── ReportingFeature.ts
├── controller/report-model.ts
└── scheduling/
    ├── SchedulingFeature.ts
    ├── controller/schedule-model.ts
    └── ui/scheduling-view.ts
```

With the same configuration and `@visibility #feature` on each model:

| Export                                              | Selected boundary      | Allowed importer                             | Rejected importer             |
| --------------------------------------------------- | ---------------------- | -------------------------------------------- | ----------------------------- |
| `reporting/controller/report-model.ts`              | `reporting`            | `reporting/scheduling/ui/scheduling-view.ts` | `search/ui/search-view.ts`    |
| `reporting/scheduling/controller/schedule-model.ts` | `reporting/scheduling` | `reporting/scheduling/ui/scheduling-view.ts` | `reporting/ui/report-view.ts` |

Boundary inference is based on the **exporter**, not on matching the importer's boundary identity. An outer boundary includes its entire subtree, including nested boundaries. A nested boundary restricts its own exports to that smaller subtree; it does not partition the outer boundary's audience.

#### Combine identifiers with OR and AND

Configure identifiers in `inferredBoundaries`. See the [API reference](#inferred-visibility-boundaries) for all fields and validation rules.

Identification methods are OR alternatives: a matching directory name, a matching marker-file requirement, **or** a matching child-directory requirement is enough.

Within either marker option, strings are OR alternatives; a nested array is an AND group. For example, this rule configuration combines several ways to recognize a `feature` boundary:

```js
rules: {
  "export-visibility/enforce": [
    "error",
    {
      inferredBoundaries: {
        feature: {
          ancestorDirectory: "feature",
          directoryPattern: "*Feature",
          markerFiles: ["*Feature.ts", ["package.json", "feature.marker"]],
          markerChildDirectories: [["controller", "ui"], "infrastructure"],
          excludedDirectories: ["generated", "__tests__"],
        },
      },
    },
  ],
},
```

A directory qualifies if _any_ of these is true:

- Its own name matches `*Feature`.
- It contains a file matching `*Feature.ts`.
- It contains both `package.json` and `feature.marker`.
- It contains both `controller` and `ui` directories.
- It contains an `infrastructure` directory.

### Configure rule behavior

Import access is checked using the importing file's rule configuration, even when the exporting file is not linted.

#### Implicit visibility boundary

`implicitDirectoryBoundary` (default: `true`) adds the exporting directory and its descendants to the audience selected by any annotation or file default.

For example:

```ts
// src/common/runtime-config.ts
/** @visibility application */
export function readRuntimeConfig() {
  return { apiUrl: "/api" };
}
```

To let annotations replace the implicit visibility boundary, configure:

```js
"export-visibility/enforce": ["error", { implicitDirectoryBoundary: false }]
```

Access depends on `implicitDirectoryBoundary`:

| Importer location                       | Default / `true` | `false`     | Reason                                                                                              |
| --------------------------------------- | ---------------- | ----------- | --------------------------------------------------------------------------------------------------- |
| `src/application` and descendants       | ✅ allowed       | ✅ allowed  | Explicitly allowed by `@visibility application`.                                                    |
| `src/common` and descendants            | ✅ allowed       | ❌ rejected | Allowed only by the implicit visibility boundary, which `false` disables for this annotated export. |
| Other locations in the same source root | ❌ rejected      | ❌ rejected | Outside both the annotated and implicit visibility boundaries.                                      |

Without annotations or a file default, exports remain directory-private with either setting.

An export directly under the source root is visible throughout that root when this option is enabled, even with a restrictive annotation.

#### Check for overly broad visibility

`checkVisibilityScope` reports explicit `@visibility` grants that are broader than observed usage or that no consumer needs. It is off by default (`false`). It ignores `@visibility *` and `@defaultVisibility`.

```js
"export-visibility/enforce": ["error", { checkVisibilityScope: true }]
```

For example, if an export grants `@visibility common` but only consumers under `common/ui/form` need that grant, the audit suggests narrowing it to `common/ui/form`. If another tag or the implicit directory boundary already covers those consumers, it reports the grant as redundant instead.

Use an object to configure checks by grant type:

| Option               | Applies to                                    | `true` reports                                     | `"unused"` reports              |
| -------------------- | --------------------------------------------- | -------------------------------------------------- | ------------------------------- |
| `paths`              | Explicit directory grants, such as `common`   | Overly broad, unused, or redundant grants          | Unused or redundant grants only |
| `inferredBoundaries` | Inferred directory grants, such as `#feature` | Overly broad, unused, or redundant grants          | Unused or redundant grants only |
| `audiences`          | Named file audiences, such as `#views`        | Unused or redundant grants; partial use is allowed | Not supported                   |

Set any field to `false` to skip that type. Skipped grants still count when checking whether other grants are redundant. Omitted fields default to `true`, so `{}` is equivalent to `true`.

The audit counts imports and named re-exports in the same TypeScript program and source root, even in files ESLint isn't linting. Whole-module imports count as potential uses of every export. Run without ESLint's `--cache` for a fresh audit: consumer edits can change findings on an unchanged exporter.

#### Source root

`sourceRootDirectory` defaults to `"src"`. Set it to a single case-sensitive directory basename to use another source-root convention:

```js
"export-visibility/enforce": ["error", {
  sourceRootDirectory: "source",
}]
```

The nearest ancestor directory with that exact name becomes the source root. Visibility paths and inferred visibility boundary `ancestorDirectory` paths are relative to it.

### Named importer audiences

Use `audiences` when selected importing files need access across otherwise unrelated directories. Unlike inferred boundaries, audiences select consumers by their file paths, not surrounding directory.

For example:

```js
"export-visibility/enforce": ["error", {
  audiences: {
    featureEntries: {
      files: ["feature/**/*Feature.ts"],
    },
    views: {
      files: [
        "feature/reporting/ui/report-view.ts",
        "feature/search/ui/search-view.ts",
      ],
    },
  },
}]
```

This rule defines all `*Feature.ts` files in `feature/` as a `#featureEntries` audience. It also defines two explicit file paths as a separate `#views` audience.

```ts
// src/feature/reporting/infrastructure/report-repository.ts
/** @defaultVisibility #featureEntries */
export function createReportRepository() {
  return { reports: [] };
}

// src/feature/reporting/controller/report-model.ts
/** @visibility #views */
export interface ReportModel {
  id: string;
}
```

`createReportRepository` can be imported by all feature entry files, while the `ReportModel` is visible for the configured view files.

The implicit directory boundary still applies by default, including to named audiences.

### Choosing a visibility

1. Keep the implicit directory default for local implementation details.
2. Use a source-relative path for a specific audience.
3. Repeat `@visibility` for several independent audiences.
4. Use a configured `#name` for an inferred directory boundary or a reusable set of importing files.
5. Use `*` only for genuinely source-wide APIs.

| Value                                           | Allowed importer locations                                                         |
| ----------------------------------------------- | ---------------------------------------------------------------------------------- |
| `application`                                   | `src/application` and its descendants                                              |
| `common/ui/form`                                | `src/common/ui/form` and its descendants                                           |
| `*`                                             | Every file under the same `src` root                                               |
| `#feature`                                      | The inferred directory for the configured `feature` definition and its descendants |
| No export annotation, but a file default exists | The file default's audience                                                        |
| Neither an export annotation nor a file default | The exporting directory and its descendants                                        |

### Named re-exports define their own audience

A named re-export introduces a new **export surface**: the name a consumer imports from that module. Its audience can differ from the original export's audience. Index modules such as `index.ts` follow the same visibility rules as other modules.

First, add a source-wide model to the example project:

```ts
// src/application/model/report-record.ts
/** @visibility * */
export interface ReportRecord {
  id: string;
}
```

With the `feature` configuration from above, re-export it for reporting only:

```ts
// src/feature/reporting/model.ts
/** @visibility #feature */
export type { ReportRecord } from "../../application/model/report-record";
```

The re-exporting file can access the original because its visibility is `*`. Consumers of the re-export are checked against the new reporting-only audience:

```ts
// src/feature/reporting/ui/report-view.ts — ✅ allowed
import type { ReportRecord } from "../model";
```

```ts
// src/feature/search/ui/search-view.ts
import type { ReportRecord } from "../../../application/model/report-record"; // ✅ allowed
import type { ReportRecord as ReportingRecord } from "../../reporting/model"; // ❌ rejected
```

These are deliberately different audiences. Restricting a re-export does not change the original API or prevent access through its original module. Both the re-export's access to the original and its consumers' access to the new surface are checked independently.

### Import and export edge cases

#### Whole-module imports check every export

Namespace, side-effect, and dynamic imports, as well as unqualified `typeof import(...)`, require access to **every direct export**:

```ts
// src/feature/reporting/model.ts
/** @visibility application */
export const reportTitle = "Report";

export const internalVersion = 1; // Directory-private.
```

```ts
// src/application/bootstrap.ts
import { reportTitle } from "../feature/reporting/model"; // ✅ allowed
import * as reporting from "../feature/reporting/model"; // ❌ rejected
const { reportTitle: title } = await import("../feature/reporting/model"); // ❌ rejected
```

Both whole-module imports are rejected because `internalVersion` is inaccessible. Selecting one property after a dynamic import does not narrow the check.

#### Export-statement annotations take precedence

An annotation on `export { name }` overrides one on the local declaration:

```ts
// src/common/format.ts
/** @visibility feature */
const formatReport = () => "Report";

/** @visibility application */
export { formatReport };
```

The export allows `application`, not `feature`.

#### Unsupported forms produce errors

Wildcard and namespace re-exports are rejected; use explicit named re-exports. Internal CommonJS loading is also rejected; use ECMAScript imports.

```ts
// Each form below is ❌ rejected for a target within the same source root
export * from "./model";
export * as models from "./model";
const model = require("./model");
import models = require("./model");
```

### Scope and limitations

- **Source-root scope:** visibility checks apply only to imports between files under the same source root. Each file uses its nearest ancestor named `src` (or the configured `sourceRootDirectory`). Files outside matching roots, imports across roots, and external packages are outside these checks.
- **Static module paths:** checks depend on module paths TypeScript can resolve. Dynamic imports and `require()` calls are inspected only with a string literal or a template literal without substitutions. `import(modulePath)` is not checked, even when `modulePath` holds a constant string.
- **Type information required:** linted files must belong to a TypeScript project, with typed parsing enabled in ESLint. The recommended preset does not configure typed parsing.

Routes, tests, and generated files have no automatic exceptions. An override after the enabled rule can disable it for selected files:

```js
import exportVisibility from "eslint-plugin-export-visibility";

export default [
  // Your existing configuration, including typed TypeScript parsing.
  {
    files: ["**/*.{ts,tsx}"],
    plugins: { "export-visibility": exportVisibility },
    rules: { "export-visibility/enforce": "error" },
  },
  {
    files: ["**/*.test.ts", "**/routes.ts", "**/routes.tsx", "**/generated/**"],
    rules: { "export-visibility/enforce": "off" },
  },
];
```

Disabling the rule for a file skips its own lint run; it does not make its exports unrestricted when another checked file imports them.

## API reference

### Package exports

The package provides an ESM entry point with TypeScript declarations:

```js
import exportVisibility, {
  configs,
  rules,
  enforceRule,
} from "eslint-plugin-export-visibility";
```

| Export                         | Meaning                                                                                                                                                                                                 |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `default` (`exportVisibility`) | ESLint plugin object with `rules` and `configs`.                                                                                                                                                        |
| `rules.enforce`                | The rule registered as `export-visibility/enforce`.                                                                                                                                                     |
| `enforceRule`                  | The same rule object, exported directly.                                                                                                                                                                |
| `configs.recommended`          | Flat-config object registering the plugin and enabling `export-visibility/enforce` at `"error"`. Also available as `exportVisibility.configs.recommended`; typed parsing must be configured separately. |

### Annotations

Only JSDoc tags are recognized. Each tag takes one value:

| Tag                          | Placement and behavior                                                                                                                                                                  |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@visibility <value>`        | On an exported declaration or export statement. Repeat to allow several audiences (union). An export-statement annotation takes precedence over an annotation on its local declaration. |
| `@defaultVisibility <value>` | In a leading JSDoc block before the first statement, including imports. At most one per file; applies to exports without `@visibility`.                                                 |

| Value               | Allowed importer locations                                                                                                                                             |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `path/to/directory` | That existing directory and its descendants, relative to the nearest configured source root.                                                                           |
| `*`                 | Every file under the same source root.                                                                                                                                 |
| `#name`             | A named importer audience from `audiences[name]`, or the nearest qualifying directory inferred from the exporter using `inferredBoundaries[name]` and its descendants. |

Directory paths are case-sensitive and relative to the source root. Use `/` for consistency; backslashes are also accepted and normalized for directory values. Absolute paths and `.` or `..` segments are invalid. Unknown names or failed inference produce errors.

### Rule options

Configure the rule as `"export-visibility/enforce": ["error", { /* options */ }]`. The options object and all fields are optional.

| Option                      | Type                                                            | Default | Meaning                                                                                                                                                                                                            |
| --------------------------- | --------------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `sourceRootDirectory`       | `string`                                                        | `"src"` | Nearest ancestor directory with this exact basename defines the source root. Rejects empty or whitespace-only names, `.`, `..`, and path separators.                                                               |
| `implicitDirectoryBoundary` | `boolean`                                                       | `true`  | Add the exporting directory and descendants to the selected audience. With `false`, annotations replace this implicit visibility boundary; exports without annotations or a file default remain directory-private. |
| `checkVisibilityScope`      | `boolean` or object                                             | `false` | [Audit explicit visibility grants](#check-for-overly-broad-visibility), optionally selecting which grants and diagnostics to report.                                                                               |
| `inferredBoundaries`        | Object mapping names to definitions below                       | `{}`    | Define names usable as `#name`; no built-in names.                                                                                                                                                                 |
| `audiences`                 | Object mapping audience names to `{ files: readonly string[] }` | `{}`    | Define file audiences usable as `#name`. Patterns select importing files relative to the shared source root.                                                                                                       |

### Inferred visibility boundaries

Each entry in `inferredBoundaries` defines one independently named boundary.

| Option                   | Default             | Meaning                                                                                                                                                                         |
| ------------------------ | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `directoryPattern`       | Unused              | Glob matching the candidate directory basename (`*`), such as `*Feature`.                                                                                                       |
| `markerFiles`            | `[]`                | Globs matching direct child file basenames (`*`), such as `*Feature.ts`.                                                                                                        |
| `markerChildDirectories` | `[]`                | Identify the directory through direct child directories with exact names. No wildcard matching.                                                                                 |
| `ancestorDirectory`      | No additional scope | Optional existing path relative to the source root, such as `feature` or `feature/reporting`. Candidates must be inside that directory; the scope directory itself may qualify. |
| `excludedDirectories`    | `[]`                | Exact directory basenames that cannot qualify as boundaries. These are not subtree exclusions or importer restrictions.                                                         |

Matching is case-sensitive. Marker entries and exclusions refer to basenames.

An excluded directory can still inherit an enclosing boundary, and its files may still import that boundary's exports. Use [ESLint overrides](#scope-and-limitations) when you want to disable linting for files instead.

Identification methods are OR alternatives. Within `markerFiles` or `markerChildDirectories`, top-level entries are OR alternatives and nested arrays are AND groups: `["a", ["b", "c"]]` means `a` or both `b` and `c`.

### Audiences

Each entry in `audiences` defines one named importer audience.

| Option  | Default  | Meaning                                                                                                                         |
| ------- | -------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `files` | Required | File globs (`*` and `**`) matched against importing paths relative to the source root. A file is allowed when any glob matches. |
