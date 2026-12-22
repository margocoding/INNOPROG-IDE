import type { CompletionResult } from "@codemirror/autocomplete";
import { LSPPlugin, serverDiagnostics } from "@codemirror/lsp-client";
import { pythonLanguage } from "@codemirror/lang-python";
import type { Text } from "@codemirror/state";

type Position = { line: number; character: number };
type Diagnostic = { source?: string; message?: string; code?: string | number; range: { start: Position; end: Position } };

export function inDocument(doc: Text, { range: { start, end } }: Diagnostic) {
  const valid = ({ line, character }: Position) =>
    Number.isInteger(line) && line >= 0 && line < doc.lines &&
    Number.isInteger(character) && character >= 0 && character <= doc.line(line + 1).length;
  return valid(start) && valid(end) &&
    (start.line < end.line || (start.line === end.line && start.character <= end.character));
}

export function visibleDiagnostics(doc: Text, items: Diagnostic[], language?: string) {
  let tree: ReturnType<typeof pythonLanguage.parser.parse> | undefined;
  return items.filter(item => {
    if (!inDocument(doc, item)) return false;
    // Pyright models dict.get as optional even when the dictionary itself
    // supplies every key. Keep warnings for known non-orderable value types.
    if (language === "python" && item.source === "Pyright" &&
        item.code === "reportGeneralTypeIssues" && item.message?.includes("_T@get") &&
        / -> \((Unknown|int|float|bool|str|bytes) \| None\),/.test(item.message) &&
        item.message.includes('parameter "key"') && item.message.includes("SupportsRichComparison")) {
      const { start, end } = item.range;
      const from = doc.line(start.line + 1).from + start.character;
      const to = doc.line(end.line + 1).from + end.character;
      tree ??= pythonLanguage.parser.parse(doc.toString());
      const member = tree.resolveInner(from, 1).parent;
      const call = member?.parent?.parent;
      if (member?.name === "MemberExpression" && member.from === from && member.to === to &&
          call?.name === "CallExpression") {
        const match = /^(max|min|sorted)\s*\(\s*([\p{XID_Start}_]\p{XID_Continue}*)\s*,\s*key\s*=\s*\2\s*\.\s*get\s*,?\s*\)$/u
          .exec(doc.sliceString(call.from, call.to));
        if (match && item.message.includes(`in function "${match[1]}"`)) return false;
      }
    }
    if (language !== "cpp" || item.code !== "unused-includes") return true;
    const line = doc.line(item.range.start.line + 1).text;
    return !/^\s*#\s*include\s*(?:<iostream>|"iostream")/.test(line);
  });
}

export function checkedDiagnostics(language?: string) {
  const extension = serverDiagnostics();
  const method = "textDocument/publishDiagnostics";
  const publish = extension.notificationHandlers![method];
  extension.notificationHandlers![method] = (client, params) => {
    const view = client.workspace.getFile(params.uri)?.getView();
    const plugin = view && LSPPlugin.get(view);
    if (!plugin) return false;
    const doc = plugin.syncedDoc;
    return publish(client, {
      ...params,
      diagnostics: visibleDiagnostics(doc, params.diagnostics, language),
    });
  };
  return extension;
}

export function checkedCompletion(
  result: CompletionResult | null,
  length: number,
  localLabels?: Set<string>,
): CompletionResult | null {
  if (!result) return null;
  const map = result.map;
  // The LSP mapper mutates its accumulated changes and indexes the original
  // option list. Never reuse it for another branch of the editor history.
  let used = false;
  return {
    ...result,
    options: localLabels
      ? result.options.filter(item => !localLabels.has(item.label))
          .map(({ info: _info, ...item }) => item)
      : result.options,
    map: map && ((_, changes) => {
      if (used || changes.length !== length) return null;
      used = true;
      return checkedCompletion(map(result, changes), changes.newLength, localLabels);
    }),
  };
}
