import { defaultHighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorView } from "@codemirror/view";

export const lightEditorTheme = [
  EditorView.theme({
    "&": { backgroundColor: "#fff", color: "#252136" },
    ".cm-gutters": { backgroundColor: "#f7f5fb", color: "#625a76", borderRight: "1px solid #e4dfec" },
    ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "#f2edfb" },
    ".cm-content": { caretColor: "#252136" },
    ".cm-cursor, .cm-dropCursor": { borderLeftColor: "#252136" },
  }, { dark: false }),
  syntaxHighlighting(defaultHighlightStyle),
];
