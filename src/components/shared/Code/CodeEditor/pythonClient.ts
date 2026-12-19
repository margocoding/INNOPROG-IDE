import { functionReferences } from "./functionReferences";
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
import { Compartment } from "@codemirror/state";
import { keymap, EditorView } from "@codemirror/view";
import { autocompletion } from "@codemirror/autocomplete";
import { learningSource, pythonCallHelp, hasPythonHelp } from "./learning";
import { setDiagnostics } from "@codemirror/lint";
import url from "@typefox/pyright-browser/dist/pyright.worker.js?url";
import files from "virtual:python-stdlib";

export function connect(
  view: EditorView,
  slot: Compartment,
  restricted: boolean,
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
    if (data.result?.signatures?.length) {
      const help = pythonCallHelp(view.state);
      if (help) {
        const [label, ...lines] = help.split("\n");
        data.result = {
          signatures: [{ label, documentation: lines.join("\n") }],
        };
      }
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
    if (active) console.warn("Не удалось запустить Pyright");
  };
  worker.onerror = fail;
  worker.postMessage({ type: "browser/boot", mode: "foreground" });
  client.connect({
    send: (s) => {
      const message = JSON.parse(s);
      // The short Russian card already documents these built-ins.
      if (message.method === "textDocument/hover") {
        const { line, character } = message.params.position;
        const state = view.state;
        const word = state.wordAt(state.doc.line(line + 1).from + character);
        if (word && hasPythonHelp(state.sliceDoc(word.from, word.to))) {
          queueMicrotask(() =>
            handlers.forEach((handle) =>
              handle(
                JSON.stringify({
                  jsonrpc: "2.0",
                  id: message.id,
                  result: null,
                }),
              ),
            ),
          );
          return;
        }
      }
      worker.postMessage(message);
    },
    subscribe: (h) => handlers.add(h),
    unsubscribe: (h) => handlers.delete(h),
  });
  client.initializing
    .then(() => {
      if (!active) return;
      const local = learningSource("py")[0].autocomplete;
      view.dispatch({
        effects: slot.reconfigure([
          client.plugin("file:///project/main.py", "python"),
          functionReferences,
          hoverTooltips(),
          signatureHelp(),
          view.state.readOnly
            ? []
            : autocompletion({
                override: [
                  local,
                  async (ctx) => {
                    const result = await serverCompletionSource(ctx);
                    if (!result) return null;
                    const labels = new Set(
                      (await local(ctx))?.options.map((item) => item.label),
                    );
                    return {
                      ...result,
                      options: result.options.filter(
                        (item) => !labels.has(item.label),
                      ),
                    };
                  },
                ],
              }),
          keymap.of([
            ...(restricted ? [] : renameKeymap),
            ...jumpToDefinitionKeymap,
            ...findReferencesKeymap,
          ]),
        ]),
      });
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
