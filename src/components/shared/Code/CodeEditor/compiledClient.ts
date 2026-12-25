import { checkedCompletion, checkedDiagnostics, EditorClient } from "./serverResults";
import {
  autocompletion,
  startCompletion,
  type CompletionSource,
} from "@codemirror/autocomplete";
import { setDiagnostics } from "@codemirror/lint";
import {
  hoverTooltips,
  signatureHelp,
  serverCompletionSource,
  renameKeymap,
  jumpToDefinitionKeymap,
  findReferencesKeymap,
} from "@codemirror/lsp-client";
import type { Compartment } from "@codemirror/state";
import { keymap, type EditorView } from "@codemirror/view";
import { learningSource } from "./learning";

const root = "file:///tmp/project";

function sources(language: string): CompletionSource[] {
  const local = learningSource(language)[0].autocomplete;
  const member = /(?:\.|->|::)\w*$/;
  return [
    (ctx) => (language === "cpp" && ctx.matchBefore(member) ? null : local(ctx)),
    async (ctx) => {
      // JDT also advertises space as a trigger. Avoid opening a list after every word.
      if (!ctx.explicit && ctx.matchBefore(/\s$/)) return null;
      try {
        return checkedCompletion(await serverCompletionSource(ctx), ctx.state.doc.length);
      } catch {
        // Cancellation and dropped connections leave the local source available.
        return null;
      }
    },
  ];
}

export function connect(
  view: EditorView,
  slot: Compartment,
  restricted: boolean,
  language: string,
) {
  const uri = root + (language === "cpp" ? "/main.cpp" : "/Main.java");
  let disposed = false;
  let retryAfter = 0;
  let stop: (() => void) | undefined;

  let pending = false;
  async function start() {
    if (pending || disposed || stop || Date.now() < retryAfter) return;
    const initialDoc = view.state.doc;
    const url = new URL("/analysis/" + language, location.href);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    pending = true;
    let socket: WebSocket;
    try {
      const session = await fetch("/analysis/session", {
        headers: { "X-IDE-Analysis": "1" },
        cache: "no-store",
        signal: AbortSignal.timeout(6000),
      });
      if (!session.ok) throw new Error("Analysis unavailable");
      const ticket = await session.text();
      if (disposed) return;
      socket = new WebSocket(url, ticket);
    } catch {
      retryAfter = Date.now() + 5000;
      return;
    } finally {
      pending = false;
    }
    const client = new EditorClient({
      rootUri: root,
      timeout: 45000,
      extensions: [checkedDiagnostics(language)],
    });
    const handlers = new Set<(raw: string) => void>();
    let installed = false;
    const send = (raw: string) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(raw);
    };
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      const result = message.result;
      if (result?.documentChanges) {
        result.changes = {
          [uri]: result.documentChanges
            .filter(
              (edit: { textDocument?: { uri: string } }) =>
                edit.textDocument?.uri === uri,
            )
            .flatMap((edit: { edits: unknown[] }) => edit.edits),
        };
        delete result.documentChanges;
      }
      if (Array.isArray(result?.items)) {
        if (language === "java") {
          // Keep the immediate, editable local shorthand instead of a second JDT snippet.
          result.items = result.items.filter((item: {label: string; kind: number}) =>
            !(item.label === "sout" && item.kind === 15));
        }
        for (const item of result.items) {
          // A task may have an immutable prefix. Don't insert imports into it.
          if (restricted) delete item.additionalTextEdits;
          if (language === "java" && item.label.includes("(")) {
            // JDT repeats the whole signature in detail and includes placeholders in filterText.
            delete item.detail;
            if (item.insertText) item.filterText = item.insertText;
          }
          if (language === "cpp") item.label = item.label.trimStart();
        }
      }
      handlers.forEach((handler) => handler(JSON.stringify(message)));
    };
    const close = () => {
      if (stop !== close) return;
      stop = undefined;
      retryAfter = Date.now() + 5000;
      socket.onopen = socket.onmessage = socket.onclose = null;
      if (installed && view.dom.isConnected) {
        view.dispatch({ effects: slot.reconfigure([]) });
        view.dispatch(setDiagnostics(view.state, []));
      }
      client.disconnect();
      socket.close();
    };
    stop = close;
    socket.onclose = close;
    socket.onopen = () => {
      client.connect({
        send,
        subscribe: (handler) => handlers.add(handler),
        unsubscribe: (handler) => handlers.delete(handler),
      });
      client.initializing
        .then(() => {
          if (stop !== close) return;
          view.dispatch({
            effects: slot.reconfigure([
              client.plugin(uri, language),
              hoverTooltips(),
              signatureHelp(),
              view.state.readOnly
                ? []
                : autocompletion({ override: sources(language) }),
              keymap.of([
                ...(restricted ? [] : renameKeymap),
                ...jumpToDefinitionKeymap,
                ...findReferencesKeymap,
              ]),
            ]),
          });
          installed = true;
          // A student may already have typed a member prefix during JVM startup.
          const { doc, selection, readOnly } = view.state;
          if (
            view.hasFocus &&
            !readOnly &&
            doc !== initialDoc &&
            selection.main.empty &&
            /(?:\.|->|::)\w*$/.test(
              doc.sliceString(
                Math.max(0, selection.main.head - 100),
                selection.main.head,
              ),
            )
          ) {
            startCompletion(view);
          }
        })
        .catch(close);
    };
  }

  // A background room or a closed tab should not hold an idle compiler forever.
  view.dom.addEventListener("focusin", start);
  view.dom.addEventListener("keydown", start);
  if (view.hasFocus || view.state.doc.length) void start();
  return () => {
    disposed = true;
    view.dom.removeEventListener("focusin", start);
    view.dom.removeEventListener("keydown", start);
    stop?.();
  };
}
