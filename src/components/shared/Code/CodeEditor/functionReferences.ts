import { syntaxTree } from "@codemirror/language";
import { LSPPlugin } from "@codemirror/lsp-client";
import { StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";

type Position = { line: number; character: number };
type Location = { uri: string; range: { start: Position; end: Position } };

const showReferences = StateEffect.define<DecorationSet>();
const references = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    if (tr.docChanged || tr.selection) return Decoration.none;
    return tr.effects.find((e) => e.is(showReferences))?.value ?? value;
  },
  provide: (field) => EditorView.decorations.from(field),
});

async function markFunction(view: EditorView, event: MouseEvent) {
  const { state } = view;
  const plugin = LSPPlugin.get(view);
  if (
    !plugin ||
    !state.selection.main.empty ||
    state.selection.ranges.length !== 1
  )
    return;
  const pos = view.posAtCoords(event, false);
  if (pos == null) return;
  const tree = syntaxTree(state);
  const node = [tree.resolveInner(pos, 1), tree.resolveInner(pos, -1)].find(
    (part) => part.name === "VariableName" || part.name === "PropertyName",
  );
  if (!node) return;
  const parent = node.parent;
  if (
    parent?.name !== "FunctionDefinition" &&
    node.nextSibling?.name !== "ArgList" &&
    !(
      parent?.name === "MemberExpression" &&
      parent.nextSibling?.name === "ArgList"
    )
  )
    return;

  // Resolve the symbol in its scope. Equal spelling alone is insufficient.
  plugin.client.sync();
  const locations = await plugin.client.request<unknown, Location[] | null>(
    "textDocument/references",
    {
      textDocument: { uri: plugin.uri },
      position: plugin.toPosition(node.from),
      context: { includeDeclaration: true },
    },
  );
  if (
    view.state.doc !== state.doc ||
    view.state.selection !== state.selection ||
    LSPPlugin.get(view) !== plugin
  )
    return;
  const mark = Decoration.mark({ class: "ide-function-reference" });
  const ranges = locations
    ?.filter(({ uri }) => uri === plugin.uri)
    .map(({ range }) =>
      mark.range(
        plugin.fromPosition(range.start),
        plugin.fromPosition(range.end),
      ),
    );
  if (ranges && ranges.length > 1) {
    view.dispatch({ effects: showReferences.of(Decoration.set(ranges, true)) });
  }
}

export const functionReferences = [
  references,
  EditorView.domEventHandlers({
    click(event, view) {
      if (
        event.button === 0 &&
        event.detail === 1 &&
        !event.metaKey &&
        !event.ctrlKey
      ) {
        // The worker may stop if the user switches languages during the request.
        void markFunction(view, event).catch(() => {});
      }
    },
  }),
];

// The LSP list focuses itself on mount. Keep its mapped locations and navigation
// handlers, but replace the single virtual file heading with a result count.
export function styleReferenceList(event: FocusEvent) {
  const list = event.target;
  if (
    !(list instanceof HTMLElement) ||
    !list.matches(".cm-lsp-reference-panel")
  )
    return;
  const header = list.querySelector<HTMLElement>(".cm-lsp-reference-file");
  const wrapper = list.parentElement;
  if (!header || !wrapper) return;

  const numbers = list.querySelectorAll<HTMLElement>(".cm-lsp-reference-line");
  const count = document.createElement("span");
  count.textContent = String(numbers.length);
  header.textContent = list.getAttribute("aria-label");
  header.append(count);
  wrapper.prepend(header);
  for (const number of numbers) {
    number.textContent = number.textContent?.trim().replace(/:$/, "") ?? "";
  }

  list.addEventListener("keydown", (e) => {
    if (
      ["ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"].includes(
        e.key,
      )
    ) {
      list
        .querySelector('[aria-selected="true"]')
        ?.scrollIntoView({ block: "nearest" });
    }
  });
}
