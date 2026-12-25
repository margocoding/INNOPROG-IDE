import type { CompletionResult } from "@codemirror/autocomplete";
import { LSPClient, LSPPlugin, serverDiagnostics } from "@codemirror/lsp-client";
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
  return items.filter(item => {
    if (!inDocument(doc, item)) return false;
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

// These optional LSP methods accept null. A timeout should leave local
// completions usable and let CodeMirror dismiss any stale signature.
const hints = new Set(["textDocument/hover", "textDocument/completion", "textDocument/signatureHelp"]);

export class EditorClient extends LSPClient {
  override async request<Params, Result>(method: string, params: Params): Promise<Result> {
    try {
      return await super.request<Params, Result>(method, params);
    } catch (error) {
      if (hints.has(method) && error instanceof Error && error.message === "Request timed out") {
        return null as Result;
      }
      throw error;
    }
  }
}
