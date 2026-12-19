import { EditorState } from "@codemirror/state";
import { breakpoints, debugTools, flip, readEvents } from "./debugger";
import { EditorView } from "@codemirror/view";

const doc = EditorState.create({ doc: "a=1\nprint(a)" }).doc;
test("debug events tolerate incomplete frames and ignore malformed positions", () => {
  const data = readEvents(
    'xyz{"output":"42"}\r\nxyz{"line":3,"stack":[],"variables":[]}\nxyz{"line":2,"stack":["f"],"variables":[["a","1"]]}\nxyz{"line":',
    "xyz",
    doc,
  );
  expect(data.output).toBe("42");
  expect(data.pause?.line).toBe(2);
  expect(data.sequence).toBe(1);
});
test("breakpoints follow line inserts and can be removed", () => {
  const view = new EditorView({
    state: EditorState.create({ doc, extensions: debugTools }),
  });
  try {
    flip(view, 2);
    view.dispatch({ changes: { from: 0, insert: "\n" } });
    expect(view.state.field(breakpoints)).toEqual([3]);
    flip(view, 3);
    expect(view.state.field(breakpoints)).toEqual([]);
  } finally {
    view.destroy();
  }
});

test("nested previews accept containers and reject invalid children", () => {
  const read = (variables: unknown) =>
    readEvents(
      "frame" + JSON.stringify({ line: 1, stack: ["f"], variables }),
      "frame",
      doc,
    ).pause;
  const items = [
    ["team", "dict (1)", [["scores", "list (1)", [["[0]", "3"]]]]],
  ];
  expect(read(items)?.variables).toEqual(items);
  expect(read([["team", "dict (1)", [false]]])).toBeUndefined();
});
