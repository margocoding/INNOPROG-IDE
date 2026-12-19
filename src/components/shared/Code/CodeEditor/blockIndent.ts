import { indentService, syntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";

const blocks = new Set([
  "Block", "CompoundStatement", "ClassBody", "InterfaceBody", "EnumBody",
  "ConstructorBody", "SwitchBlock", "SwitchBody", "FieldDeclarationList", "DeclarationList",
]);

const headerTokens = new Set([
  "if", "else", "for", "foreach", "while", "do", "loop", "switch", "select",
  "try", "catch", "finally", "func", "fn", "function",
]);

// A continuation indent is useful for a single unbraced statement, but must
// not become the base of a block. Resolve the actual delimiter, not the
// whitespace before it. lineIndent also respects indentRange's pending edits.
export const blockIndent = indentService.of((context, pos) => {
  if (context.simulatedBreak != null) return;
  const { state } = context;
  const line = state.doc.lineAt(pos);
  const match = /^\s*([{}])/.exec(line.text);
  if (!match) return;
  const at = line.from + match[0].length - 1;
  const tree = syntaxTree(state);
  const token = tree.resolveInner(at, 1);
  if (token.name !== match[1]) return;
  // During error recovery two unfinished headers can be merged into one
  // statement. Use the nearest header token before trusting its outer owner.
  // Looking at tokens, rather than raw text, excludes comments and strings.
  if (token.name === "{" && line.number > 1) {
    const previous = state.doc.line(line.number - 1);
    const start = previous.from + previous.text.search(/\S|$/);
    const first = tree.resolveInner(start, 1);
    if (headerTokens.has(first.name) && first.from === start &&
        !/[;{}]\s*$/.test(previous.text)) return context.lineIndent(start);
  }
  const block = token.parent;
  if (!block || !blocks.has(block.name)) return;
  if (token.name === "}") return context.lineIndent(block.from);

  // A standalone scope in another block has no header of its own.
  const owner = block.parent;
  if (!owner || owner.type.isTop || blocks.has(owner.name) || owner.from >= line.from) return;
  const header = block.prevSibling?.name === "else" ? block.prevSibling : owner;
  return context.lineIndent(header.from);
});

// Go requests automatic indentation only on a closing brace by default.
export const goOpeningBrace = EditorState.languageData.of(() => [
  { indentOnInput: /^\s*\{$/ },
]);
