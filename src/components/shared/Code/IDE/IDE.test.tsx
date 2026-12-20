import { StrictMode } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { EventEmitter } from "events";
import { TextEncoder } from "node:util";
import { api } from "../../../../services/api";
import type { SqlResult } from "../../../../types/task";
import { postToParent } from "../../../../utils/parentMessaging";
import IDE from "./IDE";

const mockHandleRunCode = jest.fn();
const mockOnSendCheck = jest.fn();
const mockSendChangeLanguage = jest.fn();
const mockSendEditMember = jest.fn();
const mockPostToParent = postToParent as jest.Mock;
const mockEmptySqlResults: SqlResult[] = [];
let mockSqlResults = mockEmptySqlResults;

jest.mock("@heroui/react", () => ({
  useDisclosure: () => {
    const { useState, useCallback } = jest.requireActual<typeof import("react")>("react");
    const [isOpen, setOpen] = useState(false);
    return {
      isOpen,
      onOpen: useCallback(() => setOpen(true), []),
      onOpenChange: setOpen,
      onClose: useCallback(() => setOpen(false), []),
    };
  },
}));
jest.mock("../../../../hooks/useCodeExecution", () => ({
  useCodeExecution: (options: unknown) => ({
    isRunning: false,
    sqlResults: mockSqlResults,
    handleRunCode: () => mockHandleRunCode(options),
    onSendCheck: mockOnSendCheck,
    setCurrentCode: jest.fn(),
  }),
}));
jest.mock("../../../../services/api", () => ({
  api: { getTask: jest.fn(), getSubmitCode: jest.fn() },
}));
jest.mock("../../../../utils/parentMessaging", () => ({
  postToParent: jest.fn(),
  resolveParentOrigin: () => "https://app.innoprog.ru",
}));
jest.mock("../CodeEditorSection/CodeEditorSection", () => ({
  __esModule: true,
  default: ({
    code,
    setCode,
    handleLanguageChange,
    language,
    languageLocked,
    webSocketData,
    collaborativeCodeSeed,
    canInitializeCollaborativeCode,
    desktopSinglePane,
    desktopStackedPane,
    desktopPaneSize,
    fileName,
  }: any) => (
    <section
      data-testid="editor"
      data-desktop-single-pane={String(Boolean(desktopSinglePane))}
      data-desktop-stacked-pane={String(Boolean(desktopStackedPane))}
      data-desktop-pane-size={desktopPaneSize}
      data-has-websocket={String(Boolean(webSocketData))}
      data-can-initialize={String(Boolean(canInitializeCollaborativeCode))}
      data-file-name={fileName || ""}
      data-language={language}
    >
      <span data-testid="editable-code">{code}</span>
      <span data-testid="collaborative-seed">{collaborativeCodeSeed}</span>
      <button onClick={() => setCode("changed")}>change-code</button>
      <button disabled={languageLocked} onClick={() => handleLanguageChange("js")}>change-language</button>
    </section>
  ),
}));
jest.mock("../OutputSection/OutputSection", () => ({
  __esModule: true,
  default: ({
    htmlPreview,
    desktopSinglePane,
    desktopStackedPane,
    activeTab,
    output,
    sqlResults,
    status,
  }: any) => (
    <div
      data-testid="output"
      data-desktop-single-pane={String(Boolean(desktopSinglePane))}
      data-desktop-stacked-pane={String(Boolean(desktopStackedPane))}
      data-active-tab={activeTab}
      data-status={status}
    >
      {htmlPreview}
      {output}
      {sqlResults?.map((result: SqlResult, index: number) => {
        const { default: SqlResultTable } = jest.requireActual("../OutputSection/SqlResultTable");
        return <SqlResultTable key={index} result={result} number={index + 1} />;
      })}
    </div>
  ),
}));
jest.mock("../SubmitModal/SubmitModal", () => ({
	__esModule: true,
	default: ({ showNextAction, onNext, onApply, isOpen, inputData, setInputData, setIsInputData }: any) => (
		<div data-testid="submit-modal">
			{showNextAction ? <button onClick={onNext}>modal-next</button> : null}
			{isOpen ? <>
				<textarea aria-label="Входные данные" value={inputData} onChange={event => {
					setIsInputData(true);
					setInputData(event.target.value);
				}} />
				<button onClick={onApply}>batch-run</button>
			</> : null}
		</div>
	),
}));
jest.mock("../TaskDescription/TaskDescription", () => ({
  __esModule: true,
  default: ({ task, desktopSidebar, desktopWidth, restrictSelection }: any) => (
    <div
      data-testid="task"
      data-restrict-selection={String(restrictSelection)}
      data-desktop-sidebar={String(Boolean(desktopSidebar))}
      data-desktop-width={desktopWidth}
    >
      {task?.title}
    </div>
  ),
}));
jest.mock("../Resizer/Resizer", () => ({
  __esModule: true,
  default: ({ onResize, orientation = "vertical" }: any) => (
    <button
      data-testid={`resizer-${orientation}`}
      onClick={() => onResize(60)}
    >
      resize
    </button>
  ),
}));
jest.mock("../../Header/Header", () => ({
  __esModule: true, default: () => <header>header</header>,
}));
jest.mock("../../Footer/Footer", () => ({
  __esModule: true,
  default: ({
    onRunCode,
    onSubmitCheck,
    desktopTaskMode,
    compactEmbedded,
    setActiveTab,
    isRunning,
    blockedReason,
    submitOnly,
    onPrimaryAction,
    runModeSelector,
  }: any) => (
    <footer
      data-submit-only={String(Boolean(submitOnly))}
      data-compact-embedded={String(Boolean(compactEmbedded))}
      data-desktop-task-mode={String(Boolean(desktopTaskMode))
      }
      data-action-disabled={String(Boolean(isRunning || blockedReason))}
    >
      {runModeSelector}
      <button onClick={onRunCode}>run</button>
      <button onClick={onSubmitCheck}>submit</button>
      <button onClick={onPrimaryAction}>primary</button>
      <button onClick={() => setActiveTab("output")}>show-output</button>
    </footer>
  ),
}));
jest.mock("../../Room/Loader/Loader", () => ({
  __esModule: true,
  EditorSkeleton: ({ message }: any) => <div role="status">{message}</div>,
  default: ({ message }: any) => <div data-testid="loader">{message}</div>,
}));
jest.mock("../../Room/StartFormModal/StartFormModal", () => ({
  __esModule: true,
  default: ({ onSendForm }: any) => (
    <button onClick={() => onSendForm("Alice")}>start-form</button>
  ),
}));

const socketData = (overrides: Record<string, unknown> = {}) => ({
  socket: null,
  isConnected: true,
  isJoinedRoom: true,
  connectionError: null,
  roomMembers: [{ telegramId: "123", online: true, isYourself: true }],
  cursors: new Map(),
  selections: new Map(),
  myUserColor: "#fff",
  roomPermissions: {
    studentCursorEnabled: true,
    studentSelectionEnabled: true,
    studentEditCodeEnabled: true,
  },
  completeSession: jest.fn(),
  sendCursorPosition: jest.fn(),
  sendSelection: jest.fn(),
  sendEditMember: mockSendEditMember,
  sendRoomPermissions: jest.fn(),
  sendChangeLanguage: mockSendChangeLanguage,
  completed: false,
  isTeacher: true,
  ...overrides,
}) as any;

describe("IDE", () => {
  beforeAll(() => {
    Object.defineProperty(global, "TextEncoder", { value: TextEncoder, configurable: true });
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockHandleRunCode.mockReset();
    mockSqlResults = mockEmptySqlResults;
    localStorage.clear();
    sessionStorage.clear();
    Object.defineProperty(window, "self", {
      configurable: true,
      value: window,
    });
    window.history.replaceState({}, "", "/?telegramId=123");
  });

  const roomEvent = (value: unknown) => ({ roomId: "room-sql", revision: 0, value });
  const roomBatchRun = (id: string, state: string, batch?: object) => ({
    id, mode: "batch", snapshot: { state, chunks: [], message: "", exitCode: null, deadline: 0, batch },
    draftVersion: 0, eof: false, cursors: [],
  });
  const sqlBatch = { input: "", output: "", status: "idle", mismatch: null };
  const sqlTables = [
    { columns: ["id", "name"], rows: [["42", null]], numeric_columns: [[0]] },
    { columns: ["empty"], rows: [] },
  ];

  function batchRoomSocket(run: ReturnType<typeof roomBatchRun> | null) {
    const events = new EventEmitter();
    const updates = jest.fn();
    const request = jest.fn();
    let runs = 0;
    const socket = {
      connected: true,
      on: events.on.bind(events),
      off: events.off.bind(events),
      emit(_event: string, payload: any, reply?: (error: null, result: unknown) => void) {
        request(payload.action);
        if (payload.action === "read") reply?.(null, { ok: true, enabled: true, run });
        expect(payload.action).not.toBe("intro");
        if (payload.action === "start") {
          const id = `batch-run-${++runs}`;
          events.emit("room-console:state", roomEvent(roomBatchRun(id, "connecting")));
          reply?.(null, { ok: true, id });
        }
        if (payload.action === "update") {
          updates(payload.id, payload.snapshot);
          const { state, batch } = payload.snapshot;
          events.emit("room-console:state", roomEvent(roomBatchRun(payload.id, state, batch)));
        }
      },
      timeout() { return this; },
    };
    return { events, request, updates, webSocketData: socketData({ socket }) };
  }

  it("shows console connection progress before the room acknowledges the start", async () => {
    window.history.replaceState({}, "", "/?roomId=room-console&lang=py");
    const events = new EventEmitter();
    let acknowledge: (() => void) | undefined;
    const socket = {
      connected: true,
      on: events.on.bind(events),
      off: events.off.bind(events),
      emit(_event: string, payload: {action: string}, reply?: (error: null, result: unknown) => void) {
        if (payload.action === "read") reply?.(null, { ok: true, enabled: true, run: null });
        expect(payload.action).not.toBe("intro");
        if (payload.action === "start") acknowledge = () => reply?.(null, { ok: false });
      },
      timeout() { return this; },
    };
    render(<IDE telegramId="123" webSocketData={socketData({ socket })} />);
    fireEvent.click(screen.getByText("primary"));
    expect(acknowledge).toBeDefined();
    expect(screen.getByText("Подключение…")).toBeVisible();
    expect(screen.getByRole("contentinfo")).toHaveAttribute("data-action-disabled", "true");
    expect(screen.getByRole("button", { name: /Остановить/ })).toBeDisabled();
    await act(async () => acknowledge?.());
    expect(screen.queryByText("Подключение…")).not.toBeInTheDocument();
    expect(screen.getByRole("contentinfo")).toHaveAttribute("data-action-disabled", "false");
  });

  it.each(["teacher", "student"])("opens batch input only for the %s who starts the run", async role => {
    window.history.replaceState({}, "", "/?roomId=room-sql&lang=py");
    const { request, updates, webSocketData } = batchRoomSocket(null);
    const teacher = render(<IDE telegramId="123" webSocketData={webSocketData} />);
    const student = render(<IDE telegramId="456" webSocketData={{ ...webSocketData, isTeacher: false }} />);
    const actor = within((role === "teacher" ? teacher : student).container);
    const observer = within((role === "teacher" ? student : teacher).container);

    const batch = actor.getByRole("button", { name: "С входными данными" });
    fireEvent.click(actor.getByRole("button", { name: "Консоль" }));
    expect(batch).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(batch);
    expect(batch).toHaveAttribute("aria-pressed", "true");
    expect(actor.queryByLabelText("Входные данные")).not.toBeInTheDocument();
    fireEvent.click(actor.getByText("primary"));
    fireEvent.change(actor.getByRole("textbox", { name: "Входные данные" }), { target: { value: "Артемий" } });
    expect(observer.queryByRole("textbox", { name: "Входные данные" })).not.toBeInTheDocument();
    expect(request).not.toHaveBeenCalledWith("batch-open");
    expect(updates).not.toHaveBeenCalled();

    mockHandleRunCode.mockImplementation(async ({ inputData, setOutput, setRunInputData }) => {
      setRunInputData(inputData);
      setOutput(`Привет, ${inputData}!`);
    });
    fireEvent.click(actor.getByText("batch-run"));

    await waitFor(() => {
      expect(actor.getByTestId("output")).toHaveTextContent("Привет, Артемий!");
      expect(observer.getByTestId("output")).toHaveTextContent("Привет, Артемий!");
    });
    expect(observer.queryByText("batch-run")).not.toBeInTheDocument();
    expect(updates).toHaveBeenLastCalledWith("batch-run-1", expect.objectContaining({
      state: "finished",
      batch: expect.objectContaining({ input: "Артемий", output: "Привет, Артемий!" }),
    }));
  });

  it("renders the shared tables on join and replaces them on the next run or SQL error", () => {
    window.history.replaceState({}, "", "/?roomId=room-sql&lang=sql");
    mockSqlResults = [{ columns: ["private_id"], rows: [["90210"]] }];
    const { events, webSocketData } = batchRoomSocket(roomBatchRun("previous", "finished", {
      ...sqlBatch, sqlResults: sqlTables,
    }));
    render(<IDE telegramId="123" webSocketData={webSocketData} />);
    expect(screen.getByTestId("output")).toHaveAttribute("data-active-tab", "output");
    expect(screen.getByRole("table", { name: "Результат запроса 1" })).toHaveTextContent("42NULL");
    expect(screen.getByRole("table", { name: "Результат запроса 2" })).toHaveTextContent("empty");
    expect(screen.getByText("Нет строк")).toBeInTheDocument();
    act(() => { events.emit("room-console:state", roomEvent(roomBatchRun("next", "connecting"))); });
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText("90210")).toBeNull();
    act(() => {
      events.emit("room-console:state", roomEvent(roomBatchRun("next", "finished", {
        ...sqlBatch, output: "Ошибка SQL", status: "error",
      })));
    });
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByTestId("output")).toHaveAttribute("data-status", "error");
    expect(screen.getByText("Ошибка SQL")).toBeInTheDocument();
  });

  it.each([
    { name: "SQL tables", results: sqlTables, expected: { sqlResults: sqlTables } },
    {
      name: "a notice for oversized SQL tables",
      results: [{ columns: ["large"], rows: [["я".repeat(270_000)]] }],
      expected: { output: expect.stringContaining("превышает лимит"), sqlResults: undefined },
    },
  ])("publishes $name only for the finished run that produced them", async ({ results, expected }) => {
    window.history.replaceState({}, "", "/?roomId=room-sql&lang=sql");
    const { events, updates, webSocketData } = batchRoomSocket(null);
    let finish!: () => void;
    mockHandleRunCode.mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
    mockSqlResults = [{ columns: ["stale"], rows: [["stale"]] }];
    const { rerender } = render(<IDE telegramId="123" webSocketData={webSocketData} />);
    fireEvent.click(screen.getByText("primary"));
    fireEvent.click(screen.getByText("batch-run"));
    await waitFor(() => expect(updates).toHaveBeenLastCalledWith("batch-run-1", expect.objectContaining({ state: "running" })));
    expect(updates.mock.calls.every(([, snapshot]) => !snapshot.batch)).toBe(true);
    expect(screen.queryByRole("table")).toBeNull();

    await act(async () => {
      mockSqlResults = results;
      finish();
      rerender(<IDE telegramId="123" webSocketData={webSocketData} />);
    });
    expect(updates).toHaveBeenLastCalledWith("batch-run-1", expect.objectContaining({
      state: "finished", batch: expect.objectContaining(expected),
    }));
    if (expected.output) {
      expect(screen.queryByRole("table")).toBeNull();
      expect(screen.getByTestId("output")).toHaveTextContent("превышает лимит");
    }
    act(() => { events.emit("room-console:state", roomEvent(roomBatchRun("another-user", "connecting"))); });
    expect(updates.mock.calls.every(([id]) => id === "batch-run-1")).toBe(true);
    mockHandleRunCode.mockReset();
  });

  it("accepts viewport mode only from the trusted parent for the current task", async () => {
    Object.defineProperty(window, "self", { configurable: true, value: {} });
    window.history.replaceState({}, "", "/?client_id=123&task_id=10030&answer_id=a&platforma=app");
    (api.getTask as jest.Mock).mockResolvedValue({ id: 10030, answers: [{}] });
    (api.getSubmitCode as jest.Mock).mockResolvedValue({ status: "success", code: "", has_saved_code: false });
    const { container } = render(<IDE telegramId="123" />);
    await waitFor(() => expect(container.querySelector("footer")).not.toBeNull());
    const message = (origin: string, taskId = 10030, expanded = true, source = window) => {
      fireEvent(window, new MessageEvent("message", {origin, source, data: {
        source: "innoprog-platform", type: "innoprog:ide-viewport", version: 1, taskId, expanded,
      }}));
    };
    expect(container.querySelector("footer")).toHaveAttribute("data-compact-embedded", "true");
    message("https://wrong.test");
    message("https://app.innoprog.ru", 777);
    expect(container.querySelector("footer")).toHaveAttribute("data-compact-embedded", "true");
    message("https://app.innoprog.ru");
    expect(container.querySelector("footer")).toHaveAttribute("data-compact-embedded", "false");
    message("https://app.innoprog.ru", 10030, false);
    expect(container.querySelector("footer")).toHaveAttribute("data-compact-embedded", "true");
  });

  it.each([false, true])("applies the requested task selection restriction (%s)", async (restricted) => {
    const selectionParam = restricted ? "&restrict_task_selection=1" : "";
    window.history.replaceState({}, "", `/?client_id=123&task_id=10030&answer_id=a&platforma=app${selectionParam}`);
    (api.getTask as jest.Mock).mockResolvedValue({ id: 10030, title: "Copy selection fixture", answers: [{}] });
    (api.getSubmitCode as jest.Mock).mockResolvedValue({ status: "success", has_saved_code: false });
    render(<IDE telegramId="123" />);
    await waitFor(() => expect(api.getTask).toHaveBeenCalled());
    expect(screen.getByTestId("task")).toHaveAttribute("data-restrict-selection", String(restricted));
  });

  it("opens parameters on the first standalone run and waits for confirmation", async () => {
    render(<IDE telegramId="123" />);
    fireEvent.click(screen.getByText("change-code"));
    const batch = screen.getByRole("button", { name: "Параметры" });
    fireEvent.click(screen.getByRole("button", { name: "Консоль" }));
    expect(batch).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(batch);
    expect(batch).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByLabelText("Входные данные")).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("primary"));
    expect(mockHandleRunCode).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Входные данные"), { target: { value: "42" } });
    fireEvent.click(screen.getByText("batch-run"));
    await waitFor(() => expect(mockHandleRunCode).toHaveBeenCalledTimes(1));
    expect(mockHandleRunCode).toHaveBeenCalledWith(expect.objectContaining({ inputData: "42" }));
  });

  it("restores free code on reload and keeps it out of rooms", () => {
    const first = render(<IDE telegramId="123" />);
    fireEvent.click(screen.getByText("change-code"));
    first.unmount();
    const restored = render(<IDE telegramId="123" />);
    expect(screen.getByTestId("editable-code")).toHaveTextContent("changed");
    restored.unmount();
    window.history.replaceState({}, "", "/?roomId=room-a");
    render(<IDE telegramId="123" />);
    expect(screen.getByTestId("editable-code")).not.toHaveTextContent("changed");
  });

  it("renders standalone editor, runs actions and remembers resizing", () => {
    render(<IDE telegramId="123" />);
    expect(screen.getByText("header")).toBeInTheDocument();
    fireEvent.click(screen.getByText("run"));
    expect(mockHandleRunCode).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("submit"));
    expect(mockOnSendCheck).toHaveBeenCalled();
    fireEvent.click(screen.getByText("resize"));
    expect(localStorage.getItem("innoprog-editor-width")).toBe("60");
    const split = screen.getByTestId("editor").closest(".ide-console-split") as HTMLElement;
    expect(split.style.getPropertyValue("--ide-console-editor-share")).toBe("60fr");
    expect(split.style.getPropertyValue("--ide-console-output-share")).toBe("40fr");
    fireEvent.click(screen.getByText("change-code"));
    expect(screen.getByText("changed")).toBeInTheDocument();
  });

  it.each([{ ctrlKey: true }, { metaKey: true }])(
    "opens parameters from the focused editor before its own Enter handler with %j",
    async (modifier) => {
      render(<IDE telegramId="123" />);
      const editor = screen.getByTestId("editor");
      const editorEnterHandler = jest.fn((event: KeyboardEvent) => {
        const wasPrevented = event.defaultPrevented;
        if (!wasPrevented) event.preventDefault();
        return wasPrevented;
      });
      editor.addEventListener("keydown", editorEnterHandler);

      fireEvent.keyDown(editor, { key: "Enter", ...modifier });
      expect(await screen.findByLabelText("Входные данные")).toBeInTheDocument();
      expect(editorEnterHandler).toHaveReturnedWith(true);

      fireEvent.keyDown(editor, { key: "Enter", repeat: true, ...modifier });
      expect(mockHandleRunCode).not.toHaveBeenCalled();
    },
  );

  it("does not render synchronization notifications", () => {
    window.history.replaceState({}, "", "/?telegramId=123&roomId=room-1");
    render(<IDE telegramId="123" webSocketData={socketData({
      connectionError: "Не удается восстановить связь с сервером",
      codeSyncState: "synchronized",
      showSyncSuccess: true,
      hasDurableStorageError: true,
      isPersistRetrying: true,
    })} />);

    expect(screen.queryByText("Изменения синхронизированы")).toBeNull();
    expect(screen.queryByText("Не удалось сохранить изменения на устройстве — не закрывайте страницу")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it.each([false, true])("submits embedded Java from the editable starter without a public example (multiple tests: %s)", async (hasMultipleTests) => {
    Object.defineProperty(window, "self", { configurable: true, value: {} });
    window.history.replaceState({}, "", "/?client_id=123&task_id=330006&lang=java&platforma=app");
    (api.getTask as jest.Mock).mockResolvedValue({
      id: 330006,
      title: "Point",
      editable_starter_code: "class Point {}",
      has_multiple_tests: hasMultipleTests,
      has_public_example: false,
      answers: [],
    });
    (api.getSubmitCode as jest.Mock).mockResolvedValue({ code: "", has_saved_code: false });

    render(<IDE telegramId="123" />);

    await waitFor(() => expect(screen.getByTestId("editable-code")).toHaveTextContent("class Point {}"));
    expect(screen.getByRole("contentinfo")).toHaveAttribute("data-submit-only", "true");
    fireEvent.click(screen.getByText("change-code"));
    expect(screen.getByTestId("editable-code")).toHaveTextContent("changed");
    fireEvent.click(screen.getByText("primary"));

    expect(mockOnSendCheck).toHaveBeenCalledTimes(1);
    expect(mockHandleRunCode).not.toHaveBeenCalled();
  });

  it("loads a task and previously submitted code", async () => {
    window.history.replaceState(
      {}, "", "/?telegramId=123&task_id=7&answer_id=a&lang=py",
    );
    (api.getTask as jest.Mock).mockResolvedValue({
      title: "Task", answers: [{ code_before: "", code_after: "" }, {}],
    });
    (api.getSubmitCode as jest.Mock).mockResolvedValue({ code: "saved" });
    render(<IDE telegramId="123" />);
    await screen.findByText("Task");
    await screen.findByText("saved");
    expect(api.getSubmitCode).toHaveBeenCalledWith("a", 123, 7);
    expect(screen.getByTestId("task")).toHaveAttribute(
      "data-desktop-sidebar",
      "true",
    );
    expect(screen.getByTestId("task")).toHaveAttribute(
      "data-desktop-width",
      "38",
    );
    expect(screen.getByTestId("editor")).toHaveAttribute(
      "data-desktop-stacked-pane",
      "true",
    );
    expect(screen.getByTestId("output")).toHaveAttribute(
      "data-desktop-stacked-pane",
      "true",
    );
    expect(screen.getByTestId("editor")).toHaveAttribute(
      "data-desktop-pane-size",
      "100",
    );
    expect(screen.queryByTestId("resizer-horizontal")).toBeNull();
    expect(screen.getByRole("contentinfo")).toHaveAttribute(
      "data-desktop-task-mode",
      "true",
    );
    fireEvent.click(screen.getByText("resize"));
    expect(localStorage.getItem("innoprog-task-panel-width")).toBe("60");

    fireEvent.click(screen.getByText("show-output"));
    expect(screen.getByTestId("editor")).toHaveAttribute(
      "data-desktop-pane-size",
      "58",
    );
    expect(screen.getByTestId("output")).toHaveAttribute(
      "data-active-tab",
      "output",
    );
    expect(screen.getByTestId("resizer-horizontal")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("resizer-horizontal"));
    expect(localStorage.getItem("innoprog-task-editor-height")).toBe("60");
  });

  it("opens an attached starter file when no submitted code exists", async () => {
    window.history.replaceState(
      {}, "", "/?telegramId=123&task_id=80026&answer_id=a&lang=py",
    );
    (api.getTask as jest.Mock).mockResolvedValue({
      id: 80026,
      title: "Complete the file",
      type: "Дополнение кода",
      initial_code: "from sklearn.datasets import load_wine\n\nX = wine.data",
      answers: [{ code_before: "", code_after: "" }],
    });
    (api.getSubmitCode as jest.Mock).mockResolvedValue({
      code: "\n# Напишите код здесь\n\n",
      has_saved_code: false,
    });

    render(<IDE telegramId="123" />);

    await screen.findByText("Complete the file");
    await waitFor(() => expect(api.getSubmitCode).toHaveBeenCalled());
    expect(screen.getByTestId("editable-code")).toHaveTextContent("");
    expect(screen.queryByText(/Напишите код здесь/)).toBeNull();
  });

  it.each([false, true])("loads the editable starter or saved answer (saved: %s)", async (saved) => {
    window.history.replaceState(
      {}, "", "/?telegramId=123&task_id=80026&answer_id=a&lang=py",
    );
    (api.getTask as jest.Mock).mockResolvedValue({
      id: 80026,
      title: "Complete the file",
      type: "Дополнение кода",
      editable_starter_code: "starter code",
      answers: [{ code_before: "", code_after: "" }],
    });
    (api.getSubmitCode as jest.Mock).mockResolvedValue({
      code: saved ? "student solution" : "# Напишите код здесь",
      has_saved_code: saved,
    });

    render(<IDE telegramId="123" />);

    const expected = saved ? "student solution" : "starter code";
    await waitFor(() => expect(screen.getByTestId("editable-code")).toHaveTextContent(expected));
    fireEvent.click(screen.getByText("change-code"));
    expect(screen.getByTestId("editable-code")).toHaveTextContent("changed");
  });

  it("loads submitted code when the app supplies an inactive socket facade", async () => {
    let resolveCode: (value: unknown) => void = () => undefined;
    const codePromise = new Promise((resolve) => {
      resolveCode = resolve;
    });
    window.history.replaceState(
      {}, "", "/?telegramId=123&task_id=7&answer_id=a&lang=py",
    );
    (api.getTask as jest.Mock).mockResolvedValue({
      id: 7,
      title: "Task",
      answers: [{ code_before: "", code_after: "" }],
    });
    (api.getSubmitCode as jest.Mock).mockReturnValue(codePromise);

    render(<IDE telegramId="123" webSocketData={socketData()} />);
    expect(screen.getByTestId("editor")).toHaveAttribute(
      "data-has-websocket",
      "false",
    );

    await act(async () => {
      resolveCode({ code: "restored answer" });
      await codePromise;
    });
    expect(screen.getByText("restored answer")).toBeInTheDocument();
  });

  it("announces embedded readiness only after both task and initial code are loaded", async () => {
    let resolveTask: (value: unknown) => void = () => undefined;
    let resolveCode: (value: unknown) => void = () => undefined;
    const taskPromise = new Promise((resolve) => {
      resolveTask = resolve;
    });
    const codePromise = new Promise((resolve) => {
      resolveCode = resolve;
    });

    Object.defineProperty(window, "self", {
      configurable: true,
      value: {},
    });
    window.history.replaceState(
      {},
      "",
      "/?telegramId=123&task_id=7&answer_id=a&lang=py&platforma=app",
    );
    (api.getTask as jest.Mock).mockReturnValue(taskPromise);
    (api.getSubmitCode as jest.Mock).mockReturnValue(codePromise);

    render(<StrictMode><IDE telegramId="123" /></StrictMode>);
    await waitFor(() => expect(api.getSubmitCode).toHaveBeenCalledWith("a", 123, 7));
    expect(api.getSubmitCode).toHaveBeenCalledTimes(1);
    expect(api.getTask).toHaveBeenCalledTimes(1);
    expect(mockPostToParent).not.toHaveBeenCalled();

    await act(async () => {
      resolveCode({ code: "saved" });
      await codePromise;
    });
    expect(mockPostToParent).not.toHaveBeenCalled();

    await act(async () => {
      resolveTask({
        id: 7,
        title: "Task",
        answers: [{ code_before: "", code_after: "" }, {}],
      });
      await taskPromise;
    });

    await waitFor(() => {
      expect(mockPostToParent).toHaveBeenCalledWith({
        source: "innoprog-ide",
        type: "ide-ready",
        event: "task-rendered",
        taskId: 7,
        language: "py",
        ready: true,
      });
    });
    expect(mockPostToParent).toHaveBeenCalledTimes(1);
  });

  it("requests the next platform task from the successful result action", async () => {
    Object.defineProperty(window, "self", {
      configurable: true,
      value: {},
    });
    window.history.replaceState(
      {},
      "",
      "/?telegramId=123&task_id=230024&answer_id=a&lang=java&platforma=app",
    );
    (api.getTask as jest.Mock).mockResolvedValue({
      id: 230024,
      title: "Task",
      answers: [{ code_before: "", code_after: "" }, {}],
    });
    (api.getSubmitCode as jest.Mock).mockResolvedValue({ code: "saved" });

    render(<IDE telegramId="123" />);
    await screen.findByText("Task");
    fireEvent.click(screen.getByText("modal-next"));

    expect(mockPostToParent).toHaveBeenCalledWith({
      source: "innoprog-ide",
      type: "task-next-requested",
      event: "advance-to-next-task",
      taskId: 230024,
    });
  });

  it("keeps HTML tasks and standalone IDE in the existing split mode", async () => {
    window.history.replaceState(
      {},
      "",
      "/?telegramId=123&task_id=9&lang=html",
    );
    (api.getTask as jest.Mock).mockResolvedValue({
      title: "HTML task",
      answers: [{}],
    });
    render(<IDE telegramId="123" />);
    await screen.findByText("HTML task");
    expect(screen.getByTestId("task")).toHaveAttribute(
      "data-desktop-sidebar",
      "false",
    );
    expect(screen.getByTestId("editor")).toHaveAttribute(
      "data-desktop-single-pane",
      "false",
    );
    expect(screen.getByRole("contentinfo")).toHaveAttribute(
      "data-desktop-task-mode",
      "false",
    );
  });

  it.each([
    ["360145", "dockerfile"],
    ["360154", "yaml"],
    ["360156", "yaml"],
  ])(
    "submits task %s as %s with Ctrl+Enter without running it",
    async (taskId, language) => {
      window.history.replaceState(
        {},
        "",
        `/?telegramId=123&task_id=${taskId}&answer_id=a&lang=py`,
      );
      (api.getTask as jest.Mock).mockResolvedValue({
        id: Number(taskId),
        title: "Docker configuration",
        answers: [{ code_before: "", code_after: "" }],
      });
      (api.getSubmitCode as jest.Mock).mockResolvedValue({ code: "saved" });

      render(<IDE telegramId="123" />);
      await screen.findByText("Docker configuration");
      await screen.findByText("saved");
      expect(screen.getByTestId("editor")).toHaveAttribute("data-language", language);
      await waitFor(() => expect(screen.getByRole("contentinfo")).toHaveAttribute(
        "data-action-disabled",
        "false",
      ));
      fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });

      await waitFor(() => expect(mockOnSendCheck).toHaveBeenCalledTimes(1));
      expect(mockHandleRunCode).not.toHaveBeenCalled();
    },
  );

  it("does not submit a configuration task before task and code hydration", async () => {
    let resolveTask: (value: unknown) => void = () => undefined;
    let resolveCode: (value: unknown) => void = () => undefined;
    window.history.replaceState(
      {},
      "",
      "/?telegramId=123&task_id=360145&answer_id=a&lang=py",
    );
    (api.getTask as jest.Mock).mockReturnValue(new Promise((resolve) => {
      resolveTask = resolve;
    }));
    (api.getSubmitCode as jest.Mock).mockReturnValue(new Promise((resolve) => {
      resolveCode = resolve;
    }));

    render(<IDE telegramId="123" />);
    fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });
    expect(mockOnSendCheck).not.toHaveBeenCalled();

    await act(async () => {
      resolveTask({
        id: 360145,
        title: "Docker configuration",
        answers: [{ code_before: "", code_after: "" }],
      });
    });
    await screen.findByText("Docker configuration");
    fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });
    expect(mockOnSendCheck).not.toHaveBeenCalled();

    await act(async () => {
      resolveCode({ code: "FROM alpine", has_saved_code: true });
    });
    await screen.findByText("FROM alpine");
    await waitFor(() => expect(screen.getByRole("contentinfo")).toHaveAttribute(
      "data-action-disabled",
      "false",
    ));
    fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(mockOnSendCheck).toHaveBeenCalledTimes(1));
    expect(mockHandleRunCode).not.toHaveBeenCalled();
  });

  it("reports saved-code failure to the platform instead of leaving its loader forever", async () => {
    Object.defineProperty(window, "self", { configurable: true, value: {} });
    window.history.replaceState({}, "", "/?client_id=123&task_id=10030&answer_id=a&platforma=app");
    (api.getTask as jest.Mock).mockResolvedValue({ id: 10030, title: "Операции со списками", answers: [{}] });
    (api.getSubmitCode as jest.Mock).mockRejectedValue(new Error("network"));
    render(<IDE telegramId="123" />);
    await waitFor(() => expect(mockPostToParent).toHaveBeenCalledWith(expect.objectContaining({
      type: "ide-load-error", event: "saved-code-load-failed", taskId: 10030, ready: false,
    })));
    expect(mockPostToParent).not.toHaveBeenCalledWith(expect.objectContaining({ type: "ide-ready" }));
    expect(screen.getByRole("contentinfo")).toHaveAttribute("data-action-disabled", "true");
  });

  it("keeps configuration submission blocked when saved-code hydration fails", async () => {
    window.history.replaceState(
      {},
      "",
      "/?telegramId=123&task_id=360145&answer_id=a",
    );
    (api.getTask as jest.Mock).mockResolvedValue({
      id: 360145,
      title: "Docker configuration",
      answers: [{ code_before: "", code_after: "" }],
    });
    (api.getSubmitCode as jest.Mock).mockRejectedValue(new Error("network"));

    render(<IDE telegramId="123" />);
    await screen.findByText("Docker configuration");
    await waitFor(() => expect(api.getSubmitCode).toHaveBeenCalled());
    expect(screen.getByRole("contentinfo")).toHaveAttribute(
      "data-action-disabled",
      "true",
    );

    fireEvent.click(screen.getByText("primary"));
    fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });
    expect(mockOnSendCheck).not.toHaveBeenCalled();
    expect(mockHandleRunCode).not.toHaveBeenCalled();
  });

  it("keeps submission blocked for a fulfilled hydration error payload", async () => {
    window.history.replaceState(
      {},
      "",
      "/?telegramId=123&task_id=360145&answer_id=a",
    );
    (api.getTask as jest.Mock).mockResolvedValue({
      id: 360145,
      title: "Docker configuration",
      answers: [{ code_before: "", code_after: "" }],
    });
    (api.getSubmitCode as jest.Mock).mockResolvedValue({
      status: "error",
      message: "backend failed",
    });

    render(<IDE telegramId="123" />);
    await screen.findByText("Docker configuration");
    await waitFor(() => expect(api.getSubmitCode).toHaveBeenCalled());
    expect(screen.getByRole("contentinfo")).toHaveAttribute(
      "data-action-disabled",
      "true",
    );
    fireEvent.click(screen.getByText("primary"));
    fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });
    expect(mockOnSendCheck).not.toHaveBeenCalled();
  });

  it("uses server presentation metadata for rebuilt configuration tasks", async () => {
    window.history.replaceState(
      {},
      "",
      "/?telegramId=123&task_id=361376&answer_id=a&lang=py",
    );
    (api.getTask as jest.Mock).mockResolvedValue({
      id: 361376,
      title: "Compose configuration",
      submission_ui: "ide",
      editor_language: "yaml",
      answers: [{ code_before: "", code_after: "" }],
    });
    (api.getSubmitCode as jest.Mock).mockResolvedValue({
      code: "services: {}",
      has_saved_code: true,
    });

    render(<IDE telegramId="123" />);
    await screen.findByText("services: {}");
    expect(screen.getByTestId("editor")).toHaveAttribute("data-file-name", "");
    await waitFor(() => expect(screen.getByRole("contentinfo")).toHaveAttribute(
      "data-action-disabled",
      "false",
    ));
    fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });

    await waitFor(() => expect(mockOnSendCheck).toHaveBeenCalledTimes(1));
    expect(mockHandleRunCode).not.toHaveBeenCalled();
  });

  it("single-flights a mixed footer and keyboard submission", async () => {
    let resolveSubmission: () => void = () => undefined;
    mockOnSendCheck.mockReturnValueOnce(new Promise<void>((resolve) => {
      resolveSubmission = resolve;
    }));
    window.history.replaceState(
      {},
      "",
      "/?telegramId=123&task_id=360145&answer_id=a",
    );
    (api.getTask as jest.Mock).mockResolvedValue({
      id: 360145,
      title: "Docker configuration",
      answers: [{ code_before: "", code_after: "" }],
    });
    (api.getSubmitCode as jest.Mock).mockResolvedValue({
      code: "FROM alpine",
      has_saved_code: true,
    });

    render(<IDE telegramId="123" />);
    await screen.findByText("FROM alpine");
    await waitFor(() => expect(screen.getByRole("contentinfo")).toHaveAttribute(
      "data-action-disabled",
      "false",
    ));
    fireEvent.click(screen.getByText("primary"));
    fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });
    expect(mockOnSendCheck).toHaveBeenCalledTimes(1);

    await act(async () => resolveSubmission());
  });

  it("uses joined room code, synchronizes username and language", () => {
    localStorage.setItem("innoprog-username", "Alice");
    window.history.replaceState({}, "", "/?roomId=r1&telegramId=123&lang=py");
    const data = socketData({
      joinedCode: "room code",
      language: "js",
      roomMembers: [{ telegramId: "123", online: true, isYourself: true, username: "" }],
    });
    render(<IDE telegramId="123" webSocketData={data} />);
    expect(screen.getByText("room code")).toBeInTheDocument();
    expect(mockSendEditMember).toHaveBeenCalledWith("Alice");
    fireEvent.click(screen.getByText("change-language"));
    expect(mockSendChangeLanguage).toHaveBeenCalledWith("js");
  });

  it("renders room run controls from the confirmed language even while the URL lags", () => {
    window.history.replaceState({}, "", "/?roomId=r1&telegramId=123&lang=cpp");
    const room = (language: string) => (
      <IDE telegramId="123" webSocketData={socketData({ language })} />
    );
    const { rerender } = render(room("cpp"));
    expect(screen.getByRole("group", { name: "Режим запуска" })).toBeInTheDocument();

    rerender(room("sql"));
    expect(screen.getByTestId("editor")).toHaveAttribute("data-language", "sql");
    expect(screen.queryByRole("group", { name: "Режим запуска" })).toBeNull();

    window.history.replaceState({}, "", "/?roomId=r1&telegramId=123&lang=sql");
    rerender(room("cpp"));
    expect(screen.getByRole("group", { name: "Режим запуска" })).toBeInTheDocument();
  });

  it("allows a language change after a platform task is selected", () => {
    window.history.replaceState({}, "", "/?roomId=r1&telegramId=123");
    const lesson = {
      revision: 1,
      language: "py",
      task: { platformId: 42, title: "Задача", language: "py" },
    };
    const { rerender } = render(<IDE telegramId="123" webSocketData={socketData({ lesson })} />);
    expect(screen.getByTestId("editor")).toHaveAttribute("data-language", "py");
    fireEvent.click(screen.getByRole("button", { name: "change-language" }));
    expect(mockSendChangeLanguage).toHaveBeenCalledWith("js");
    rerender(<IDE telegramId="123" webSocketData={socketData({ lesson, language: "js" })} />);
    expect(screen.getByTestId("editor")).toHaveAttribute("data-language", "js");
  });

  it("shows room loader before joining and stops it after timeout", () => {
    jest.useFakeTimers();
    window.history.replaceState({}, "", "/?roomId=r1&telegramId=123");
    const data = socketData({ isConnected: false, isJoinedRoom: false });
    render(<IDE telegramId="123" webSocketData={data} />);
    expect(screen.getByTestId("loader")).toHaveTextContent("Подключаемся к серверу");
    expect(document.querySelector("[inert]")).not.toBeNull();
    act(() => jest.advanceTimersByTime(12000));
    expect(screen.queryByTestId("loader")).toBeNull();
    expect(document.querySelector("[inert]")).toBeNull();
    jest.useRealTimers();
  });

  it("installs default HTML and Bash templates", () => {
    window.history.replaceState({}, "", "/?lang=html&telegramId=123");
    const first = render(<IDE telegramId="123" />);
    expect(screen.getByTestId("output").textContent).toContain("<!DOCTYPE html>");
    first.unmount();
    window.history.replaceState({}, "", "/?lang=bash&telegramId=123");
    render(<IDE telegramId="123" />);
    expect(screen.getByText("#!/bin/bash")).toBeInTheDocument();
  });

  it("offers the HTML template to the recovered room only through the teacher", () => {
    window.history.replaceState({}, "", "/?lang=html&roomId=r1&telegramId=123");
    render(<IDE telegramId="123" webSocketData={socketData({
      joinedCode: "",
      isCodeQueueRestored: true,
      isTeacher: true,
    })} />);

    expect(screen.getByTestId("editor")).toHaveAttribute("data-has-websocket", "true");
    expect(screen.getByTestId("editor")).toHaveAttribute("data-can-initialize", "true");
    expect(screen.getByTestId("collaborative-seed")).toHaveTextContent("<!DOCTYPE html>");
  });

  it("applies room state custom events once", () => {
    window.history.replaceState({}, "", "/?roomId=r1&telegramId=123");
    render(<IDE telegramId="123" webSocketData={socketData({ joinedCode: undefined })} />);
    act(() => window.dispatchEvent(new CustomEvent("roomStateLoaded", {
      detail: { lastCode: "restored" },
    })));
    expect(screen.getByText("restored")).toBeInTheDocument();
  });
});
