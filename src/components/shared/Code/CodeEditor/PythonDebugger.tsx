import { useEffect, useMemo, useState } from "react";
import { EditorView } from "@codemirror/view";
import { useConsoleExecution } from "../../../../hooks/useConsoleExecution";
import {
  breakpoints,
  debugListener,
  debugProgram,
  flip,
  pausedLine,
  readEvents,
} from "./debugger";
import "./debug.css";

export default function PythonDebugger({
  view,
  width,
  onClose,
}: {
  view: EditorView;
  width: number;
  onClose: () => void;
}) {
  const {
    start,
    stop,
    send,
    isRunning,
    remaining,
    message,
    state,
    transcript,
  } = useConsoleExecution();
  const [points, setPoints] = useState(() => view.state.field(breakpoints));
  const [session, setSession] = useState({ doc: view.state.doc, marker: "" });
  const [sent, setSent] = useState(0);
  const [stopped, setStopped] = useState(false);
  const [input, setInput] = useState("");
  const data = useMemo(
    () => readEvents(transcript, session.marker, session.doc),
    [transcript, session],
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
            setPoints(u.state.field(breakpoints, false) ?? []);
            if (u.docChanged) stop();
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
    setSession({ doc: view.state.doc, marker });
    setStopped(false);
    setInput("");
    setSent(0);
    void start(debugProgram(view.state.doc.toString(), marker, points), "py");
  }
  function resume(mode?: string) {
    if (
      waiting &&
      send("input", mode ? JSON.stringify({ mode, points }) : input)
    ) {
      setSent(data.sequence);
      setInput("");
    }
  }
  const ready = state === "idle" || stale;
  const status = stale
    ? "Код изменился. Начните заново"
    : data.error
      ? "Ошибка"
      : line
        ? "Строка " + line
        : waiting
          ? "Ожидание ввода"
          : isRunning
            ? "Выполнение"
            : ready
              ? "Готово к запуску"
              : stopped
                ? "Остановлено"
                : state === "finished"
                  ? "Завершено"
                  : "Остановлено";
  return (
    <section className="python-debug" style={{ width: width + "%" }}>
      <header>
        <strong>Отладка Python</strong>
        <span>{isRunning && remaining > 0 && remaining + " с"}</span>
        <button aria-label="Закрыть отладку" onClick={onClose}>
          ×
        </button>
      </header>
      <div className="debug-actions">
        {!isRunning ? (
          <button className="accent" onClick={begin}>
            ▷ Начать
          </button>
        ) : (
          <>
            <button
              className="accent"
              disabled={!line || !waiting}
              onClick={() => resume("continue")}
            >
              ▷ Продолжить
            </button>
            <button
              disabled={!line || !waiting}
              title="Выполнить строку целиком"
              onClick={() => resume("next")}
            >
              Шаг
            </button>
            <button
              disabled={!line || !waiting}
              title="Шаг с заходом в функцию"
              onClick={() => resume("step")}
            >
              Войти
            </button>
            <button
              disabled={!waiting || !pause || pause.stack.length < 2}
              title="До выхода из функции"
              onClick={() => resume("out")}
            >
              Выйти
            </button>
            <button
              onClick={() => {
                setStopped(true);
                stop();
              }}
            >
              Стоп
            </button>
          </>
        )}
      </div>
      <div className="debug-body">
        <div role="status">{status}</div>
        {ready ? (
          <p>
            Нажмите на номер строки, чтобы поставить точку останова. Без точек
            выполнение остановится на первой строке кода.
          </p>
        ) : (
          <>
            {data.error && <pre className="debug-error">{data.error}</pre>}
            {!isRunning && state !== "finished" && (
              <pre className="debug-error">{message || "Сеанс прерван"}</pre>
            )}
            {pause && (
              <>
                <h3>Переменные</h3>
                {pause.variables.length ? (
                  <dl>
                    {pause.variables.map(([name, value], i) => (
                      <div key={i}>
                        <dt>{name}</dt>
                        <dd>{value}</dd>
                      </div>
                    ))}
                  </dl>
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
            <pre>{data.output || "—"}</pre>
            {waiting && data.prompt !== undefined && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  resume();
                }}
              >
                <label>
                  {data.prompt}
                  <input
                    aria-label="Ввод"
                    autoFocus
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                  />
                </label>
                <button
                  disabled={new TextEncoder().encode(input).length > 4000}
                >
                  Отправить
                </button>
              </form>
            )}
          </>
        )}
        {!!points.length && (
          <>
            <h3>Точки останова</h3>
            {points.map((n) => (
              <button
                key={n}
                title="Убрать точку"
                onClick={() => flip(view, n)}
              >
                {n} ×
              </button>
            ))}
          </>
        )}
      </div>
    </section>
  );
}
