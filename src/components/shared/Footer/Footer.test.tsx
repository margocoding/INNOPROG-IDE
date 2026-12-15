import { act, fireEvent, render, screen } from "@testing-library/react";
import Footer from "./Footer";

jest.mock("@heroui/react", () => ({
  Button: ({ children, onPress, ...props }: any) => (
    <button onClick={onPress} {...props}>{children}</button>
  ),
}));
jest.mock("../../../utils/platform", () => ({ isDesktop: () => true }));

const props = () => ({
  status: "idle" as const,
  taskId: null,
  isRunning: false,
  activeTab: "editor" as const,
  language: "py",
  onRunCode: jest.fn().mockResolvedValue(undefined),
  onSubmitCheck: jest.fn().mockResolvedValue(undefined),
  setActiveTab: jest.fn(),
  setStatus: jest.fn(),
});

describe("Footer", () => {
  it("does not pretend code is executing when saved-code loading failed", () => {
    const values = props();
    render(<Footer {...values} taskId="10030" blockedReason="Решение не загружено" />);
    const button = screen.getByRole("button", { name: "Решение не загружено" });
    expect(button).toBeDisabled();
    expect(screen.queryByText("Выполняется")).not.toBeInTheDocument();
    fireEvent.click(button);
    expect(values.onRunCode).not.toHaveBeenCalled();
  });
  it("runs code and submits a successful task", async () => {
    const first = props();
    const { rerender } = render(<Footer {...first} />);
    fireEvent.click(screen.getByText("Выполнить"));
    expect(first.onRunCode).toHaveBeenCalled();
    await first.onRunCode.mock.results[0].value;
    const second = { ...props(), status: "success" as const, taskId: "1" };
    rerender(<Footer {...second} />);
    fireEvent.click(screen.getByText("Отправить на проверку"));
    expect(second.onSubmitCheck).toHaveBeenCalled();
  });

  it("shows the spinner from the first click until execution settles", async () => {
    let finish!: () => void;
    const onRunCode = () => new Promise<void>((resolve) => { finish = resolve; });
    render(<Footer {...props()} onRunCode={onRunCode} />);
    const button = screen.getByRole("button", { name: "Выполнить" });
    fireEvent.click(button);
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleName("Выполняется");
    expect(button.querySelector(".ide-footer-run-spinner")).toBeInTheDocument();
    await act(async () => finish());
    expect(button.querySelector(".ide-footer-run-spinner")).not.toBeInTheDocument();
    expect(button).toBeEnabled();
    expect(button).toHaveAccessibleName("Выполнить");
  });

  it("shows sending until submission settles", async () => {
    let finish!: () => void;
    const onSubmitCheck = () => new Promise<void>((resolve) => { finish = resolve; });
    render(<Footer {...props()} status="success" taskId="1" onSubmitCheck={onSubmitCheck} />);
    const button = screen.getByRole("button", { name: "Отправить на проверку" });
    fireEvent.click(button);
    expect(button).toHaveAccessibleName("Отправляется");
    expect(button).toBeDisabled();
    await act(async () => finish());
    expect(button).toHaveAccessibleName("Отправить на проверку");
  });

  it("shows sending when an automatic submission starts during a run", () => {
    const values = { ...props(), taskId: "1", isRunning: true };
    const { rerender } = render(<Footer {...values} executionAction="run" />);
    expect(screen.getByRole("button", { name: "Выполняется" })).toBeDisabled();
    rerender(<Footer {...values} executionAction="submit" />);
    expect(screen.getByRole("button", { name: "Отправляется" })).toBeDisabled();
  });

  it("handles HTML task and hides standalone HTML controls", () => {
    const task = { ...props(), language: "html", taskId: "1" };
    const { rerender } = render(<Footer {...task} />);
    fireEvent.click(screen.getByText("Отправить решение"));
    expect(task.onSubmitCheck).toHaveBeenCalled();
    rerender(<Footer {...props()} language="html" />);
    expect(screen.queryByText("Выполнить")).toBeNull();
  });

  it.each(["dockerfile", "yaml"])(
    "submits %s tasks without trying to execute the configuration",
    (language) => {
      const task = { ...props(), language, taskId: "360145", submitOnly: true };
      render(<Footer {...task} />);
      fireEvent.click(screen.getByText("Отправить решение"));
      expect(task.onSubmitCheck).toHaveBeenCalled();
      expect(task.onRunCode).not.toHaveBeenCalled();
    },
  );

  it.each(["dockerfile", "yaml"])(
    "does not turn an ordinary %s-language task into submit-only mode",
    (language) => {
      const task = { ...props(), language, taskId: "7" };
      render(<Footer {...task} />);
      fireEvent.click(screen.getByText("Выполнить"));
      expect(task.onRunCode).toHaveBeenCalled();
      expect(task.onSubmitCheck).not.toHaveBeenCalled();
    },
  );

  it("returns from mobile output to editor", () => {
    const state = { ...props(), activeTab: "output" as const };
    render(<Footer {...state} />);
    const back = screen.getByRole("button", { name: "К редактору" });
    expect(back).toHaveAttribute("color", "default");
    fireEvent.click(back);
    expect(state.setActiveTab).toHaveBeenCalledWith("editor");
    expect(state.setStatus).toHaveBeenCalledWith("idle");
  });

  it("delegates button actions to the shared primary-action guard", () => {
    const state = { ...props(), onPrimaryAction: jest.fn().mockResolvedValue(undefined) };
    render(<Footer {...state} />);
    fireEvent.click(screen.getByText("Выполнить"));
    expect(state.onPrimaryAction).toHaveBeenCalledTimes(1);
    expect(state.onRunCode).not.toHaveBeenCalled();
  });

  it("hides retry on desktop task results without changing submit behavior", () => {
    const state = {
      ...props(),
      status: "success" as const,
      taskId: "1",
      activeTab: "output" as const,
      desktopTaskMode: true,
    };
    render(<Footer {...state} />);
    fireEvent.click(screen.getByText("Отправить"));
    expect(state.onSubmitCheck).toHaveBeenCalled();
    expect(screen.getByText("Попробовать снова").closest("div")).toHaveClass(
      "md:hidden",
    );
  });
});

it('announces verified counters and removes them after execution', () => {
  const { rerender } = render(<Footer {...props()} isRunning checkProgress={{ completed: 8, total: 26 }} />);
  expect(screen.getByRole('status')).toHaveTextContent('Проверено 8 из 26');
  rerender(<Footer {...props()} checkProgress={{ completed: 26, total: 26 }} />);
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
});

describe("embedded task grading actions", () => {
  it("keeps both desktop actions full-width when WebKit recalculates layout on hover", () => {
    render(<Footer {...props()} desktopTaskMode taskId="140054" taskGradingMode="manual" />);
    const row = screen.getByRole("group", { name: "Действия с решением" }).parentElement;
    expect(row).toHaveClass("w-full");
    expect(row?.className).not.toContain("w-auto");
  });

  it.each(["idle", "success", "error"] as const)("keeps manual actions independent after %s", async status => {
    const values = { ...props(), status, taskId: "140054", taskGradingMode: "manual" as const };
    const { rerender } = render(<Footer {...values} />);
    const run = screen.getByRole("button", { name: "Запустить" });
    const submit = screen.getByRole("button", { name: "Отправить на проверку" });
    expect(run).toBeEnabled();
    expect(submit).toBeEnabled();
    await act(async () => { fireEvent.click(submit); });
    expect(values.onSubmitCheck).toHaveBeenCalledTimes(1);
    expect(values.onRunCode).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(run); });
    expect(values.onRunCode).toHaveBeenCalledTimes(1);

    const onPrimaryAction = jest.fn().mockResolvedValue(undefined);
    rerender(<Footer {...values} onPrimaryAction={onPrimaryAction} />);
    await act(async () => { fireEvent.click(submit); fireEvent.click(run); });
    expect(onPrimaryAction.mock.calls).toEqual([["submit"]]);
    await act(async () => { fireEvent.click(run); });
    expect(onPrimaryAction).toHaveBeenLastCalledWith("run");
    rerender(<Footer {...values} isRunning />);
    expect(run).toBeDisabled();
    expect(submit).toBeDisabled();
  });

  it.each([
    ["direct", "Отправить на проверку"],
    ["automatic", "Запустить и проверить"],
  ] as const)("uses one accurately labelled action for %s checks", async (taskGradingMode, name) => {
    const onPrimaryAction = jest.fn().mockResolvedValue(undefined);
    render(<Footer {...props()} taskId="590004" taskGradingMode={taskGradingMode} onPrimaryAction={onPrimaryAction} />);
    expect(screen.getAllByRole("button")).toHaveLength(1);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name })); });
    expect(onPrimaryAction).toHaveBeenCalledTimes(1);
  });
});
