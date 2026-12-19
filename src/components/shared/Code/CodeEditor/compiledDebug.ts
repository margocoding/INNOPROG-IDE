import { language } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import type { SyntaxNode } from "@lezer/common";
import { cppRuntime, javaRuntime } from "./debugRuntime";

type Scope = Map<string, boolean | "input">;
function children(node: SyntaxNode) {
  const result: SyntaxNode[] = [];
  for (let c = node.firstChild; c; c = c.nextSibling) result.push(c);
  return result;
}

// Add probes at statement boundaries only, never inside strings, expressions or
// loop headers. Insertions contain no newlines so user line numbers stay stable.
export function compiledDebug(
  state: EditorState,
  lang: string,
  marker: string,
  points: number[],
) {
  const cpp = lang === "cpp";
  const code = state.doc.toString();
  const parser = state.facet(language)?.parser;
  if (!parser || !["cpp", "java"].includes(lang))
    throw Error("Язык ещё загружается. Попробуйте снова");
  const tree = parser.parse(code);
  const id = marker.replace(/-/g, "").slice(0, 12);
  const ref = id + (cpp ? "::" : ".");
  const block = cpp ? "CompoundStatement" : "Block";
  const decl = cpp ? "Declaration" : "LocalVariableDeclaration";
  const changes = new Map<number, string>();
  const locations = new Set<number>();
  const text = (n: SyntaxNode) => code.slice(n.from, n.to);
  let size = code.length;
  function insert(pos: number, value: string) {
    size += value.length;
    if (size > 131072)
      throw Error(
        "Слишком большой фрагмент для отладки. Попробуйте сократить программу",
      );
    changes.set(pos, (changes.get(pos) || "") + value);
  }
  function bind(scope: Scope, node: SyntaxNode | null, initialized = true) {
    if (node && /^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(text(node)))
      scope.set(text(node), initialized);
  }
  function declare(n: SyntaxNode, scope: Scope) {
    for (const c of children(n)) {
      if (c.name === "VariableDeclarator")
        bind(scope, c.getChild("Definition"), !!c.getChild("AssignOp"));
      if (c.name === "InitDeclarator")
        bind(
          scope,
          c.getChild("Identifier") ||
            c.getChild("ArrayDeclarator")?.getChild("Identifier") ||
            null,
        );
      if (c.name === "Identifier") bind(scope, c, false);
    }
  }
  function probe(n: SyntaxNode, scope: Scope) {
    const line = state.doc.lineAt(n.from).number;
    locations.add(line);
    const vars = Array.from(scope)
      .filter(([, ok]) => ok)
      .slice(-24)
      .map(
        ([v, ok]) =>
          (ok === "input"
            ? "!std::cin ? " + ref + 'item("' + v + '",std::string("?")) : '
            : "") +
          ref +
          'item("' +
          v +
          '",' +
          v +
          ")",
      );
    const args = cpp
      ? ",{" + vars.join(",") + "}"
      : vars.length
        ? "," + vars.join(",")
        : "";
    insert(n.from, `if(${ref}stop(${line}))${ref}pause(${line}${args});`);
  }
  function walk(n: SyntaxNode, scope: Scope) {
    if (n.name === block) {
      const local = new Map(scope);
      for (const child of children(n)) walk(child, local);
      return;
    }
    if (
      !/^(ExpressionStatement|ReturnStatement|ThrowStatement|BreakStatement|ContinueStatement|IfStatement|WhileStatement|DoStatement|ForStatement|EnhancedForStatement|ForRangeLoop|SwitchStatement|TryStatement)$/.test(
        n.name,
      ) &&
      n.name !== decl
    )
      return;
    probe(n, scope);
    if (n.name === decl) return declare(n, scope);
    if (n.name === "ExpressionStatement") {
      if (cpp && /sync_with_stdio\s*\(/.test(text(n)))
        insert(n.to, ref + "attach();");
      const lhs = text(n).match(/^([\w$]+)\s*=(?!=)/)?.[1];
      if (lhs && scope.has(lhs)) scope.set(lhs, true);
      if (cpp && /^(?:std::)?cin\s*>>/.test(text(n))) {
        for (const m of Array.from(
          text(n).matchAll(/>>\s*(\w+)\s*(?=>>|;)/g),
        )) {
          if (scope.get(m[1]) === false) scope.set(m[1], "input");
        }
      }
      return;
    }
    const inner = new Map(scope);
    const spec = n.getChild("ForSpec") || n;
    const init = spec.getChild(decl);
    if (init) declare(init, inner);
    if (n.name === "EnhancedForStatement")
      bind(inner, spec.getChild("Definition"));
    if (n.name === "ForRangeLoop") bind(inner, n.getChild("Identifier"));
    for (const child of children(n)) {
      if (child.name === block) walk(child, inner);
      else if (
        /Statement$/.test(child.name) &&
        child.name !== "EmptyStatement"
      ) {
        insert(child.from, "{");
        walk(child, new Map(inner));
        insert(child.to, "}");
      }
    }
  }
  tree.iterate({
    enter(cursor) {
      if (cursor.name !== (cpp ? "FunctionDefinition" : "MethodDeclaration"))
        return;
      const fn = cursor.node,
        body = fn.getChild(block);
      if (
        !body ||
        body.lastChild?.name !== "}" ||
        /\b(constexpr|consteval)\b/.test(code.slice(fn.from, body.from))
      )
        return false;
      const signature = cpp ? fn.getChild("FunctionDeclarator") : fn;
      const name = signature?.getChild(cpp ? "Identifier" : "Definition");
      if (!name) return false;
      const scope: Scope = new Map();
      const params = signature?.getChild(
        cpp ? "ParameterList" : "FormalParameters",
      );
      if (params)
        for (const arg of children(params)) {
          if (cpp)
            bind(
              scope,
              arg.getChild("Identifier") ||
                arg.getChild("ReferenceDeclarator")?.getChild("Identifier") ||
                null,
            );
          else bind(scope, arg.getChild("Definition"));
        }
      const title = JSON.stringify(text(name));
      insert(
        body.from + 1,
        cpp
          ? `${ref}Scope ${id}scope(${title});`
          : `${ref}stack.add(${title});try{`,
      );
      walk(body, scope);
      if (!cpp)
        insert(
          body.to - 1,
          `}finally{${ref}stack.remove(${ref}stack.size()-1);}`,
        );
      return false;
    },
  });
  if (!locations.size)
    throw Error(
      "Не удалось найти исполняемые строки. Проверьте код и функцию main",
    );
  const invalid = points.filter((n) => !locations.has(n));
  if (invalid.length)
    throw Error(
      "Перенесите точку остановки на исполняемую строку. Сейчас выбраны строки " +
        invalid.join(", "),
    );
  let offset = 0,
    result = "";
  for (const [pos, add] of Array.from(changes).sort(([a], [b]) => a - b)) {
    result += code.slice(offset, pos) + add;
    offset = pos;
  }
  result += code.slice(offset);
  const program = cpp
    ? cppRuntime(id, marker, points) + result
    : result + javaRuntime(id, marker, points);
  if (new TextEncoder().encode(program).length > 131072)
    throw Error("Программа слишком велика для отладки");
  return program;
}
