import { EditorState } from "@codemirror/state";
import { indentOnInput, indentRange, indentUnit } from "@codemirror/language";
import { editorLanguage } from "./editorLanguage";

const cases: [string, string[], string[], string][] = [
  [
    "java",
    ["class Demo", "void run()"],
    [
      "if (ready)",
      "while (ready)",
      "for (;;)",
      "for (int i = 0; i < 10; i++)",
      "for (String s : items)",
      "synchronized (this)",
    ],
    "work();",
  ],
  [
    "cpp",
    ["int main()"],
    [
      "if (ready)",
      "while (ready)",
      "for (;;)",
      "for (int i = 0; i < 10; ++i)",
      "for (auto x : items)",
    ],
    "work();",
  ],
  [
    "js",
    ["function run()"],
    [
      "if (ready)",
      "while (ready)",
      "for (;;)",
      "for (const x of items)",
      "for (const x in items)",
    ],
    "work();",
  ],
  [
    "php",
    ["<?php function run()"],
    ["if ($ready)", "while ($ready)", "for (;;)", "foreach ($items as $x)"],
    "work();",
  ],
  [
    "rust",
    ["fn main()"],
    ["if ready", "while ready", "loop", "for x in items"],
    "work();",
  ],
  [
    "go",
    ["func main()"],
    ["if ready", "for ready", "for", "for i := 0; i < 3; i++"],
    "work()",
  ],
];

for (const [lang, outer, headers, body] of cases) {
  it.each(headers)(
    lang + " keeps %s aligned in mixed nested layouts",
    async (first) => {
      const extensions = [
        await editorLanguage(lang),
        indentUnit.of("    "),
        indentOnInput(),
      ];
      for (const second of headers) {
        // Go requires opening braces on the header line.
        const layouts =
          lang === "go"
            ? [[false, false]]
            : [
                [false, false],
                [false, true],
                [true, false],
                [true, true],
              ];
        for (const ownLine of layouts) {
          const rows: string[] = [];
          const scope = [...outer, first, second];
          for (const [level, header] of scope.entries()) {
            const prefix = "    ".repeat(level);
            if (ownLine[level % 2]) {
              rows.push(prefix + header);
              const doc = rows.join("\n") + "\n" + prefix + "    ";
              const state = EditorState.create({
                doc,
                selection: { anchor: doc.length },
                extensions,
              });
              const next = state.update({
                changes: { from: doc.length, insert: "{}" },
                selection: { anchor: doc.length + 1 },
                userEvent: "input.type",
              }).state;
              expect(next.doc.lineAt(next.selection.main.head).text).toBe(
                prefix + "{}",
              );
              rows.push(prefix + "{");
            } else rows.push(prefix + header + " {");
          }
          rows.push("    ".repeat(scope.length) + body);
          for (let i = scope.length - 1; i >= 0; i--)
            rows.push("    ".repeat(i) + "}");
          const doc = rows.join("\n");
          // Start from completely flat pasted code, then format it again.
          const state = EditorState.create({
            doc: rows.map((row) => row.trimStart()).join("\n"),
            extensions,
          });
          const formatted = state.update({
            changes: indentRange(state, 0, state.doc.length),
          }).state;
          expect(formatted.doc.toString()).toBe(doc);
          expect(indentRange(formatted, 0, formatted.doc.length).empty).toBe(
            true,
          );
        }
      }
    },
  );
}

it.each([
  [
    "java",
    "class Demo\n{\n    void run()\n    {\n        try\n        {\n            run();\n        }\n        catch (Exception ex)\n        {\n            log(ex);\n        }\n        finally\n        {\n            reset();\n        }\n    }\n}",
  ],
  [
    "java",
    "class Demo\n{\n    Demo()\n    {\n        for (String item : items) // process\n        {\n            work();\n        }\n    }\n}",
  ],
  [
    "cpp",
    "int main()\n{\n    if (a)\n    {\n        f();\n    }\n    else if (b)\n    {\n        g();\n    }\n    else\n    {\n        h();\n    }\n}",
  ],
  [
    "cpp",
    "int main()\n{\n    do\n    {\n        run();\n    } while (active);\n}",
  ],
  [
    "cpp",
    'int main()\n{\n    while (true)\n    {\n        const char *s = "}";\n        // {\n        run();\n    }\n}',
  ],
  [
    "js",
    "function main()\n{\n    if (a)\n        if (b)\n        {\n            run();\n        }\n}",
  ],
])(
  "preserves %s scopes beside comments, declarations and branches",
  async (lang, doc) => {
    const state = EditorState.create({
      doc,
      extensions: [await editorLanguage(lang), indentUnit.of("    ")],
    });
    const formatted = state.update({
      changes: indentRange(state, 0, state.doc.length),
    }).state;
    expect(formatted.doc.toString()).toBe(doc);
  },
);
