import { completionStatus, hasNextSnippetField, snippet, startCompletion } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { learning } from "./learning";
import { waitFor } from "@testing-library/react";
import { editorCompletion } from "./completionKeys";

function editor(language = "py") {
  const view = new EditorView({
    extensions: [editorCompletion, learning(language, false, true), EditorState.allowMultipleSelections.of(true)],
  });
  const press = (key: string) =>
    runScopeHandlers(view, new KeyboardEvent("keydown", { key }), "editor");
  return { view, press };
}

test("Enter finishes a template without deleting linked fields or eating the next newline", () => {
  const { view, press } = editor();
  try {
    snippet("for (${i}; ${i} < ${n}; ++${i}) {\n\t${}\n}")(view, null, 0, 0);
    expect(press("Enter")).toBe(true);
    expect(view.state.doc.line(1).text).toBe("for (i; i < n; ++i) {");
    expect(view.state.selection.main.head).toBe(view.state.doc.line(2).to);
    expect(hasNextSnippetField(view.state)).toBe(false);
    expect(press("Enter")).toBe(false);
  } finally {
    view.destroy();
  }
});

test("Tab visits the next field and Enter keeps edited values", () => {
  const { view, press } = editor();
  try {
    snippet("for ${i} in range(${n}):\n\t${}")(view, null, 0, 0);
    view.dispatch(view.state.replaceSelection("index"));
    expect(press("Tab")).toBe(true);
    const { from, to } = view.state.selection.main;
    expect(view.state.sliceDoc(from, to)).toBe("n");
    view.dispatch(view.state.replaceSelection("10"));
    expect(press("Enter")).toBe(true);
    expect(view.state.doc.line(1).text).toBe("for index in range(10):");
    expect(view.state.selection.main.head).toBe(view.state.doc.length);
  } finally {
    view.destroy();
  }
});

test.each(["Enter", "Tab"])("%s accepts the first visible suggestion immediately", async (key) => {
  const { view, press } = editor();
  const clock = jest.spyOn(Date, "now").mockReturnValue(Date.now());
  try {
    view.dispatch(view.state.replaceSelection("for"));
    startCompletion(view);
    await waitFor(() => expect(completionStatus(view.state)).toBe("active"));
    expect(press(key)).toBe(true);
    expect(view.state.doc.line(1).text).toBe("for i in range(n):");
    expect(hasNextSnippetField(view.state)).toBe(key === "Tab");
    if (key === "Enter") expect(view.state.selection.main.head).toBe(view.state.doc.length);
  } finally {
    clock.mockRestore();
    view.destroy();
  }
});

test.each([
  ["println", "", 'System.out.println("Hi");'],
  ["sout", ";", 'System.out.println("Hi");'],
  ["System.out.pri", "", 'System.out.println("Hi");'],
  ["System.err.println", "", 'System.err.println("Hi");'],
  ["print", "", 'System.out.print("Hi");'],
])("Java completes %s without waiting for a server", async (prefix, suffix, expected) => {
  const {view, press} = editor("java");
  try {
    view.dispatch({changes: {from: 0, insert: prefix + suffix}, selection: {anchor: prefix.length}});
    startCompletion(view);
    await waitFor(() => expect(completionStatus(view.state)).toBe("active"));
    expect(press("Enter")).toBe(true);
    view.dispatch(view.state.replaceSelection('"Hi"'));
    expect(view.state.doc.toString()).toBe(expected);
  } finally {
    view.destroy();
  }
});
