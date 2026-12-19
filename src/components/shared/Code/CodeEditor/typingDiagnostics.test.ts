import { EditorState } from "@codemirror/state";
import { diagnosticCount, setDiagnostics } from "@codemirror/lint";
import { remoteDrafts, typingDiagnostics } from "./typingDiagnostics";

function startTyping() {
  const state = EditorState.create({
    doc: "x\n",
    selection: { anchor: 2 },
    extensions: typingDiagnostics,
  });
  return state.update({
    changes: { from: 2, insert: "hey = " },
    selection: { anchor: 8 },
    userEvent: "input.type",
  }).state;
}

const error = {
  from: 8,
  to: 8,
  severity: "error" as const,
  message: "Expected expression",
};

test("keeps other lines visible and restores the draft report on leaving the line", () => {
  let state = startTyping();
  state = state.update(
    setDiagnostics(state, [{ ...error, from: 0, to: 1 }, error]),
  ).state;
  expect(diagnosticCount(state)).toBe(1);
  state = state.update({ selection: { anchor: 5 } }).state;
  expect(diagnosticCount(state)).toBe(1);
  state = state.update({ selection: { anchor: 0 } }).state;
  expect(diagnosticCount(state)).toBe(2);
});

test("never restores a stale report after a correction", () => {
  let state = startTyping();
  state = state.update(setDiagnostics(state, [error])).state;
  state = state.update({
    changes: { from: 8, insert: "1" },
    selection: { anchor: 9 },
    userEvent: "input.type",
  }).state;
  state = state.update({ selection: { anchor: 0 } }).state;
  expect(diagnosticCount(state)).toBe(0);
});

test("shows explicit run errors even with the cursor on the draft", () => {
  let state = startTyping();
  state = state.update(
    setDiagnostics(state, [{ ...error, source: "Запуск" }]),
  ).state;
  expect(diagnosticCount(state)).toBe(1);
});

test("Enter allows the parser to mark the next blank line", () => {
  let state = startTyping();
  state = state.update({
    changes: { from: 8, insert: "\n" },
    selection: { anchor: 9 },
    userEvent: "input",
  }).state;
  state = state.update(
    setDiagnostics(state, [{ ...error, from: 9, to: 9 }]),
  ).state;
  expect(diagnosticCount(state)).toBe(1);
});

test("remote typing hides only the participant's draft and restores the current report", () => {
  let state = startTyping();
  state = state.update(
    setDiagnostics(state, [{ ...error, from: 0, to: 1 }, error]),
  ).state;
  state = state.update({ effects: remoteDrafts.of([1]) }).state;
  expect(diagnosticCount(state)).toBe(0);
  state = state.update({ effects: remoteDrafts.of([]) }).state;
  expect(diagnosticCount(state)).toBe(1);
  state = state.update({ selection: { anchor: 0 } }).state;
  expect(diagnosticCount(state)).toBe(2);
});

test("finishing a remote edit does not revive an error on the corrected line", () => {
  let state = EditorState.create({
    doc: "x\nhey = ",
    extensions: typingDiagnostics,
  });
  state = state.update({ effects: remoteDrafts.of([2]) }).state;
  state = state.update(setDiagnostics(state, [error])).state;
  state = state.update({ changes: { from: 8, insert: "5" } }).state;
  state = state.update({ effects: remoteDrafts.of([]) }).state;
  expect(diagnosticCount(state)).toBe(0);
});

test("an indented draft suppresses the missing body marker but not a name error", () => {
  let state = EditorState.create({
    doc: "if x:\n    ",
    extensions: typingDiagnostics,
  });
  state = state.update({ effects: remoteDrafts.of([2]) }).state;
  state = state.update(
    setDiagnostics(state, [
      { ...error, from: 3, to: 4 },
      { ...error, from: 5, to: 5 },
    ]),
  ).state;
  expect(diagnosticCount(state)).toBe(1);
  state = state.update({ effects: remoteDrafts.of([]) }).state;
  expect(diagnosticCount(state)).toBe(2);
});
