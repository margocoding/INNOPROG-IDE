import {
  LSPClient,
  serverDiagnostics,
  hoverTooltips,
  signatureHelp,
  serverCompletionSource,
  renameKeymap,
  jumpToDefinitionKeymap,
  findReferencesKeymap,
} from "@codemirror/lsp-client";
import { EditorState, Compartment } from "@codemirror/state";
import { keymap, EditorView } from "@codemirror/view";
import { setDiagnostics } from "@codemirror/lint";
import url from "@typefox/pyright-browser/dist/pyright.worker.js?url";
import files from "virtual:python-stdlib";

export function connect(
  view: EditorView,
  slot: Compartment,
  report: (s: string) => void,
) {
  const worker = new Worker(url);
  const handlers = new Set<(s: string) => void>();
  const client = new LSPClient({
    rootUri: "file:///project",
    initializationOptions: { files },
    extensions: [serverDiagnostics()],
  });
  let active = true;
  worker.onmessage = ({ data }) => {
    if (data.method && data.id != null) {
      worker.postMessage({
        jsonrpc: "2.0",
        id: data.id,
        result:
          data.method === "workspace/configuration"
            ? data.params.items.map(() => ({}))
            : null,
      });
      return;
    }
    // Pyright emits TextDocumentEdit[], while CodeMirror rename consumes changes.
    const edits = data.result?.documentChanges;
    if (Array.isArray(edits) && !data.result.changes) {
      data.result.changes = Object.fromEntries(
        edits
          .filter(
            (edit) => edit.textDocument?.uri === "file:///project/main.py",
          )
          .map((edit) => [edit.textDocument.uri, edit.edits]),
      );
    }
    handlers.forEach((handle) => handle(JSON.stringify(data)));
  };
  const fail = () => {
    if (active) report("Не удалось запустить анализ");
  };
  worker.onerror = fail;
  worker.postMessage({ type: "browser/boot", mode: "foreground" });
  client.connect({
    send: (s) => worker.postMessage(JSON.parse(s)),
    subscribe: (h) => handlers.add(h),
    unsubscribe: (h) => handlers.delete(h),
  });
  client.initializing
    .then(() => {
      if (!active) return;
      view.dispatch({
        effects: slot.reconfigure([
          client.plugin("file:///project/main.py", "python"),
          hoverTooltips(),
          signatureHelp(),
          EditorState.languageData.of(() => [
            { autocomplete: serverCompletionSource },
          ]),
          keymap.of([
            ...renameKeymap,
            ...jumpToDefinitionKeymap,
            ...findReferencesKeymap,
          ]),
        ]),
      });
      report("Готово");
    })
    .catch(fail);
  return () => {
    active = false;
    if (view.dom.isConnected) {
      view.dispatch({ effects: slot.reconfigure([]) });
      view.dispatch(setDiagnostics(view.state, []));
    }
    client.disconnect();
    worker.terminate();
  };
}
