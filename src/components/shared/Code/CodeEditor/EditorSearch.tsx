import {
  ObservedDebug,
  observedPoints,
  observerTools,
  pausedLine,
  pauseHighlight,
} from "./debugger";
import { DebugLauncher, debugTools, debugLanguage } from "./debugger";
import { HistoryRoom, RoomVersions } from "./RoomVersions";
import { typingDiagnostics } from "./typingDiagnostics";
import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Compartment, EditorState, Prec } from "@codemirror/state";
import {
  EditorView,
  keymap,
  highlightSpecialChars,
  rectangularSelection,
  crosshairCursor,
  drawSelection,
  lineNumbers,
} from "@codemirror/view";
import { indentOnInput } from "@codemirror/language";
import {
  autocompletion,
  completionKeymap,
  completionStatus,
  acceptCompletion,
} from "@codemirror/autocomplete";
import {
  searchKeymap,
  openSearchPanel,
  searchPanelOpen,
  closeSearchPanel,
  gotoLine,
  search,
} from "@codemirror/search";
import {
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
import { searchPanel } from "./searchPanel";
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
  indentOnInput(),
  highlightSpecialChars({ addSpecialChars: /[\u00a0\u202f\ufeff]/g }),
  search({ top: true, literal: true, createPanel: searchPanel }),
  EditorState.allowMultipleSelections.of(true),
  drawSelection(),
  rectangularSelection(),
  crosshairCursor(),
  typingDiagnostics,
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

export default function EditorSearch({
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
  restricted: boolean;
}) {
  const launch = React.useContext(DebugLauncher);
  const frame = React.useContext(ObservedDebug);
  const observer = useRef(frame);
  observer.current = frame;
  // Keep the current instruction visible after rotation or a keyboard resize.
  useEffect(() => {
    if (!view || (!frame && !launch) || typeof ResizeObserver === "undefined")
      return;
    let pending = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(pending);
      pending = requestAnimationFrame(() => {
        if (!view.dom.isConnected) return;
        const decorations = view.state.field(pauseHighlight, false);
        if (!decorations?.size) return;
        view.dispatch({
          effects: EditorView.scrollIntoView(decorations.iter().from, {
            y: "nearest",
          }),
        });
      });
    });
    observer.observe(view.scrollDOM);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(pending);
    };
  }, [view, !!frame, !!launch]);
  const observedLine = frame ? (frame.pause?.line ?? 0) : null;
  const observing = observedLine !== null;
  const canDebug = !observing && !!launch && !!debugLanguage(language) && !restricted;
  const inRoom = !!React.useContext(HistoryRoom);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [versions, save] = useState<Version[]>([]);
  const [comparison, compare] = useState<{ before: Version; after: string }>();
  const dialog = useRef<HTMLDialogElement>(null);
  const canPython = language === "py";
  useEffect(() => {
    if (!view) return;
    const enabled = !view.state.readOnly;
    view.dispatch({
      effects: toolsSlot.reconfigure([
        canDebug
          ? debugTools
          : observing
            ? [
                pauseHighlight,
                observerTools,
                lineNumbers({
                  domEventHandlers: {
                    mousedown(editor, line, event) {
                      if (!(event instanceof MouseEvent) || event.button !== 0)
                        return false;
                      event.preventDefault();
                      observer.current?.command(
                        "point",
                        editor.state.doc.lineAt(line.from).number,
                      );
                      return true;
                    },
                  },
                }),
              ]
            : [],
        learning(language, true, enabled),
        enabled
          ? [
              autocompletion({
                activateOnTyping: true,
                maxRenderedOptions: 40,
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
      ]),
    });
  }, [view, language, canDebug, observing]);
  useEffect(() => {
    if (!view || observedLine === null) return;
    const line =
      observedLine > 0 && observedLine <= view.state.doc.lines
        ? observedLine
        : 0;
    view.dispatch({
      effects: [
        pausedLine.of(line),
        ...(line
          ? [
              EditorView.scrollIntoView(view.state.doc.line(line).from, {
                y: "nearest",
              }),
            ]
          : []),
      ],
    });
  }, [view, observedLine]);
  useEffect(() => {
    if (view && frame)
      view.dispatch({ effects: observedPoints.of(frame.points) });
  }, [view, frame]);
  useEffect(
    () => () => {
      if (observing && view?.dom.isConnected)
        view.dispatch({ effects: pausedLine.of(0) });
    },
    [view, observing],
  );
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
    if (!view || !canPython) return;
    let active = true,
      stop: (() => void) | undefined;

    import("./pythonClient")
      .then((m) => {
        if (active) stop = m.connect(view, pythonSlot, restricted);
      })
      .catch(() => {
        if (active) console.warn("Не удалось загрузить Pyright");
      });
    return () => {
      active = false;
      stop?.();
    };
  }, [view, canPython, restricted]);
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
    if (!view || inRoom) return;
    snapshot();
    const timer = setInterval(snapshot, 30000);
    return () => clearInterval(timer);
  }, [view, inRoom]);
  useEffect(() => {
    if (!view) return;
    const history = (e: KeyboardEvent) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        e.altKey &&
        !e.shiftKey &&
        e.code === "KeyH"
      ) {
        // On macOS CodeMirror binds Ctrl-Alt-H to deleteGroupBackward.
        e.stopPropagation();
        e.preventDefault();
        if (!inRoom) snapshot();
        setHistoryOpen(true);
        dialog.current?.showModal();
      }
    };
    view.dom.addEventListener("keydown", history, true);
    return () => view.dom.removeEventListener("keydown", history, true);
  }, [view, inRoom]);
  const now = view?.state.doc.toString() || "";
  return (
    <>
      {canDebug && (
        <button
          className="code-file-action-button debug-launcher"
          type="button"
          aria-label={`Отладка ${debugLanguage(language)}`}
          title={`Отладка ${debugLanguage(language)}`}
          onClick={() => view && launch(view)}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          >
            <rect x="6" y="6" width="12" height="15" rx="6" />
            <path d="M7 10h10M12 14v7M9 6 7 3m8 3 2-3M6 10 3 7m3 7H2m5 4-4 3m15-11 3-3m-3 7h4m-5 4 4 3" />
          </svg>
        </button>
      )}
      <button
        className="code-file-action-button"
        type="button"
        aria-label="Поиск и замена"
        title="Поиск и замена (Ctrl / ⌘ F)"
        onClick={() => {
          if (!view) return;
          if (searchPanelOpen(view.state)) {
            closeSearchPanel(view);
            view.focus();
          } else openSearchPanel(view);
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
          <circle cx="10.5" cy="10.5" r="6.8" />
          <path d="m16 16 5 5" />
        </svg>
      </button>
      {createPortal(
        <dialog
          ref={dialog}
          className={
            "ide-history " + (light ? "day " : "") + (comparison ? "wide" : "")
          }
          aria-label="Версии кода"
          onClose={() => {
            setHistoryOpen(false);
            compare(undefined);
          }}
          onClick={(e) => {
            if (e.target === dialog.current) dialog.current.close();
          }}
        >
          <section>
            <header>
              <strong>
                <svg aria-hidden="true" viewBox="0 0 24 24">
                  <path d="M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v5l3 2" />
                </svg>
                {comparison
                  ? "Изменения с " + comparison.before.time
                  : "Версии кода"}
              </strong>
              <button
                type="button"
                aria-label="Закрыть"
                onClick={() => dialog.current?.close()}
              >
                <svg aria-hidden="true" viewBox="0 0 24 24">
                  <path d="M6 6l12 12M6 18 18 6" />
                </svg>
              </button>
            </header>
            {historyOpen && inRoom && (
              <div className="ide-room-versions" hidden={!!comparison}>
                <RoomVersions
                  onCompare={(before) => {
                    if (view)
                      compare({ before, after: view.state.doc.toString() });
                  }}
                />
              </div>
            )}
            {comparison ? (
              <>
                {comparison.before.code === comparison.after && (
                  <small>Совпадает с текущим кодом</small>
                )}
                <Comparison
                  original={comparison.before.code}
                  current={comparison.after}
                  language={language}
                  light={light}
                />
                <button type="button" className="ide-history-back" onClick={() => compare(undefined)}>
                  <svg aria-hidden="true" viewBox="0 0 24 24">
                    <path d="M20 12H4m7-7-7 7 7 7" />
                  </svg>
                  К версиям
                </button>
              </>
            ) : inRoom ? null : (
              <>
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
                      <span className="ide-version-date">
                        {v.time}
                        <small>{v.code.trim().slice(0, 24)}</small>
                      </span>
                      <span className="ide-version-action">Сравнить</span>
                    </button>
                  ))}
                {!versions.some((v) => v.code !== now) && (
                  <small>
                    Измените код и откройте историю снова для сравнения.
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
