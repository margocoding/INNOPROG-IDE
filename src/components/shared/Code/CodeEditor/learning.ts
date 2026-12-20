import { sqlHelp, sqlTemplates } from "./sqlLearning";
import { snippetCompletion, completeFromList, type CompletionContext, type Completion } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { hoverTooltip } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";

const help: Record<string, Record<string, string>> = {
  py: {
    print:
      "print(*значения, sep=' ', end='\\n')\nВыводит значения через разделитель.\nprint(2, 3, sep=':') → 2:3",
    input:
      "input(приглашение)\nЧитает строку. Для целого числа используйте int(input()).",
    range:
      "range(stop) или range(start, stop, step)\nПравая граница не включается.\nrange(1, 10, 2) → 1, 3, 5, 7, 9",
    len: "len(объект)\nКоличество элементов. len('кот') → 3",
    int: "int(значение)\nПреобразует в целое число. int('42') → 42",
    sum: "sum(последовательность)\nСумма элементов. sum([2, 3]) → 5",
    map: "map(функция, последовательность)\nПрименяет функцию к каждому элементу.\nlist(map(int, ['1', '2'])) → [1, 2]",
    split:
      "строка.split(разделитель)\nРазбивает строку на части. По умолчанию разделяет по пробельным символам.",
    sorted:
      "sorted(данные, reverse=False)\nВозвращает новый отсортированный список.",
    append:
      "список.append(значение)\nДобавляет элемент в конец списка. Возвращает None.",
    enumerate:
      "enumerate(данные, start=0)\nВозвращает пары из номера и значения.",
    str: "str(объект)\nВозвращает строковое представление объекта.",
    list: "list(данные)\nСоздаёт список. list(range(3)) → [0, 1, 2]",
    min: "min(данные)\nНаименьший элемент.",
    max: "max(данные)\nНаибольший элемент.",
  },
  cpp: {
    cout: "std::cout << значение;\nВывод в стандартный поток.",
    cin: "std::cin >> x;\nЧитает значение в переменную x.",
    vector: "std::vector<int> a;\nДинамический массив целых чисел.",
    sort: "std::sort(a.begin(), a.end());\nСортирует диапазон по возрастанию.",
  },
  js: {
    log: "console.log(значение)\nВыводит значение в консоль.",
    map: "array.map(fn)\nВозвращает массив результатов функции.",
    filter: "array.filter(fn)\nОтбирает элементы по условию.",
  },
  java: {
    print: "System.out.print(x);\nВыводит значение без перевода строки.",
    printf: "System.out.printf(формат, значения);\nВыводит значения по заданному формату.",
    println: "System.out.println(x);\nВыводит значение и переводит строку.",
    Scanner: "new Scanner(System.in)\nЧитает данные из стандартного ввода.",
  },
  sql: sqlHelp,
};
const loops = "for (int ${i} = 0; ${i} < ${n}; ++${i}) {\n\t${}\n}";
const templates: Record<string, Record<string, string>> = {
  py: {
    for: "for ${i} in range(${n}):\n\t${}",
    if: "if ${condition}:\n\t${}",
    def: "def ${name}(${args}):\n\t${}",
    while: "while ${condition}:\n\t${}",
  },
  cpp: { for: loops },
  java: { for: loops },
  js: {
    for: loops.replace("int ", "let "),
    function: "function ${name}(${args}) {\n\t${}\n}",
  },
  sql: sqlTemplates,
};
function helpCard(info: string) {
  const dom = document.createElement("div");
  dom.className = "ide-doc";
  const [signature, description, example] = info.split("\n");
  const title = document.createElement("strong");
  title.textContent = signature;
  const text = document.createElement("div");
  text.textContent = description;
  dom.append(title, text);
  if (example) {
    const code = document.createElement("code");
    code.textContent = example;
    dom.append(code);
  }
  return dom;
}
export function hasPythonHelp(name: string) {
  return Object.prototype.hasOwnProperty.call(help.py, name);
}
// Available from the first keystroke, including while JDT is starting.
const javaPrintMethods = ["println", "print", "printf"];

function javaOutput(ctx: CompletionContext, base: readonly Completion[]) {
  const word = ctx.matchBefore(/[\w$]*/);
  if (!word) return null;
  const line = ctx.state.doc.lineAt(ctx.pos);
  const before = ctx.state.sliceDoc(line.from, word.from);
  const stream = /\bSystem\s*\.\s*(out|err)\s*\.\s*$/.test(before);
  if (/\bSystem\s*\.\s*$/.test(before)) {
    return { from: word.from, options: ["out", "err", "in"].map(label => ({ label, type: "property" })) };
  }
  if (!stream && (/\.\s*$/.test(before) || (!word.text && !ctx.explicit))) return null;
  const next = ctx.state.sliceDoc(ctx.pos, line.to).trimStart();
  const suffix = next.startsWith("(") ? "" : "(${})" + (next.startsWith(";") ? "" : ";");
  const prefix = stream ? "" : "System.out.";
  const options = javaPrintMethods.map(name =>
    snippetCompletion(prefix + name + suffix, {
      label: name, type: "function", boost: name === "println" ? 14 : 12,
      detail: prefix ? prefix + name + "()" : undefined,
    }),
  );
  if (!stream) {
    options.push(snippetCompletion("System.out.println" + suffix, {
      label: "sout", type: "snippet", detail: "System.out.println()", boost: 8,
    }));
  }
  return {
    from: word.from,
    options: stream ? options : [...options, ...base, {label: "System", type: "class"}],
    validFor: /^[\w$]*$/,
  };
}

export function learningSource(language: string) {
  const dict = help[language] || {};
  const options = [
    ...Object.keys(dict).filter(label => language !== "java" || !javaPrintMethods.includes(label)).map((label) => ({
      label,
      type: language === "sql" ? "keyword" : "function",
      // Match the SQLite keyword rank so CodeMirror merges identical entries.
      boost: language === "sql" ? -1 : 5,
    })),
    ...Object.entries(templates[language] || {}).map(([label, text]) =>
      snippetCompletion(text, {
        label,
        type: "snippet",
        detail: "Шаблон",
        info: language === "sql" ? dict[label] : undefined,
        boost: 10,
      }),
    ),
  ];
  const inText = (s: EditorState, p: number) =>
    /String|Comment|QuotedIdentifier/.test(syntaxTree(s).resolveInner(p, -1).name);
  const source = completeFromList(options);
  const withoutOn = language === "sql"
    ? completeFromList(options.filter(item => item.label !== "JOIN" || item.type !== "snippet"))
    : null;
  return [
    {
      autocomplete: (ctx: CompletionContext) => {
        if (inText(ctx.state, ctx.pos) ||
            (language === "sql" && ctx.matchBefore(/\.\w*$/))) return null;
        if (withoutOn && ctx.matchBefore(/\b(?:CROSS|NATURAL(?:\s+(?:LEFT|RIGHT|FULL|INNER)(?:\s+OUTER)?)?)\s+\w*$/i))
          return withoutOn(ctx);
        return language === "java" ? javaOutput(ctx, options) : source(ctx);
      },
    },
  ];
}
export function learning(language: string, tips: boolean, complete: boolean) {
  const dict = help[language] || {};
  const data = learningSource(language);
  const inText = (s: EditorState, p: number) =>
    /String|Comment|QuotedIdentifier/.test(syntaxTree(s).resolveInner(p, -1).name);
  return [
    complete && (help[language] || templates[language])
      ? EditorState.languageData.of(() => data)
      : [],
    tips
      ? hoverTooltip(
          ({ state }, pos, side) => {
            const w = state.wordAt(pos);
            if (!w || inText(state, w.to) || (pos === w.to && side > 0))
              return null;
            const name = state.sliceDoc(w.from, w.to);
            const key = language === "sql" ? name.toUpperCase() : name;
            if (!Object.prototype.hasOwnProperty.call(dict, key)) return null;
            return {
              pos: w.from,
              end: w.to,
              above: true,
              create() {
                return { dom: helpCard(dict[key]) };
              },
            };
          },
          { hoverTime: 450, hideOnChange: true },
        )
      : [],
  ];
}
