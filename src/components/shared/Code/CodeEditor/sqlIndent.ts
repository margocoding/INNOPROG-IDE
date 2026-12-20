import { indentService, syntaxTree, type IndentContext } from "@codemirror/language";
import { EditorState } from "@codemirror/state";

const clauses = /SELECT|FROM|WHERE|GROUP|HAVING|ORDER|LIMIT|OFFSET|WINDOW|WITH|UNION|EXCEPT|INTERSECT|RETURNING|VALUES|SET|UPDATE|INSERT|DELETE|REPLACE|JOIN|LEFT|RIGHT|FULL|INNER|CROSS|NATURAL/;
const clause = new RegExp("^(" + clauses.source + ")$");
const continuation = /^(DISTINCT|BY|ALL|AS|AND|OR|IN|LIKE|BETWEEN|IS|NOT|OVER|PARTITION|FILTER)$/;
const controls = /ON|USING|WHEN|THEN|ELSE|END|AND|OR|CASE|PARTITION/;
const input = new RegExp('^\\s*(?:' + clauses.source + '|' + controls.source + '|\\))$', 'i');

type Scope = { kind: "query" | "paren" | "case"; base: number; next: number; body: number; clause: string };
function scope(kind: Scope["kind"], base: number): Scope {
  return { kind, base, next: base, body: base, clause: "" };
}

// indentRange shares a context across successive lines. Resume at the last
// line so formatting a long SELECT does not rescan the entire prefix per row.
const scans = new WeakMap<IndentContext, {
  statement: number; from: number; current: Scope; stack: Scope[];
}>();

// The SQLite grammar groups parentheses but leaves CASE and query clauses flat.
// Only inspect parser tokens in the current statement. A quoted "END", a comma
// inside a string, and a commented-out FROM must never change the stack.
export const sqlIndent = [
  EditorState.languageData.of(() => [{ indentOnInput: input }]),
  indentService.of((context, pos) => {
    const { state, unit } = context;
    const tree = syntaxTree(state);
    if (tree.length < pos) return;
    const line = context.lineAt(pos);
    const start = line.from;
    const inside = tree.resolveInner(start, 1);
    if (inside.from < start && /String|Comment|QuotedIdentifier/.test(inside.name)) return null;
    const first = line.text.trimStart().match(/^[a-z_]+|^\)/i)?.[0].toUpperCase() || "";
    let stmt = tree.topNode.childBefore(start);
    while (stmt && /Comment/.test(stmt.name)) stmt = stmt.prevSibling;
    if (!stmt) return 0;
    const previous = scans.get(context);
    const scan = previous && previous.statement === stmt.from && previous.from <= start
      ? previous
      : { statement: stmt.from, from: stmt.from, current: scope("query", 0), stack: [] as Scope[] };
    const { stack } = scan;
    let current = scan.current;
    let level = 0, lineEnd = -1;
    function indent(word: string) {
      const { base, next, body, kind } = current;
      if (word === ")" && kind === "paren") return base - unit;
      if (kind === "case") {
        if (word === "END") return base;
        if (/^(WHEN|THEN|ELSE)$/.test(word)) return base + unit;
      }
      if (clause.test(word)) return base;
      if (/^(ON|USING)$/.test(word)) return base + unit;
      if (/^(AND|OR)$/.test(word)) return body;
      return next;
    }
    tree.iterate({
      from: scan.from, to: start,
      enter(node) {
        if (node.from >= start || node.type.isError || /Comment/.test(node.name)) return false;
        if (node.node.firstChild) return;
        if (node.from < scan.from) return;
        const word = /^(Keyword|Identifier|Operator|Punctuation|[();])$/.test(node.name)
          ? state.sliceDoc(node.from, Math.min(node.to, start)).toUpperCase() : "";
        if (node.from > lineEnd) {
          lineEnd = state.doc.lineAt(node.from).to;
          level = indent(word);
        }
        if (word === ";") {
          stack.length = 0;
          current = scope("query", 0);
        } else if (word === "(" || word === "CASE") {
          stack.push(current);
          if (word === "(") current = scope("paren", level + unit);
          else {
            current = scope("case", Math.max(level, current.body));
            current.next = current.body = current.base + unit;
          }
        } else if ((word === ")" && current.kind === "paren") || (word === "END" && current.kind === "case")) {
          current = stack.pop()!;
          current.next = current.kind === "case" ? current.base + unit : current.base;
        } else if (current.kind === "case") {
          current.next = current.base + (/^(THEN|ELSE|WHEN)$/.test(word) ? 2 : 1) * unit;
        } else if (clause.test(word) || word === "ON" || word === "USING") {
          const noCondition = word === "JOIN" && /^(CROSS|NATURAL)$/.test(current.clause);
          current.clause = noCondition ? "FROM" : word;
          const setOp = /^(UNION|INTERSECT|EXCEPT)$/.test(word);
          current.body = current.base + (setOp ? 0 : /^(ON|USING)$/.test(word) ? 2 : 1) * unit;
          current.next = current.body;
        } else if (word === "," && current.clause === "WITH") {
          current.next = current.base;
        } else if (word === "," || continuation.test(word) || (node.name === "Operator" && word !== "*")) {
          current.next = current.body;
        } else {
          current.next = current.clause === "JOIN" ? current.body : current.base;
        }
      },
    });
    scan.current = current;
    scan.from = start;
    scans.set(context, scan);
    return indent(first);
  }),
];
