import { defaultHighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorView } from "@codemirror/view";

export const lightEditorTheme = [
  EditorView.theme({
    "&": { backgroundColor: "#fff", color: "#252136" },
    ".cm-gutters": { backgroundColor: "#f7f5fb", color: "#625a76", borderRight: "1px solid #e4dfec" },
    ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "#9c78ff20" },
    "&.cm-focused .cm-selectionBackground, .cm-selectionBackground": { backgroundColor: "#9c78ff55" },
    ".cm-content": { caretColor: "#252136" },
    ".cm-cursor, .cm-dropCursor": { borderLeftColor: "#252136" },
  }, { dark: false }),
  syntaxHighlighting(defaultHighlightStyle),
];
