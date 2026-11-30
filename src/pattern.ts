/** Compile the shared star-only grammar; callers validate option-specific paths. */
export function compilePattern(
  pattern: string,
  mode: "basename" | "relative-path",
): RegExp {
  const wildcard = mode === "basename" ? ".*" : "[^/]*";
  const segmentExpression = (segment: string): string =>
    segment.split(/\*+/).map(escapeRegExp).join(wildcard);
  let expression: string;
  if (mode === "basename") expression = segmentExpression(pattern);
  else {
    const segments = pattern
      .split("/")
      .filter(
        (segment, index, all) => segment !== "**" || all[index - 1] !== "**",
      );
    expression = segments
      .map((segment, index) => {
        const last = index === segments.length - 1;
        if (segment === "**") return last ? "[^/]+(?:/[^/]+)*" : "(?:[^/]+/)*";
        return segmentExpression(segment) + (last ? "" : "/");
      })
      .join("");
  }
  // Unlike $, this end assertion also rejects an unmatched final newline.
  return new RegExp(`^${expression}(?![\\s\\S])`);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
}
