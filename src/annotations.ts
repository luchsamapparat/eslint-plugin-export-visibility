import ts from "typescript";

export type AnnotationName = "visibility" | "defaultVisibility";
export interface Annotation {
  readonly name: AnnotationName;
  readonly value: string;
  readonly pos: number;
  readonly end: number;
}
const annotationCache = new WeakMap<ts.Node, readonly Annotation[]>();
const leadingAnnotationCache = new WeakMap<
  ts.SourceFile,
  readonly Annotation[]
>();

export function annotationsOnNode(node: ts.Node): readonly Annotation[] {
  const cached = annotationCache.get(node);
  if (cached) return cached;
  const annotations = ts.getJSDocTags(node).flatMap((tag) => {
    const name = tag.tagName.text;
    if (name !== "visibility" && name !== "defaultVisibility") return [];
    const annotationName: AnnotationName = name;
    const comment =
      typeof tag.comment === "string"
        ? tag.comment
        : (tag.comment?.map((part) => part.text).join("") ?? "");
    return [
      {
        name: annotationName,
        value: comment.trim(),
        pos: tag.getStart(),
        end: tag.getEnd(),
      },
    ];
  });
  annotationCache.set(node, annotations);
  return annotations;
}

export function leadingFileAnnotations(
  sourceFile: ts.SourceFile,
): readonly Annotation[] {
  const cached = leadingAnnotationCache.get(sourceFile);
  if (cached) return cached;
  const first = sourceFile.statements[0];
  if (!first) return [];
  const ranges =
    ts.getLeadingCommentRanges(sourceFile.text, first.getFullStart()) ?? [];
  const annotations = ranges
    .filter((candidate) => sourceFile.text.startsWith("/**", candidate.pos))
    .flatMap((range) => {
      const synthetic = ts.createSourceFile(
        "leading.ts",
        `${sourceFile.text.slice(range.pos, range.end)}\nconst marker = 0;`,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TS,
      );
      return annotationsOnNode(synthetic.statements[0]!).map((annotation) => ({
        ...annotation,
        pos: range.pos + annotation.pos,
        end: range.pos + annotation.end,
      }));
    });
  leadingAnnotationCache.set(sourceFile, annotations);
  return annotations;
}

export const visibilityAnnotations = (node: ts.Node): readonly Annotation[] =>
  annotationsOnNode(node).filter((item) => item.name === "visibility");

export const visibilityValues = (node: ts.Node): readonly string[] =>
  visibilityAnnotations(node).map((item) => item.value);
export const fileDefaultValues = (
  sourceFile: ts.SourceFile,
): readonly string[] =>
  leadingFileAnnotations(sourceFile)
    .filter((item) => item.name === "defaultVisibility")
    .map((item) => item.value);
