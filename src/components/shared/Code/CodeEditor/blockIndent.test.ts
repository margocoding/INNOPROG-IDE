import { EditorState } from "@codemirror/state";
import { getIndentation, indentOnInput, indentRange, indentUnit } from "@codemirror/language";
import { editorLanguage } from "./editorLanguage";

async function editor(lang: string, doc: string) {
  return EditorState.create({
    doc, selection: { anchor: doc.length },
    extensions: [await editorLanguage(lang), indentUnit.of("    "), indentOnInput()],
  });
}

it.each([
  ["cpp", "int main()", "if(smtg > 10)", "if(f)", "for(;;)"],
  ["cpp", "int main()", "if()", "while()", "for (int i = 0; i < n; ++i)"],
  ["java", "class Example", "void run()", "if(f)", "for(;;)"],
  ["js", "function run()", "if(f)", "while(g)", "for(;;)"],
  ["rust", "fn main()", "if f", "while g", "loop"],
  ["php", "<?php function run()", "if($f)", "while($g)", "for(;;)"],
  ["go", "func main()", "if f", "if g", "for"],
])("aligns a newly typed block with its owner in %s (%s, %s, %s, %s)", async (lang, ...headers) => {
  let doc = "";
  for (const [level, header] of headers.entries()) {
    const indent = "    ".repeat(level);
    doc += indent + header + "\n";
    const state = await editor(lang, doc + indent + "    ");
    const next = state.update({
      changes: { from: state.doc.length, insert: "{}" },
      selection: { anchor: state.doc.length + 1 }, userEvent: "input.type",
    }).state;
    expect(next.doc.lineAt(next.selection.main.head).text).toBe(indent + "{}");
    doc += indent + "{\n";
  }
});

it("uses the nearest unfinished header even after a completed sibling loop", async () => {
  const state = await editor("cpp", [
    "int main()", "{", "    if()", "    {", "        while()", "        {", "        }",
    "        if()", "            if()", "                {}", "    }", "}",
  ].join("\n"));
  expect(getIndentation(state, state.doc.line(10).from)).toBe(12);
});

it("formats nested loops once, preserving multiline headers and paired closing braces", async () => {
  const state = await editor("cpp", "int main()\n{\nfor (;;)\n    {\nwhile (a &&\n b)\n        {\nrun();\n}\n}\n}");
  const next = state.update({ changes: indentRange(state, 0, state.doc.length) }).state;
  expect(next.doc.toString().split("\n").filter(l => /^[ ]*[{}]$/.test(l)))
    .toEqual(["{", "    {", "        {", "        }", "    }", "}"]);
  expect(indentRange(next, 0, next.doc.length).empty).toBe(true);
});

it("does not override an unbraced loop body or indent a brace inside a comment", async () => {
  const state = await editor("cpp", "while (active)\nrun();\n/*\n    {\n*/");
  expect(getIndentation(state, state.doc.line(2).from)).toBe(4);
  expect(getIndentation(state, state.doc.line(4).from)).toBeNull();
});

it("does not drift over repeated formatting of deep mixed control flow", async () => {
  const headers = Array.from({length: 16}, (_, i) => ["if (ready)", "for (;;)", "while (running)"][i % 3]);
  const levels = headers.map((_, i) => "    ".repeat(i + 1));
  const lines = ["int main()", "{",
    ...headers.flatMap((header, i) => [levels[i] + header, levels[i] + "{"]),
    ...levels.slice().reverse().map(indent => indent + "}"), "}"];
  const state = await editor("cpp", lines.join("\n"));
  expect(indentRange(state, 0, state.doc.length).empty).toBe(true);
});

it("keeps a second unbraced condition distinct when formatting valid code", async () => {
  const doc = "int main()\n{\n    if (a)\n        if (b)\n        {\n            run();\n        }\n}";
  const state = await editor("cpp", doc);
  expect(indentRange(state, 0, state.doc.length).empty).toBe(true);
});
