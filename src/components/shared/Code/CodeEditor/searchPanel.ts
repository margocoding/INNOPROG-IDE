import {
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  selectMatches,
  replaceAll,
  replaceNext,
  SearchQuery,
  setSearchQuery,
} from "@codemirror/search";
import { EditorView, type Panel, runScopeHandlers } from "@codemirror/view";

export function searchPanel(view: EditorView): Panel {
  const dom = document.createElement("div");
  dom.className = "ide-search";
  dom.setAttribute("role", "search");
  dom.setAttribute("aria-label", "Поиск по коду");
  const row = document.createElement("div");
  const second = document.createElement("div");
  dom.append(row, second);
  second.hidden = true;
  const input = (name: string, label: string) => {
    const field = document.createElement("input");
    field.name = name;
    field.placeholder = label;
    field.setAttribute("aria-label", label);
    field.autocomplete = "off";
    field.spellcheck = false;
    field.autocapitalize = "off";
    field.oninput = commit;
    return field;
  };
  function button(label: string, action: () => void, path?: string) {
    const el = document.createElement("button");
    el.type = "button";
    el.title = label;
    el.setAttribute("aria-label", label);
    el.onclick = action;
    if (path) {
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", "0 0 24 24");
      const icon = document.createElementNS(svg.namespaceURI, "path");
      icon.setAttribute("d", path);
      svg.append(icon);
      el.append(svg);
    } else el.textContent = label;
    return el;
  }
  const find = input("search", "Найти");
  find.setAttribute("main-field", "true");
  const replacement = input("replace", "Заменить на");
  const toggle = button(
    "Замена",
    () => {
      second.hidden = !second.hidden;
      toggle.setAttribute("aria-expanded", String(!second.hidden));
      (second.hidden || !find.value ? find : replacement).focus();
    },
    "m9 6 6 6-6 6",
  );
  toggle.setAttribute("aria-expanded", "false");
  const count = document.createElement("span");
  count.setAttribute("aria-live", "polite");
  const prev = button(
    "Предыдущее совпадение",
    () => findPrevious(view),
    "m6 15 6-6 6 6",
  );
  const next = button(
    "Следующее совпадение",
    () => findNext(view),
    "m6 9 6 6 6-6",
  );
  const close = button(
    "Закрыть поиск",
    () => {
      closeSearchPanel(view);
      view.focus();
    },
    "M6 6l12 12M6 18 18 6",
  );
  const replace = button("Заменить", () => replaceNext(view));
  const all = button("Заменить всё", () => replaceAll(view));
  if (!view.state.readOnly) row.append(toggle);
  const options = document.createElement("div");
  options.className = "ide-search-options";
  function option(label: string, text: string) {
    const btn = button(label, () => {
      btn.setAttribute(
        "aria-pressed",
        String(btn.getAttribute("aria-pressed") !== "true"),
      );
      commit();
      find.focus();
    });
    btn.textContent = text;
    options.append(btn);
    return btn;
  }
  const exact = option("Учитывать регистр", "Aa");
  const whole = option("Слово целиком", "ab");
  const regex = option("Регулярное выражение", ".*");
  const select = button(
    "Выделить все совпадения",
    () => {
      if (selectMatches(view)) {
        closeSearchPanel(view);
        view.focus();
      }
    },
    "M4 5h16M4 12h16M4 19h9m2-1 2 2 4-5",
  );
  options.append(select);
  const field = document.createElement("div");
  field.className = "ide-search-field";
  field.append(find, count);
  row.append(field, options, prev, next, close);
  second.append(replacement, replace, all);
  function commit() {
    const query = new SearchQuery({
      search: find.value,
      replace: replacement.value,
      literal: true,
      caseSensitive: exact.getAttribute("aria-pressed") === "true",
      wholeWord: whole.getAttribute("aria-pressed") === "true",
      regexp: regex.getAttribute("aria-pressed") === "true",
    });
    view.dispatch({ effects: setSearchQuery.of(query) });
  }
  dom.onkeydown = (e) => {
    if (e.isComposing) return;
    if (runScopeHandlers(view, e, "search-panel")) e.preventDefault();
    else if (
      e.key === "Enter" &&
      (e.target === find || e.target === replacement)
    ) {
      e.preventDefault();
      if (!next.disabled)
        (e.target === replacement
          ? replaceNext
          : e.shiftKey
            ? findPrevious
            : findNext)(view);
    }
  };
  let matches: { from: number; to: number }[] = [];
  function refresh(scan: boolean) {
    const query = getSearchQuery(view.state);
    if (scan) {
      if (find.value !== query.search) find.value = query.search;
      if (replacement.value !== query.replace)
        replacement.value = query.replace;
      exact.setAttribute("aria-pressed", String(query.caseSensitive));
      whole.setAttribute("aria-pressed", String(query.wholeWord));
      regex.setAttribute("aria-pressed", String(query.regexp));
      find.setAttribute("aria-invalid", String(!!query.search && !query.valid));
      matches = [];
      if (query.valid) {
        const cursor = query.getCursor(view.state);
        while (matches.length <= 1000) {
          const hit = cursor.next();
          if (hit.done) break;
          matches.push({ from: hit.value.from, to: hit.value.to });
        }
      }
      select.disabled = !matches.length || matches.length > 1000;
      prev.disabled =
        next.disabled =
        replace.disabled =
        all.disabled =
          !matches.length;
    }
    const { from, to } = view.state.selection.main;
    const index = matches.findIndex(
      (hit) => hit.from === from && hit.to === to,
    );
    count.textContent = !query.search
      ? ""
      : !query.valid
        ? "Ошибка"
        : matches.length > 1000
          ? "1000+"
          : index < 0
            ? String(matches.length)
            : `${index + 1}/${matches.length}`;
  }
  refresh(true);
  return {
    dom,
    top: true,
    mount() {
      find.select();
    },
    update(u) {
      const changed =
        u.docChanged ||
        getSearchQuery(u.startState) !== getSearchQuery(u.state);
      if (changed || u.selectionSet) refresh(changed);
    },
  };
}
