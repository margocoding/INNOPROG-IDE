import { snippetCompletion, completeFromList } from "@codemirror/autocomplete";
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
    println: "System.out.println(x);\nВыводит значение и переводит строку.",
    Scanner: "new Scanner(System.in)\nЧитает данные из стандартного ввода.",
  },
  sql: {
    SELECT: "SELECT поля FROM таблица\nВыбирает указанные столбцы.",
    WHERE: "WHERE условие\nОтбирает строки до группировки.",
    COUNT: "COUNT(*)\nСчитает строки.",
    JOIN: "JOIN таблица ON условие\nСоединяет строки двух таблиц.",
  },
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
  sql: { SELECT: "SELECT ${*} FROM ${table} WHERE ${condition};" },
};
export function pythonCallHelp(state: EditorState) {
  const pos = state.selection.main.head;
  let args: ReturnType<typeof syntaxTree>["topNode"] | null = syntaxTree(
    state,
  ).resolveInner(pos, -1);
  while (args && args.name !== "ArgList") args = args.parent;
  const name = args?.prevSibling;
  if (!name || name.name !== "VariableName" || name.to - name.from > 20) return;
  const key = state.sliceDoc(name.from, name.to);
  if (Object.prototype.hasOwnProperty.call(help.py, key)) return help.py[key];
}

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
export function learningSource(language: string) {
  const dict = help[language] || {};
  const options = [
    ...Object.entries(dict).map(([label, info]) => ({
      label,
      info: () => helpCard(info),
      type: "function",
      detail: info.split("\n")[1]?.split(".")[0],
      boost: 5,
    })),
    ...Object.entries(templates[language] || {}).map(([label, text]) =>
      snippetCompletion(text, {
        label,
        type: "snippet",
        detail: "Шаблон",
        boost: 10,
      }),
    ),
  ];
  const inText = (s: EditorState, p: number) =>
    /String|Comment/.test(syntaxTree(s).resolveInner(p, -1).name);
  const source = completeFromList(options);
  return [
    {
      autocomplete: (
        ctx: import("@codemirror/autocomplete").CompletionContext,
      ) =>
        inText(ctx.state, ctx.pos) ||
        (language === "sql" && ctx.matchBefore(/\.\w*$/))
          ? null
          : source(ctx),
    },
  ];
}
export function learning(language: string, tips: boolean, complete: boolean) {
  const dict = help[language] || {};
  const data = learningSource(language);
  const inText = (s: EditorState, p: number) =>
    /String|Comment/.test(syntaxTree(s).resolveInner(p, -1).name);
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
