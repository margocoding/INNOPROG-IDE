import { TextEncoder } from "node:util";
import { EditorState } from "@codemirror/state";
import { cpp } from "@codemirror/lang-cpp";
import { java } from "@codemirror/lang-java";
import { compiledDebug } from "./compiledDebug";
import { readEvents, debugLanguage } from "./debugger";

beforeAll(() =>
  Object.defineProperty(global, "TextEncoder", {
    value: TextEncoder,
    configurable: true,
  }),
);

test.each(["cpp", "java"])(
  "%s instruments executable statements and tracks scope",
  (lang) => {
    const doc = [
      lang === "cpp"
        ? "int main() {"
        : "public class Main { public static void main(String[] args) {",
      "  int n;",
      "  n = 3;",
      "  for (int i=0;i<2;i++) {",
      "    n += i;",
      "  }",
      "  n++;",
      lang === "cpp" ? "}" : "}}",
    ].join("\n");
    const state = EditorState.create({
      doc,
      extensions: lang === "cpp" ? cpp() : java(),
    });
    const program = compiledDebug(state, lang, "DBGabc", [5]);
    const source = program
      .split(lang === "cpp" ? '#line 1 "main.cpp"\n' : "final class DBGabc")
      [lang === "cpp" ? 1 : 0].split("\n");
    expect(source[2]).not.toContain('item("n"');
    expect(source[4]).toContain("stop(5)");
    expect(source[4]).toContain('item("i",i)');
    expect(source[6]).toContain('item("n",n)');
    expect(source[6]).not.toContain('item("i",i)');
    expect(() => compiledDebug(state, lang, "DBGabc", [6])).toThrow(
      /исполняемую/,
    );
  },
);

test("compiled console keeps ordinary stdout and discards echoed debug commands", () => {
  const { doc } = EditorState.create({ doc: "int n;" });
  const result = readEvents(
    'Введите числоDBG{"prompt":"Ввод"}\r\nDBG 3\r\nDBG{"line":1,"stack":["main"],"variables":[]}\r\nDBG step 1\r\n6',
    "DBG",
    doc,
    true,
  );
  expect(result.output).toBe("Введите число6");
  expect(result.sequence).toBe(2);
  expect(result.pause?.line).toBe(1);
  expect(debugLanguage("js")).toBeUndefined();
});
