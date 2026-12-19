import {
  acceptCompletion,
  autocompletion,
  closeCompletion,
  completionKeymap,
  hasNextSnippetField,
  nextSnippetField,
} from "@codemirror/autocomplete";
import { Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";

// Finish at the snippet's own final stop, including indentation and braces.
// A plain completion has no fields and leaves the cursor after the word.
export function finishCompletion(view: EditorView) {
  if (view.state.readOnly || view.composing) return false;
  const accepted = acceptCompletion(view);
  if (!hasNextSnippetField(view.state)) return accepted;
  closeCompletion(view);
  while (hasNextSnippetField(view.state)) {
    const before = view.state;
    if (!nextSnippetField(view) || before === view.state) break;
  }
  return true;
}

function completeOrAdvance(view: EditorView) {
  if (view.state.readOnly || view.composing) return false;
  if (!hasNextSnippetField(view.state)) return acceptCompletion(view);
  closeCompletion(view);
  return nextSnippetField(view);
}

export const editorCompletion = [
  autocompletion({
    activateOnTyping: true,
    // Accept the highlighted option even on the first frame.
    interactionDelay: 0,
    maxRenderedOptions: 40,
    defaultKeymap: false,
  }),
  Prec.highest(
    keymap.of([
      { key: "Enter", run: finishCompletion },
      { key: "Tab", run: completeOrAdvance },
      ...completionKeymap.filter((binding) => binding.key !== "Enter"),
    ]),
  ),
];
