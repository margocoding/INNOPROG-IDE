import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Compartment, EditorState, Prec } from "@codemirror/state";
import {
  EditorView,
  keymap,
  highlightSpecialChars,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightWhitespace,
  highlightTrailingWhitespace,
  rectangularSelection,
  crosshairCursor,
  drawSelection,
  lineNumbers,
} from "@codemirror/view";
import { bracketMatching, indentOnInput } from "@codemirror/language";
import {
  autocompletion,
  startCompletion,
  completionKeymap,
  completionStatus,
  acceptCompletion,
} from "@codemirror/autocomplete";
import {
  searchKeymap,
  openSearchPanel,
  gotoLine,
  highlightSelectionMatches,
  search,
} from "@codemirror/search";
import {
  lintGutter,
  lintKeymap,
  setDiagnostics,
  setDiagnosticsEffect,
  forEachDiagnostic,
  type Diagnostic,
  linter,
} from "@codemirror/lint";
import { oneDark } from "@codemirror/theme-one-dark";
import type { SqliteWorkspace } from "../../../../services/sqliteWorkspace";
import { learning } from "./learning";
import type { Socket } from "socket.io-client";
import type { Issue } from "./diagnostics";
import { editorLanguage } from "./editorLanguage";
import { lightEditorTheme } from "./lightEditorTheme";
import "./tools.css";

export const toolsSlot = new Compartment();
const runtimeSlot = new Compartment();
const sqlSlot = new Compartment(),
  pythonSlot = new Compartment(),
  jsonSlot = new Compartment();
export const baseTools = [
  runtimeSlot.of([]),
  sqlSlot.of([]),
  pythonSlot.of([]),
  jsonSlot.of([]),
  highlightActiveLine(),
  highlightActiveLineGutter(),
  bracketMatching(),
  indentOnInput(),
  highlightSpecialChars({ addSpecialChars: /[\u00a0\u202f\ufeff]/g }),
  highlightSelectionMatches({ highlightWordAroundCursor: true }),
  search({ top: true }),
  EditorState.allowMultipleSelections.of(true),
  drawSelection(),
  rectangularSelection(),
  crosshairCursor(),
  lintGutter(),
  keymap.of([{ key: "Mod-g", run: gotoLine }, ...searchKeymap, ...lintKeymap]),
  EditorState.phrases.of({
    "Fold line": "Свернуть блок",
    "Unfold line": "Развернуть блок",
    "Reference list": "Использования",
    "New name": "Новое имя",
    rename: "Переименовать",
    Find: "Найти",
    Replace: "Заменить",
    replace: "Заменить",
    "replace all": "Заменить всё",
    next: "Далее",
    previous: "Назад",
    all: "Все",
    "match case": "Учитывать регистр",
    regexp: "Рег. выражение",
    "by word": "Слово целиком",
    "Go to line": "К строке",
    go: "Перейти",
    close: "Закрыть",
    "No diagnostics": "Ошибок нет",
  }),
];
const defaults = { mode: "manual", spaces: false, tips: true };
function settings() {
  try {
    return {
      ...defaults,
      ...JSON.parse(localStorage.getItem("ide.editor.v1") || "{}"),
    } as typeof defaults;
  } catch {
    return defaults;
  }
}
type Version = { code: string; time: string };
function Comparison({
  original,
  current,
  language,
  light,
}: {
  original: string;
  current: string;
  language: string;
  light: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let disposed = false,
      v: EditorView | undefined;
    Promise.all([import("@codemirror/merge"), editorLanguage(language)]).then(
      ([m, lang]) => {
        if (disposed) return;
        v = new EditorView({
          parent: host.current!,
          doc: current,
          extensions: [
            lang,
            light ? lightEditorTheme : oneDark,
            lineNumbers(),
            EditorState.readOnly.of(true),
            EditorView.editable.of(false),
            EditorView.lineWrapping,
            m.unifiedMergeView({ original, mergeControls: false }),
          ],
        });
      },
    );
    return () => {
      disposed = true;
      v?.destroy();
    };
  }, [original, current, language, light]);
  return <div className="ide-comparison" ref={host} />;
}

export default function EditorTools({
  room,
  teacher,
  view,
  language,
  light,
  workspace,
  issue,
  restricted,
}: {
  view?: EditorView;
  language: string;
  light: boolean;
  workspace?: SqliteWorkspace;
  issue?: Issue;
  room?: Socket | null;
  teacher?: boolean;
  restricted: boolean;
}) {
  const [prefs, setPrefs] = useState(settings);
  const [lessonMode, setLessonMode] = useState("");
  const [roomError, setRoomError] = useState(false);
  useEffect(() => {
    setLessonMode("");
    if (!room) return;
    let active = true;
    const sync = ({ mode }: { mode?: string }) => {
      if (
        active &&
        mode &&
        ["manual", "auto", "off", "personal"].includes(mode)
      ) {
        setLessonMode(mode === "personal" ? "" : mode);
        setRoomError(false);
      }
    };
    room.on("editorCompletion", sync);
    room.emit("editorCompletionGet", {}, sync);
    return () => {
      active = false;
      room.off("editorCompletion", sync);
    };
  }, [room]);
  function changeMode(value: string) {
    room
      ?.timeout(4000)
      .emit(
        "editorCompletionSet",
        { mode: value || "personal" },
        (error: unknown, ack?: { ok: boolean }) =>
          setRoomError(Boolean(error || !ack?.ok)),
      );
  }
  const mode = lessonMode || prefs.mode;
  const [python, setPython] = useState(false),
    [status, report] = useState("");
  const [versions, save] = useState<Version[]>([]);
  const [comparison, compare] = useState<{ before: Version; after: string }>();
  const dialog = useRef<HTMLDialogElement>(null);
  const canPython = language === "py" && !restricted;
  useEffect(() => {
    if (!view) return;
    try {
      localStorage.setItem("ide.editor.v1", JSON.stringify(prefs));
    } catch {}
    const enabled = mode !== "off" && !view.state.readOnly;
    view.dispatch({
      effects: toolsSlot.reconfigure([
        learning(language, prefs.tips, enabled),
        enabled
          ? [
              autocompletion({
                activateOnTyping: mode === "auto",
                defaultKeymap: false,
              }),
              Prec.highest(
                keymap.of([
                  {
                    key: "Tab",
                    run: (v) =>
                      completionStatus(v.state) === "active" &&
                      acceptCompletion(v),
                  },
                  ...completionKeymap,
                ]),
              ),
            ]
          : [],
        prefs.spaces
          ? [highlightWhitespace(), highlightTrailingWhitespace()]
          : [],
      ]),
    });
  }, [prefs, view, language, mode]);
  useEffect(() => {
    if (!view || language !== "json") return;
    let active = true;
    import("@codemirror/lang-json").then((m) => {
      if (active)
        view.dispatch({
          effects: jsonSlot.reconfigure(linter(m.jsonParseLinter())),
        });
    });
    return () => {
      active = false;
    };
  }, [view, language]);
  useEffect(() => {
    if (!view || language !== "sql" || !workspace) return;
    let revision = 0;
    const refresh = async () => {
      const id = ++revision;
      try {
        const [m, schema] = await Promise.all([
          import("@codemirror/lang-sql"),
          workspace.schema(),
        ]);
        const data = [
          {
            autocomplete: m.schemaCompletionSource({
              schema,
              dialect: m.SQLite,
            }),
          },
        ];
        if (id === revision)
          view.dispatch({
            effects: sqlSlot.reconfigure(
              EditorState.languageData.of(() => data),
            ),
          });
      } catch {
        /* SQLite may not have been imported yet. */
      }
    };
    void refresh();
    const unsubscribe = workspace.watchSchema(refresh);
    return () => {
      revision++;
      unsubscribe();
    };
  }, [view, language, workspace]);
  useEffect(() => {
    if (!view || !canPython || !python) return;
    let active = true,
      stop: (() => void) | undefined;
    report("Загрузка…");
    import("./pythonClient")
      .then((m) => {
        if (active) stop = m.connect(view, pythonSlot, report);
      })
      .catch(() => {
        if (active) report("Не удалось запустить анализ");
      });
    return () => {
      active = false;
      stop?.();
    };
  }, [view, canPython, python]);
  useEffect(() => {
    if (!view) return;
    const p = issue;
    if (!p || p.line > view.state.doc.lines) return;
    const line = view.state.doc.line(p.line),
      from = Math.min(line.to, line.from + p.column - 1);
    const runtime: Diagnostic = {
      from,
      to: p.column === 1 ? line.to : Math.min(line.to, from + 1),
      severity: "error",
      source: "Запуск",
      message: p.message,
    };
    const others = () => {
      const diagnostics: Diagnostic[] = [];
      forEachDiagnostic(view.state, (d, from, to) => {
        if (d.source !== "Запуск") diagnostics.push({ ...d, from, to });
      });
      return diagnostics;
    };
    const merge = EditorState.transactionExtender.of((tr) => {
      if (tr.docChanged || tr.startState.doc !== lineDoc) return null;
      for (const effect of tr.effects)
        if (effect.is(setDiagnosticsEffect) && !effect.value.includes(runtime))
          return {
            effects: setDiagnosticsEffect.of([...effect.value, runtime]),
          };
      return null;
    });
    const lineDoc = view.state.doc;
    view.dispatch(setDiagnostics(view.state, [...others(), runtime]));
    view.dispatch({ effects: runtimeSlot.reconfigure(merge) });
    const jump = () => {
      view.dispatch({ selection: { anchor: from }, scrollIntoView: true });
      view.focus();
    };
    window.addEventListener("ide-focus-error", jump);
    return () => {
      window.removeEventListener("ide-focus-error", jump);
      if (view.dom.isConnected) {
        view.dispatch({ effects: runtimeSlot.reconfigure([]) });
        view.dispatch(setDiagnostics(view.state, others()));
      }
    };
  }, [view, issue]);
  function snapshot() {
    if (!view || view.state.doc.length > 150000) return;
    const code = view.state.doc.toString();
    if (!code.trim()) return;
    const time = new Date().toLocaleTimeString("ru-RU");
    save((prev) =>
      prev[0]?.code === code ? prev : [{ code, time }, ...prev].slice(0, 20),
    );
  }
  useEffect(() => {
    if (!view) return;
    snapshot();
    const timer = setInterval(snapshot, 30000);
    return () => clearInterval(timer);
  }, [view]);
  function action(fn: (v: EditorView) => unknown) {
    const selection = view?.state.selection;
    dialog.current?.close();
    if (view && selection) {
      const doc = view.state.doc;
      view.focus();
      const run = () => {
        if (!view.dom.isConnected || !view.hasFocus) return;
        if (view.state.doc === doc)
          view.dispatch({ selection, scrollIntoView: true });
        fn(view);
      };
      // Mobile Chrome restores the DOM caret asynchronously after dismissing a dialog.
      if (navigator.maxTouchPoints) window.setTimeout(run, 80);
      else run();
    }
  }
  const now = view?.state.doc.toString() || "";
  return (
    <>
      <button
        className="code-file-action-button"
        type="button"
        aria-label="Инструменты редактора"
        title="Инструменты редактора"
        onClick={() => {
          snapshot();
          compare(undefined);
          dialog.current?.showModal();
        }}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        >
          <path d="M3 7h3m6 0h9M3 17h9m6 0h3" />
          <circle cx="9" cy="7" r="3" />
          <circle cx="15" cy="17" r="3" />
        </svg>
      </button>
      {createPortal(
        <dialog
          ref={dialog}
          className={
            "ide-tools " + (light ? "day " : "") + (comparison ? "wide" : "")
          }
          aria-label="Инструменты редактора"
          onClose={() => compare(undefined)}
          onClick={(e) => {
            if (e.target === dialog.current) dialog.current.close();
          }}
        >
          <section>
            <header>
              <strong>
                {comparison
                  ? "Изменения с " + comparison.before.time
                  : "Инструменты редактора"}
              </strong>
              <button
                type="button"
                aria-label="Закрыть"
                onClick={() => dialog.current?.close()}
              >
                ✕
              </button>
            </header>
            {comparison ? (
              <>
                <Comparison
                  original={comparison.before.code}
                  current={comparison.after}
                  language={language}
                  light={light}
                />
                <button onClick={() => compare(undefined)}>← К версиям</button>
              </>
            ) : (
              <>
                <div className="ide-tool-grid">
                  <button onClick={() => action(openSearchPanel)}>
                    Найти и заменить <small>Ctrl / ⌘ F</small>
                  </button>
                  <button onClick={() => action(gotoLine)}>
                    К строке <small>Ctrl / ⌘ G</small>
                  </button>
                </div>
                {roomError && (
                  <small role="alert">
                    Не удалось обновить настройки комнаты
                  </small>
                )}
                {room && teacher && (
                  <label>
                    Подсказки для класса
                    <select
                      value={lessonMode || ""}
                      onChange={(e) => changeMode(e.target.value)}
                    >
                      <option value="">Личный выбор</option>
                      <option value="manual">По запросу</option>
                      <option value="auto">Автоматически</option>
                      <option value="off">Выключено</option>
                    </select>
                  </label>
                )}
                {lessonMode ? (
                  <small>
                    Преподаватель выбрал режим «
                    {mode === "manual"
                      ? "По запросу"
                      : mode === "auto"
                        ? "Автоматически"
                        : "Выключено"}
                    ».
                  </small>
                ) : (
                  <label>
                    Автодополнение
                    <select
                      value={prefs.mode}
                      onChange={(e) =>
                        setPrefs({ ...prefs, mode: e.target.value })
                      }
                    >
                      <option value="manual">По запросу</option>
                      <option value="auto">Автоматически</option>
                      <option value="off">Выключено</option>
                    </select>
                  </label>
                )}
                {mode !== "off" && !view?.state.readOnly && (
                  <button onClick={() => action(startCompletion)}>
                    Показать подсказки <small>Ctrl + Space</small>
                  </button>
                )}
                <label>
                  Справка при наведении
                  <input
                    type="checkbox"
                    checked={prefs.tips}
                    onChange={() => setPrefs({ ...prefs, tips: !prefs.tips })}
                  />
                </label>
                <label>
                  Показывать пробелы
                  <input
                    type="checkbox"
                    checked={prefs.spaces}
                    onChange={() =>
                      setPrefs({ ...prefs, spaces: !prefs.spaces })
                    }
                  />
                </label>
                {canPython && (
                  <>
                    <label>
                      Анализ Python в браузере
                      <input
                        type="checkbox"
                        checked={python}
                        onChange={() => setPython(!python)}
                      />
                    </label>
                    {python && (
                      <small>
                        Pyright — {status}. F12 — определение, Shift + F12 —
                        ссылки, F2 — переименовать.
                      </small>
                    )}
                  </>
                )}
                <small>
                  Ctrl / ⌘ D выделяет следующее совпадение. Alt + выделение
                  мышью выбирает прямоугольную область.
                </small>
                <h3>Версии кода</h3>
                <small>
                  Снимки каждые 30 секунд и при открытии меню. До 20 версий в
                  памяти редактора, до 150 000 символов каждая.
                </small>
                {versions
                  .filter((v) => v.code !== now)
                  .map((v, i) => (
                    <button
                      key={i}
                      onClick={() =>
                        compare({
                          before: v,
                          after: view!.state.doc.toString(),
                        })
                      }
                    >
                      {v.time} <small>{v.code.trim().slice(0, 24)}</small>{" "}
                      Сравнить ↗
                    </button>
                  ))}
                {!versions.some((v) => v.code !== now) && (
                  <small>
                    Измените код и откройте меню снова для сравнения.
                  </small>
                )}
              </>
            )}
          </section>
        </dialog>,
        document.body,
      )}
    </>
  );
}
