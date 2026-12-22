import { cppStarter } from "./compiledStarters";
import { ChangeSet, Text } from "@codemirror/state";
import type { CompletionResult } from "@codemirror/autocomplete";
import { checkedCompletion, inDocument, visibleDiagnostics } from "./serverResults";

test("discard a replayed change while mapping imports by original index", () => {
  const change = ChangeSet.of({from: 1, insert: "y"}, 1);
  const map = jest.fn((current: CompletionResult) => ({
    ...current,
    options: [current.options[0], {...current.options[1], apply: "import sys"}],
  }));
  const result = checkedCompletion({
    from: 0, options: [{label:"local"}, {label:"sys"}], map,
  }, 1, new Set(["local"]))!;
  expect(result.map!(result, change)?.options).toEqual([{label:"sys", apply:"import sys"}]);
  expect(result.map!(result, change)).toBeNull();
  expect(map).toHaveBeenCalledTimes(1);
});

test("reject an incompatible document length before composing changes", () => {
  const map = jest.fn();
  const result = checkedCompletion({from: 0, options: [], map}, 2)!;
  expect(result.map!(result, ChangeSet.of({from: 0, insert: "x"}, 1))).toBeNull();
  expect(map).not.toHaveBeenCalled();
});

test("diagnostics must use ordered positions in the synchronized UTF-16 text", () => {
  const doc = Text.of(["a", "😀"]);
  const start = {line: 1, character: 0};
  const valid = (line: number, character: number) =>
    inDocument(doc, {range: {start, end: {line, character}}});
  expect(valid(1, 2)).toBe(true);
  expect(valid(1, 3)).toBe(false);
  expect(valid(2, 0)).toBe(false);
  expect(valid(0, 1)).toBe(false);
});

test("publish valid diagnostics alongside an obsolete line without throwing", () => {
  const { EditorState } = require("@codemirror/state");
  const { LSPPlugin } = require("@codemirror/lsp-client");
  const { checkedDiagnostics } = require("./serverResults");
  const state = EditorState.create({doc: "abc"});
  const view = {state, dispatch: jest.fn()};
  const file = {version: 2, getView: () => view};
  const client = {workspace: {getFile: () => file}};
  const plugin = jest.spyOn(LSPPlugin, "get").mockReturnValue({
    syncedDoc: state.doc,
    unsyncedChanges: ChangeSet.empty(3),
    fromPosition: ({line, character}: {line: number; character: number}) =>
      state.doc.line(line + 1).from + character,
  });
  try {
    const publish = checkedDiagnostics().notificationHandlers["textDocument/publishDiagnostics"];
    const diagnostic = (line: number) => ({
      range: {start: {line, character: 0}, end: {line, character: 1}}, message: "test",
    });
    const params = {uri: "file:///test", version: 2, diagnostics: [diagnostic(3), diagnostic(0)]};
    expect(publish(client, {...params, version: 1})).toBe(false);
    expect(publish(client, params)).toBe(true);
    expect(view.dispatch).toHaveBeenCalledTimes(1);
  } finally {
    plugin.mockRestore();
  }
});

test("C++ skips the unused iostream warning before and after editing the starter", () => {
  const doc = Text.of(cppStarter.code.split("\n"));
  const range = {start: {line: 0, character: 0}, end: {line: 0, character: 1}};
  const unused = {range, code: "unused-includes"};
  const error = {range, code: "pp_file_not_found"};
  expect(visibleDiagnostics(doc, [unused, error], "cpp")).toEqual([error]);
  expect(visibleDiagnostics(doc, [unused], "java")).toEqual([unused]);
  const edited = Text.of(cppStarter.code.replace("return 0", "return 1").split("\n"));
  expect(visibleDiagnostics(edited, [unused], "cpp")).toEqual([]);
});

test.each(["#include <iostream>", '  # include "iostream"', "#include<iostream> // IO"])(
  "only hides the unused header on the matching line for %s", include => {
    const doc = Text.of(["#include <vector> // <iostream>", include, "#include <iostream.h>", "int main() {}"]);
    const unused = (line: number) => ({
      code: "unused-includes",
      range: {start: {line, character: 0}, end: {line, character: 1}},
    });
    expect(visibleDiagnostics(doc, [unused(0), unused(1), unused(2)], "cpp"))
      .toEqual([unused(0), unused(2)]);
  },
);

test.each([
  ["answer = max(frequency, key=frequency.get)", "Unknown", false],
  ["min(счёт,\n key = счёт.get,\n)", "int", false],
  ["sorted(d, key=d.get)", "str", false],
  ["max(other, key=d.get)", "int", true],
  ["max(d, key=d.get)", "dict[str, int]", true],
  ["max(d, key=d.get)", "int | None", true],
  ["max(d, key=d.get())", "int", true],
  ["custom.max(d, key=d.get)", "int", true],
] as const)("Python key diagnostics for %s (%s)", (source, value, keep) => {
  const doc = Text.of(source.split("\n"));
  const line = doc.lineAt(source.indexOf(".get"));
  const start = line.text.lastIndexOf("=") + 1;
  const diagnostic = {
    source: "Pyright", code: "reportGeneralTypeIssues",
    message: `Argument of type "Overload[(__key: Unknown, /) -> (${value} | None), (__key: Unknown, __default: Unknown | _T@get, /) -> (Unknown | _T@get)]" cannot be assigned to parameter "key" of type "(_T@max) -> SupportsRichComparison" in function "${source.match(/(min|max|sorted)/)![0]}"`,
    range: {
      start: {line: line.number - 1, character: start + line.text.slice(start).search(/\S/)},
      end: {line: line.number - 1, character: line.text.indexOf(".get") + 4},
    },
  };
  const unrelated = {...diagnostic, message: "Other type error"};
  expect(visibleDiagnostics(doc, [diagnostic, unrelated], "python"))
    .toEqual(keep ? [diagnostic, unrelated] : [unrelated]);
});
