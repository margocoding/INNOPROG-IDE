import {
  EditorState,
  StateEffect,
  StateField,
  type Transaction,
} from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import {
  forEachDiagnostic,
  linter,
  lintGutter,
  setDiagnosticsEffect,
  type Diagnostic,
} from "@codemirror/lint";

const finish = StateEffect.define<null>();

function editing(tr: Transaction) {
  if (tr.effects.some((e) => e.is(finish))) return false;
  const previous = tr.startState;
  if (!tr.docChanged) {
    return (
      previous.field(draft) !== null &&
      previous.doc.lineAt(previous.selection.main.head).number ===
        previous.doc.lineAt(tr.newSelection.main.head).number
    );
  }
  if (!tr.isUserEvent("input") && !tr.isUserEvent("delete")) return false;
  const line = tr.newDoc.lineAt(tr.newSelection.main.head);
  // Pyright can anchor an incomplete expression at the next blank line.
  if (!line.text.trim() && tr.newDoc.lines > previous.doc.lines) return false;
  let touched = false;
  tr.changes.iterChangedRanges((_, __, from, to) => {
    if (from <= line.to && to >= line.from) touched = true;
  });
  return touched;
}

// Keep the latest report for this document so moving off the line can
// reveal it immediately, even when the language server sends no new report.
const draft: StateField<readonly Diagnostic[] | null> = StateField.define<
  readonly Diagnostic[] | null
>({
  create: () => null,
  update(value, tr) {
    if (!editing(tr)) return null;
    if (tr.docChanged) value = [];
    for (const effect of tr.effects) {
      if (effect.is(setDiagnosticsEffect)) value = effect.value;
    }
    return value;
  },
});

function markerFilter(items: readonly Diagnostic[], state: EditorState) {
  if (state.field(draft) === null) return items.slice();
  const line = state.doc.lineAt(state.selection.main.head);
  return items.filter(
    (d) => d.source === "Запуск" || d.from > line.to || d.to < line.from,
  );
}

export const typingDiagnostics = [
  draft,
  linter(null, { markerFilter }),
  lintGutter({ markerFilter }),
  EditorView.focusChangeEffect.of((state, focused) =>
    !focused && state.field(draft) !== null ? finish.of(null) : null,
  ),
  EditorState.transactionExtender.of((tr) => {
    const report = tr.startState.field(draft);
    if (tr.effects.some((e) => e.is(setDiagnosticsEffect))) return null;
    if (!tr.docChanged) {
      return report?.length && !editing(tr)
        ? { effects: setDiagnosticsEffect.of(report) }
        : null;
    }
    if (!editing(tr)) return null;
    // Remove stale markers immediately when editing a previously flagged line.
    const line = tr.newDoc.lineAt(tr.newSelection.main.head);
    const keep: Diagnostic[] = [];
    let removed = false;
    forEachDiagnostic(tr.startState, (item, from, to) => {
      from = tr.changes.mapPos(from, 1);
      to = Math.max(from, tr.changes.mapPos(to, -1));
      if (from <= line.to && to >= line.from) removed = true;
      else keep.push({ ...item, from, to });
    });
    return removed ? { effects: setDiagnosticsEffect.of(keep) } : null;
  }),
];
