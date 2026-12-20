import { act, render, waitFor } from "@testing-library/react";
import { EditorView } from "@codemirror/view";
import { api } from "../../../../services/api";
import IDE from "./IDE";
jest.mock("@heroui/react", () => ({
  useDisclosure: () => ({ isOpen: false, onOpen: jest.fn(), onOpenChange: jest.fn(), onClose: jest.fn() }),
  Select: ({ children, onChange, ...p }: any) => <select aria-label={p["aria-label"]} onChange={onChange}>{typeof children === "function" ? null : children}</select>,
  SelectItem: ({ children }: any) => <option>{children}</option>,
}));
jest.mock("../../../../services/api", () => ({ api: { getTask: jest.fn(), getSubmitCode: jest.fn() } }));
jest.mock("../../../../hooks/useCodeExecution", () => ({ useCodeExecution: () => ({ isRunning: false, handleRunCode: jest.fn(), onSendCheck: jest.fn(), setCurrentCode: jest.fn() }) }));
jest.mock("../TaskDescription/TaskDescription", () => () => null);
jest.mock("../OutputSection/OutputSection", () => () => null);
jest.mock("../SubmitModal/SubmitModal", () => () => null);
jest.mock("../../Header/Header", () => () => null);
jest.mock("../../Footer/Footer", () => () => null);
jest.mock("../../Room/StartFormModal/StartFormModal", () => () => null);
function documentCode(container: HTMLElement) {
  const element=container.querySelector(".cm-editor");
  return element ? EditorView.findFromDOM(element)?.state.doc.toString() : null;
}
beforeEach(() => {
  jest.clearAllMocks(); localStorage.clear();
  sessionStorage.clear();
  (global as any).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  window.history.replaceState({}, "", "/?client_id=123&task_id=10006&answer_id=diagnostic&lang=py&platforma=app");
});
it("hydrates saved code into the real standalone CodeMirror editor", async () => {
  (api.getTask as jest.Mock).mockResolvedValue({id:10006,title:"Task",answers:[{code_before:"",code_after:""}],task_type:"code"});
  (api.getSubmitCode as jest.Mock).mockResolvedValue({status:"success",has_saved_code:true,code:"print('previous solution')"});
  const {container}=render(<IDE telegramId="123" />);
  await waitFor(() => expect(documentCode(container)).toContain("print('previous solution')"));
});

it("restores saved code when a direct task link has no answer_id", async () => {
  window.history.replaceState({}, "", "/?client_id=123&task_id=10006&lang=py&platforma=app");
  (api.getTask as jest.Mock).mockResolvedValue({id:10006,title:"Task",answers:[{code_before:"",code_after:""}],task_type:"code"});
  (api.getSubmitCode as jest.Mock).mockResolvedValue({status:"success",has_saved_code:true,code:"print('saved direct link')"});
  const {container}=render(<IDE telegramId="123" />);
  await waitFor(() => expect(documentCode(container)).toContain("print('saved direct link')"));
  expect(api.getSubmitCode).toHaveBeenCalledWith(expect.any(String),123,10006);
});
it("restores the selected task code after standalone task navigation", async () => {
  (api.getTask as jest.Mock).mockImplementation(async (id) => ({id:Number(id),title:"Task",answers:[{code_before:"",code_after:""}],task_type:"code"}));
  (api.getSubmitCode as jest.Mock).mockImplementation(async (_answer,_user,id) => ({status:"success",has_saved_code:true,code:`print(${id})`}));
  const {container,rerender}=render(<IDE telegramId="123" />);
  await waitFor(() => expect(documentCode(container)).toContain("print(10006)"));
  window.history.replaceState({}, "", "/?client_id=123&task_id=10007&answer_id=next&lang=py&platforma=app");
  // Router context triggers this render in the app; the test router reads the
  // URL directly, so change an unused prop to pass through React.memo.
  rerender(<IDE telegramId="" />);
  await waitFor(() => expect(documentCode(container)).toContain("print(10007)"));
  expect(documentCode(container)).not.toContain("print(10006)");
});

it("restores edits without a run across task visits and keeps each account's draft separate", async () => {
  (api.getTask as jest.Mock).mockImplementation(async (id) => ({
    id: Number(id), title: "Task", answers: [{ code_before: "", code_after: "" }], task_type: "code",
  }));
  (api.getSubmitCode as jest.Mock).mockResolvedValue({
    status: "success", has_saved_code: true, code: "print('server')",
  });

  async function openTask(userId: number, taskId: number, answerId: string, expected: string) {
    window.history.replaceState({}, "", `/?client_id=${userId}&task_id=${taskId}&answer_id=${answerId}&lang=py`);
    const visit = render(<IDE telegramId={String(userId)} />);
    await waitFor(() => expect(documentCode(visit.container)).toBe(expected));
    return visit;
  }

  const first = await openTask(123, 10006, "first", "print('server')");
  const view = EditorView.findFromDOM(first.container.querySelector(".cm-editor")!)!;
  act(() => view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: "print('draft')" },
    userEvent: "input",
  }));
  first.unmount();
  (await openTask(123, 10007, "another", "print('server')")).unmount();
  (await openTask(456, 10006, "other-user", "print('server')")).unmount();
  const returned = await openTask(123, 10006, "return", "print('draft')");
  const returnedView = EditorView.findFromDOM(returned.container.querySelector(".cm-editor")!)!;
  act(() => returnedView.dispatch({
    changes: { from: 0, to: returnedView.state.doc.length },
    userEvent: "delete",
  }));
  returned.unmount();
  await openTask(123, 10006, "return-blank", "");
});

it("opens the debugger on the learner's Python code without injecting tests", async () => {
  (api.getTask as jest.Mock).mockResolvedValue({
    id: 10006, task_type: "code", has_public_example: false,
    tests: [{ input: "secret-input", output: "secret-output" }],
    teacher_tests: [{ number: 2, append_code: "secret-test" }],
  });
  (api.getSubmitCode as jest.Mock).mockResolvedValue({status:"success",code:"print(15)"});
  const {container, findByLabelText, getByLabelText} = render(<IDE telegramId="123" />);
  const button = await findByLabelText("Отладка Python");
  expect(documentCode(container)).toBe("print(15)");
  act(() => button.click());
  expect(container.querySelector(".ide-task-debug .python-debug")).toBeTruthy();
  act(() => getByLabelText("Закрыть отладку").click());
  expect(container.querySelector(".python-debug")).toBeNull();
  expect(documentCode(container)).toBe("print(15)");
});

it.each([
  ["exam", "&mode=exam", {task_type:"code"}],
  ["file task", "", {task_type:"code", input_file:{name:"data.csv"}}],
  ["protected code", "", {task_type:"paste", answers:[{code_before:"def f():\n",code_after:"\nf()"}]}],
])("does not enable debugging for %s", async (_, query, task) => {
  window.history.replaceState({}, "", window.location.search + query);
  (api.getTask as jest.Mock).mockResolvedValue({id:10006,...task});
  (api.getSubmitCode as jest.Mock).mockResolvedValue({status:"success",code:"print(15)"});
  const {container, queryByLabelText} = render(<IDE telegramId="123" />);
  await waitFor(() => expect(documentCode(container)).toContain("print(15)"));
  expect(queryByLabelText("Отладка Python")).toBeNull();
});

it.each([
  ["cpp", "C++", "int main() { return 0; }"],
  ["java", "Java", "public class Main { public static void main(String[] args) {} }"],
])("opens %s debugger for a normal platform task", async (lang, label, code) => {
  window.history.replaceState({}, "", window.location.search.replace("lang=py","lang="+lang));
  (api.getTask as jest.Mock).mockResolvedValue({id:10006, task_type:"code", language:lang});
  (api.getSubmitCode as jest.Mock).mockResolvedValue({status:"success",code});
  const {container, findByLabelText}=render(<IDE telegramId="123" />);
  const button = await findByLabelText("Отладка "+label);
  act(() => button.click());
  expect(container.querySelector(".ide-task-debug .python-debug header")?.textContent).toContain(label);
  expect(documentCode(container)).toBe(code);
});

it.each([
  ["java", "public class Main {", 3, 8],
  ["cpp", "#include <iostream>", 4, 4],
] as const)("opens a blank %s tab in main and lets the user erase the starter", (lang, first, line, indent) => {
  window.history.replaceState({}, "", "/?lang=" + lang);
  sessionStorage.setItem("innoprog:ide:tab-code", "");
  const {container} = render(<IDE telegramId="" />);
  const view = EditorView.findFromDOM(container.querySelector(".cm-editor")!)!;
  expect(view.state.doc.line(1).text).toBe(first);
  expect(view.state.selection.main.head).toBe(view.state.doc.line(line).from + indent);
  expect(sessionStorage.getItem("innoprog:ide:tab-code")).toBe("");
  act(() => view.dispatch({changes: {from: 0, to: view.state.doc.length}, userEvent: "delete.selection"}));
  expect(documentCode(container)).toBe("");
});

it.each(["java", "cpp"])("keeps an existing %s draft verbatim", lang => {
  window.history.replaceState({}, "", "/?lang=" + lang);
  sessionStorage.setItem("innoprog:ide:tab-code", "println");
  const {container} = render(<IDE telegramId="" />);
  expect(documentCode(container)).toBe("println");
});

it.each(["java", "cpp"])("leaves a blank %s task under the course's control", async lang => {
  window.history.replaceState({}, "", "/?lang=" + lang + "&task_id=10006&client_id=123");
  (api.getTask as jest.Mock).mockResolvedValue({id:10006, task_type:"code", editor_language:lang});
  (api.getSubmitCode as jest.Mock).mockResolvedValue({status:"success",code:"",has_saved_code:false});
  const {container} = render(<IDE telegramId="123" />);
  await waitFor(() => expect(api.getSubmitCode).toHaveBeenCalled());
  expect(documentCode(container)).toBe("");
});
