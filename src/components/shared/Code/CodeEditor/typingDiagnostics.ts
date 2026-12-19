import {
  EditorState,
  StateEffect,
  StateField,
  type Transaction,
  type Text,
} from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import {
  linter,
  lintGutter,
  setDiagnosticsEffect,
  type Diagnostic,
} from "@codemirror/lint";

const finish = StateEffect.define<null>();
export const remoteDrafts = StateEffect.define<readonly number[]>();

function editing(tr: Transaction, active: boolean): boolean {
  if (tr.effects.some((e) => e.is(finish))) return false;
  const previous = tr.startState;
  const line = tr.newDoc.lineAt(tr.newSelection.main.head);
  if (!tr.docChanged) {
    return (
      active &&
      previous.doc.lineAt(previous.selection.main.head).number === line.number
    );
  }
  if (!tr.isUserEvent("input") && !tr.isUserEvent("delete")) {
    // An edit by a peer must not finish our own line.
    return (
      active &&
      !tr.selection &&
      !tr.isUserEvent("undo") &&
      !tr.isUserEvent("redo")
    );
  }
  if (
    !line.text.trim() &&
    tr.newDoc.lines > previous.doc.lines &&
    !continuesBlock(tr.newDoc, line.number)
  )
    return false;
  let touched = false;
  tr.changes.iterChangedRanges((_, __, from, to) => {
    if (from <= line.to && to >= line.from) touched = true;
  });
  return touched;
}

function continuesBlock(doc: Text, number: number) {
  if (number < 2) return false;
  const header = doc.line(number - 1).text;
  return (
    /:\s*(?:#.*)?$/.test(header) &&
    /^\s*/.exec(doc.line(number).text)![0].length >
      /^\s*/.exec(header)![0].length
  );
}

type Drafts = {
  local: boolean;
  remote: readonly number[];
  report: readonly Diagnostic[];
};

const drafts = StateField.define<Drafts>({
  create: () => ({ local: false, remote: [], report: [] }),
  update(value, tr) {
    let { remote, report } = value;
    if (tr.docChanged) report = [];
    for (const effect of tr.effects) {
      if (effect.is(setDiagnosticsEffect)) report = effect.value;
      if (effect.is(remoteDrafts)) remote = effect.value;
    }
    return { local: editing(tr, value.local), remote, report };
  },
});

export function localDraft(state: EditorState) {
  return state.field(drafts, false)?.local ?? false;
}

function markerFilter(items: readonly Diagnostic[], state: EditorState) {
  const { local, remote } = state.field(drafts);
  const lines = new Set(remote);
  if (local) lines.add(state.doc.lineAt(state.selection.main.head).number);
  const headers = new Set<number>();
  for (const n of lines) {
    if (n <= state.doc.lines && continuesBlock(state.doc, n))
      headers.add(n - 1);
  }
  return items.filter((d) => {
    if (d.source === "Запуск") return true;
    const line = state.doc.lineAt(d.from);
    if (lines.has(line.number)) return false;
    // Pyright marks the colon while the indented body is still empty.
    return (
      !headers.has(line.number) ||
      d.from < line.from + line.text.lastIndexOf(":")
    );
  });
}

export const typingDiagnostics = [
  drafts,
  linter(null, { markerFilter }),
  lintGutter({ markerFilter }),
  EditorView.focusChangeEffect.of((state, focused) =>
    !focused && localDraft(state) ? finish.of(null) : null,
  ),
  EditorState.transactionExtender.of((tr) => {
    const { report, local, remote } = tr.startState.field(drafts);
    if (!report.length || tr.effects.some((e) => e.is(setDiagnosticsEffect)))
      return null;
    if (!tr.docChanged) {
      const peers = tr.effects.find((e) => e.is(remoteDrafts))?.value;
      const changed =
        peers &&
        (peers.length !== remote.length ||
          peers.some((n, i) => n !== remote[i]));
      return changed || local !== editing(tr, local)
        ? { effects: setDiagnosticsEffect.of(report) }
        : null;
    }
    // Discard stale errors on changed lines immediately, on every screen.
    const keep: Diagnostic[] = [];
    for (const item of report) {
      const line = tr.startState.doc.lineAt(item.from);
      if (tr.changes.touchesRange(line.from, Math.max(line.to, item.to)))
        continue;
      const from = tr.changes.mapPos(item.from, 1);
      const to = Math.max(from, tr.changes.mapPos(item.to, -1));
      keep.push({ ...item, from, to });
    }
    return { effects: setDiagnosticsEffect.of(keep) };
  }),
];
