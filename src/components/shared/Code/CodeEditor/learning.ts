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
      "range(start, stop, step)\nПоследнее значение не включается.\nrange(1, 10, 2) → 1, 3, 5, 7, 9",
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
export function learning(language: string, tips: boolean, complete: boolean) {
  const dict = help[language] || {};
  const options = [
    ...Object.entries(dict).map(([label, info]) => ({
      label,
      info,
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
  const data = [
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
  return [
    complete && options.length ? EditorState.languageData.of(() => data) : [],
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
                const dom = document.createElement("div");
                dom.className = "ide-doc";
                dom.textContent = dict[key];
                return { dom };
              },
            };
          },
          { hoverTime: 450, hideOnChange: true },
        )
      : [],
  ];
}
