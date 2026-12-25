import { signatureHelp } from "@codemirror/lsp-client";
import { EditorView } from "@codemirror/view";
import { EditorClient } from "./serverResults";

test("slow hints return no result and the next request can still succeed", async () => {
  jest.useFakeTimers();
  const client = new EditorClient({ rootUri: "file:///test", timeout: 100 });
  let receive: (message: string) => void;
  let reply = false;
  const methods: string[] = [];
  client.connect({
    subscribe: handler => { receive = handler; },
    unsubscribe: () => {},
    send: raw => {
      const { id, method } = JSON.parse(raw);
      methods.push(method);
      if (method === "initialize" || reply) {
        const result = method === "initialize" ? {
          capabilities: { signatureHelpProvider: { triggerCharacters: ["("] } },
        } : { contents: "ok" };
        receive(JSON.stringify({ jsonrpc: "2.0", id, result }));
      }
    },
  });
  try {
    await client.initializing;
    const view = new EditorView({
      extensions: [client.plugin("file:///test/main.cpp", "cpp"), signatureHelp()],
    });
    try {
      view.dispatch({ changes: { from: 0, insert: "f(" }, userEvent: "input.type" });
      await Promise.resolve();
      expect(methods).toContain("textDocument/signatureHelp");
      await jest.advanceTimersByTimeAsync(100);
      view.dispatch({ changes: { from: 2, insert: "1)" }, userEvent: "input.type" });
      expect(view.state.doc.toString()).toBe("f(1)");
    } finally {
      view.destroy();
    }
    for (const kind of ["hover", "completion", "signatureHelp"]) {
      const pending = client.request("textDocument/" + kind, {});
      await Promise.resolve();
      jest.advanceTimersByTime(100);
      await expect(pending).resolves.toBeNull();
    }
    const rename = client.request("textDocument/rename", {});
    await Promise.resolve();
    jest.advanceTimersByTime(100);
    await expect(rename).rejects.toThrow("Request timed out");
    reply = true;
    await expect(client.request("textDocument/hover", {})).resolves.toEqual({ contents: "ok" });
  } finally {
    client.disconnect();
    jest.useRealTimers();
  }
});
