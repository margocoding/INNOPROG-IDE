import { useRef, useEffect, useMemo, useState } from "react";
import { EditorView } from "@codemirror/view";
import { useConsoleExecution } from "../../../../hooks/useConsoleExecution";
import {
  type DebugFrame,
  type DebugCommand,
  type DebugAction,
  type Pause,
  type Variable,
  sourceKey,
  breakpoints,
  debugListener,
  debugProgram,
  debugLanguage,
  flip,
  pausedLine,
  readEvents,
} from "./debugger";
import { compiledDebug } from "./compiledDebug";
import "./debug.css";

export default function PythonDebugger({
  view,
  language,
  width,
  onClose,
  handler,
  publish,
}: {
  view: EditorView;
  language: string;
  width: number;
  onClose: () => void;
  handler: { current: ((cmd: DebugCommand) => void) | undefined };
  publish?: (frame: DebugFrame | null) => void;
}) {
  const {
    start,
    stop,
    send,
    isRunning,
    message,
    state,
    transcript,
    remaining,
  } = useConsoleExecution();
  const compiled = language !== "py";
  const [problem, setProblem] = useState("");
  const [expanded, setExpanded] = useState<string[]>([]);
  const [points, setPoints] = useState(() => view.state.field(breakpoints));
  const [session, setSession] = useState({ doc: view.state.doc, marker: "" });
  const [sent, setSent] = useState(0);
  const [stopped, setStopped] = useState(false);
  const [restart, setRestart] = useState(false);
  const [ack, setAck] = useState(0);
  const [doc, setDoc] = useState(view.state.doc);
  useEffect(() => {
    if (restart && !isRunning) {
      setRestart(false);
      if (!stale) begin();
    }
  }, [restart, isRunning]);

  const data = useMemo(
    () =>
      readEvents(
        language === "java"
          ? transcript.replace(/^Picked up JAVA_TOOL_OPTIONS:[^\n]*\n/, "")
          : transcript,
        session.marker,
        session.doc,
        compiled,
      ),
    [transcript, session, compiled, language],
  );
  const stale = !!session.marker && !session.doc.eq(view.state.doc);
  const waiting =
    !stale &&
    isRunning &&
    state !== "stopping" &&
    data.sequence > sent &&
    !data.error;
  const pause =
    !stale && ((waiting && data.prompt === undefined) || data.error)
      ? data.pause
      : undefined;
  const line = pause?.line || 0;
  useEffect(() => {
    view.dispatch({
      effects: debugListener.reconfigure(
        EditorView.updateListener.of((u) => {
          if (
            u.docChanged ||
            u.startState.field(breakpoints, false) !==
              u.state.field(breakpoints, false)
          ) {
            setProblem("");
            setPoints(u.state.field(breakpoints, false) ?? []);
            if (u.docChanged) {
              setDoc(u.state.doc);
              stop();
            }
          }
        }),
      ),
    });
    return () => {
      if (view.dom.isConnected && view.state.field(breakpoints, false))
        view.dispatch({
          effects: [debugListener.reconfigure([]), pausedLine.of(0)],
        });
    };
  }, [view, stop]);
  useEffect(() => {
    if (view.dom.isConnected)
      view.dispatch({
        effects: [
          pausedLine.of(line),
          ...(line && line <= view.state.doc.lines
            ? [EditorView.scrollIntoView(view.state.doc.line(line).from)]
            : []),
        ],
      });
  }, [view, line]);
  function begin() {
    const marker = "DBG" + crypto.randomUUID();
    setProblem("");
    let program: string;
    try {
      program = compiled
        ? compiledDebug(view.state, language, marker, points)
        : debugProgram(view.state.doc.toString(), marker, points);
    } catch (error) {
      setProblem(
        error instanceof Error ? error.message : "Не удалось подготовить код",
      );
      return;
    }
    setSession({ doc: view.state.doc, marker });
    setExpanded([]);
    setStopped(false);

    setSent(0);
    void start(program, language, "debug");
  }
  function resume(mode?: string, input = "") {
    if (
      waiting &&
      send(
        "input",
        mode
          ? compiled
            ? [session.marker, mode, ...points].join(" ")
            : JSON.stringify({ mode, points })
          : compiled
            ? session.marker + " " + input
            : input,
      )
    ) {
      setSent(data.sequence);
    }
  }
  const ready = !!problem || state === "idle" || stale;
  const activity =
    state === "connecting"
      ? "Подключение"
      : state === "compiling"
        ? "Компиляция"
        : state === "starting"
          ? "Запуск " + debugLanguage(language)
          : state === "stopping"
            ? "Остановка"
            : "Выполнение";
  const status = problem
    ? "Проверьте код"
    : stale
      ? "Код изменился. Начните заново"
      : data.error
        ? "Ошибка"
        : line
          ? "Строка " + line
          : waiting
            ? "Ожидание ввода"
            : isRunning
              ? activity
              : ready
                ? "Готово к запуску"
                : stopped
                  ? "Остановлено"
                  : state === "finished"
                    ? "Завершено"
                    : "Остановлено";
  const source = useMemo(() => sourceKey(doc.toString()), [doc]);
  const frame = useMemo<DebugFrame>(
    () => ({
      id: crypto.randomUUID(),
      source,
      ready,
      running: isRunning,
      status,
      pause: pause
        ? {
            line: pause.line,
            variables: pause.variables,
            stack: pause.stack.map((n) => n.slice(0, 160)),
          }
        : null,
      output: data.output,
      error:
        problem ||
        data.error ||
        (!ready && !isRunning && state !== "finished"
          ? message || "Сеанс прерван"
          : ""),
      prompt: waiting ? (data.prompt ?? null) : null,
      points,
      expanded,
    }),
    [
      source,
      ready,
      isRunning,
      status,
      pause,
      data.output,
      data.error,
      problem,
      state,
      message,
      waiting,
      data.prompt,
      points,
      expanded,
      ack,
      session.marker,
    ],
  );
  const consumed = useRef("");
  const lastStep = useRef<{ time: number; remote: boolean }>();
  function action(type: string, value?: number | string, remote = false) {
    if (consumed.current === frame.id) return;
    consumed.current = frame.id;
    setAck((x) => x + 1);
    if (type === "close") {
      onClose();
      return;
    }
    if (
      type === "point" &&
      typeof value === "number" &&
      value >= 1 &&
      value <= view.state.doc.lines
    )
      flip(view, value);
    if (type === "expand" && typeof value === "string")
      setExpanded((prev) =>
        prev.includes(value)
          ? prev.filter((k) => k !== value)
          : [...prev, value].slice(-256),
      );
    if (type === "start" && !isRunning) begin();
    if (type === "restart" && isRunning && !stale) {
      setRestart(true);
      stop();
    }
    if (type === "stop") {
      setStopped(true);
      stop();
    }
    if (
      type === "input" &&
      frame.prompt !== null &&
      typeof value === "string" &&
      new TextEncoder().encode(value).length <= (compiled ? 3960 : 4000)
    )
      resume(undefined, value);
    if (
      pause &&
      waiting &&
      ["continue", "next", "step", "out"].includes(type)
    ) {
      // A fast interpreter can reach the next line before the other click arrives.
      const last = lastStep.current;
      const time = performance.now();
      if (publish && last && last.remote !== remote && time - last.time < 250)
        return;
      lastStep.current = { time, remote };
      resume(type);
    }
  }
  useEffect(() => {
    if (!publish) return;
    handler.current = (cmd) => {
      if (cmd.id === frame.id && view.state.doc === doc)
        action(cmd.type, cmd.value, true);
    };
    const timer = setTimeout(
      () =>
        publish({
          ...frame,
          output: frame.output.slice(-8192),
          error: frame.error.slice(0, 2048),
          prompt: frame.prompt?.slice(0, 1024) ?? null,
          points: points.slice(0, 256),
        }),
      frame.running && !waiting ? 70 : 0,
    );
    return () => {
      clearTimeout(timer);
      handler.current = undefined;
    };
  }, [publish, frame, handler]);
  useEffect(() => () => publish?.(null), [publish]);
  return (
    <DebugPanel
      frame={frame}
      action={action}
      language={language}
      remaining={compiled && isRunning && remaining <= 180 ? remaining : 0}
      shared={!!publish}
      width={width}
    />
  );
}
export function DebugPanel({
  frame,
  action,
  width,
  shared,
  language = "py",
  remaining = 0,
}: {
  language?: string;
  remaining?: number;
  frame: DebugFrame;
  action: DebugAction;
  width: number;
  shared: boolean;
}) {
  const {
    status,
    pause,
    points,
    expanded,
    ready,
    running: isRunning,
    prompt,
  } = frame;
  const waiting = isRunning && !!pause;
  const showProgress =
    isRunning && !ready && !pause && prompt === null && !frame.error;
  const [input, setInput] = useState("");
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => setInput(""), [prompt]);
  useEffect(() => {
    if (body.current) body.current.scrollTop = 0;
  }, [status, prompt, pause?.line]);
  return (
    <section className="python-debug" style={{ width: width + "%" }}>
      <header>
        <strong>
          {shared ? "Общая отладка" : "Отладка " + debugLanguage(language)}
        </strong>
        <span>{remaining > 0 ? remaining + " с" : ""}</span>
        <button aria-label="Закрыть отладку" onClick={() => action("close")}>
          ×
        </button>
      </header>
      <div className="debug-actions">
        {!isRunning ? (
          <button className="accent" onClick={() => action("start")}>
            ▷ Начать
          </button>
        ) : (
          <>
            <button
              className="accent"
              disabled={!waiting}
              onClick={() => action("continue")}
            >
              ▷ Продолжить
            </button>
            <button
              disabled={!waiting}
              onClick={() => action("next")}
              className="debug-icon"
              aria-label="Шаг без входа в функцию"
              title="Шаг"
            >
              <svg
                width="19"
                height="19"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M4 13a8 8 0 0 1 16 0M16 10l4 4 3-5M9 19h6" />
              </svg>
            </button>
            <button
              disabled={!waiting}
              onClick={() => action("step")}
              className="debug-icon"
              aria-label="Войти в функцию"
              title="Войти"
            >
              <svg
                width="19"
                height="19"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M12 3v12m-5-5 5 5 5-5M8 20h8" />
              </svg>
            </button>
            <button
              disabled={!waiting || !pause || pause.stack.length < 2}
              onClick={() => action("out")}
              className="debug-icon"
              aria-label="Выйти из функции"
              title="Выйти"
            >
              <svg
                width="19"
                height="19"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M12 16V4M7 9l5-5 5 5M8 20h8" />
              </svg>
            </button>
            <button
              className="debug-icon"
              aria-label="Перезапустить"
              title="Перезапустить"
              onClick={() => action("restart")}
            >
              <svg
                width="19"
                height="19"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M3 5v6h6M3 11a9 9 0 1 1 2 7" />
              </svg>
            </button>
            <button
              onClick={() => action("stop")}
              className="debug-icon"
              aria-label="Остановить отладку"
              title="Стоп"
            >
              <svg
                width="19"
                height="19"
                viewBox="0 0 24 24"
                fill="#f16270"
                stroke="#f16270"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M6 6h12v12H6z" />
              </svg>
            </button>
          </>
        )}
      </div>
      <div className="debug-body" ref={body}>
        <div role="status">
          {status}
          {showProgress && (
            <span className="debug-spinner" aria-hidden="true" />
          )}
        </div>
        {frame.error && <pre className="debug-error">{frame.error}</pre>}
        {ready ? (
          <p>
            Нажмите на номер строки, чтобы поставить точку остановки. Если точек
            нет, отладчик остановится на первой строке кода
          </p>
        ) : (
          <>
            {prompt !== null && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  action("input", input);
                }}
              >
                <label>
                  {prompt}
                  <input
                    aria-label="Ввод"
                    autoFocus={!shared}
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                  />
                </label>
                <button
                  disabled={
                    new TextEncoder().encode(input).length >
                    (language === "py" ? 4000 : 3960)
                  }
                >
                  Отправить
                </button>
              </form>
            )}
            {(prompt === null || frame.output) && (
              <DebugDetails
                expanded={expanded}
                toggle={(key) => action("expand", key)}
                pause={pause ?? undefined}
                output={frame.output}
              />
            )}
          </>
        )}
      </div>
      {!!points.length && (
        <div className="debug-points">
          <span>Точки остановки</span>
          {points.map((n) => (
            <button
              key={n}
              title="Убрать точку"
              onClick={() => action("point", n)}
            >
              {n} ×
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

type Expansion = { expanded: string[]; toggle?: (key: string) => void };
function Variables({
  items,
  path = "",
  expanded,
  toggle,
}: { items: Variable[]; path?: string } & Expansion) {
  return (
    <ul className="debug-tree">
      {items.map(([name, value, children], i) => {
        const key = path + "/" + i,
          open = expanded.includes(key);
        const content = (
          <>
            <span>{name}</span>
            <b>{value}</b>
          </>
        );
        return (
          <li key={key}>
            {children ? (
              <button
                type="button"
                disabled={!toggle}
                aria-expanded={open}
                onClick={() => toggle?.(key)}
              >
                {content}
              </button>
            ) : (
              <div>{content}</div>
            )}
            {children && open && (
              <Variables
                items={children}
                path={key}
                expanded={expanded}
                toggle={toggle}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}
function DebugDetails({
  pause,
  output,
  expanded,
  toggle,
}: { pause?: Pause; output: string } & Expansion) {
  return (
    <>
      {pause && (
        <>
          <h3>Переменные</h3>
          {pause.variables.length ? (
            <Variables
              items={pause.variables}
              expanded={expanded}
              toggle={toggle}
            />
          ) : (
            <p>Пока нет значений</p>
          )}
          <h3>Стек вызовов</h3>
          <code>
            {[...pause.stack]
              .reverse()
              .map((n) => (n === "<module>" ? "Программа" : n + "()"))
              .join("  →  ")}
          </code>
        </>
      )}
      <h3>Вывод</h3>
      <pre>{output || "—"}</pre>
    </>
  );
}
