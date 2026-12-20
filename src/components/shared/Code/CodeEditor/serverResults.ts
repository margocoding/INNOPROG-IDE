import { cppStarter } from "./compiledStarters";
import type { CompletionResult } from "@codemirror/autocomplete";
import { LSPPlugin, serverDiagnostics } from "@codemirror/lsp-client";
import type { Text } from "@codemirror/state";

type Position = { line: number; character: number };
type Diagnostic = { code?: string | number; range: { start: Position; end: Position } };

export function inDocument(doc: Text, { range: { start, end } }: Diagnostic) {
  const valid = ({ line, character }: Position) =>
    Number.isInteger(line) && line >= 0 && line < doc.lines &&
    Number.isInteger(character) && character >= 0 && character <= doc.line(line + 1).length;
  return valid(start) && valid(end) &&
    (start.line < end.line || (start.line === end.line && start.character <= end.character));
}

export function visibleDiagnostics(doc: Text, items: Diagnostic[], language?: string) {
  // clangd flags iostream before the learner has typed their first cin or cout.
  const isStarter = language === "cpp" && doc.length === cppStarter.code.length &&
    doc.toString() === cppStarter.code;
  return items.filter(item => inDocument(doc, item) &&
    !(isStarter && item.code === "unused-includes" && item.range.start.line === 0));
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
