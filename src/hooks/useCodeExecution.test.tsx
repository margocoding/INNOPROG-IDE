import { act, renderHook } from "@testing-library/react";
import { api } from "../services/api";
import { Language } from "../types/task";
import { useCodeExecution } from "./useCodeExecution";

const mockPostToParent = jest.fn();

jest.mock("../services/api", () => ({
  api: {
    runCode: jest.fn(),
    checkCode: jest.fn(),
    submitCode: jest.fn(),
    checkTaskAnswer: jest.fn(),
  },
}));
jest.mock("../utils/parentMessaging", () => ({
  postToParent: (...args: unknown[]) => mockPostToParent(...args),
}));

const mockedApi = api as jest.Mocked<typeof api>;

const setup = (overrides: Record<string, unknown> = {}) => {
  const callbacks = {
    setOutput: jest.fn(),
    setRunInputData: jest.fn(),
    setStatus: jest.fn(),
    setActiveTab: jest.fn(),
    setSubmitResult: jest.fn(),
    onOpen: jest.fn(),
    setSubmitMessage: jest.fn(),
    onCodeAccepted: jest.fn(),
  };
  const props: any = {
    currentAnswer: null,
    task: null,
    code: "print(1)",
    inputData: "",
    outputData: "",
    taskId: null,
    answer_id: null,
    clientId: "123",
    language: Language.PY,
    status: "idle",
    isInIframe: false,
    ...callbacks,
    ...overrides,
  };
  return { callbacks, ...renderHook(() => useCodeExecution(props)) };
};

describe("useCodeExecution", () => {
  it("keeps Telegram editor open when submission is paused", async () => {
    const close = jest.fn();
    (window as any).Telegram = { WebApp: { close } };
    mockedApi.submitCode.mockRejectedValue({ response: { status: 503, data: { code: "runner_maintenance" } } });
    const { result, callbacks } = setup({ taskId: "7", answer_id: "1" });
    await act(() => result.current.onSendCheck());
    expect(callbacks.setSubmitMessage).toHaveBeenCalledWith(expect.stringContaining("обновляется"));
    expect(close).not.toHaveBeenCalled();
    expect(mockPostToParent).not.toHaveBeenCalled();
    delete (window as any).Telegram;
  });
  it("explains maintenance without retrying or submitting code", async () => {
    mockedApi.runCode.mockRejectedValue({ response: { status: 503, data: { code: "runner_maintenance" } } });
    const { result, callbacks } = setup();
    await act(() => result.current.handleRunCode());
    expect(callbacks.setOutput).toHaveBeenCalledWith(expect.stringContaining("Сервис выполнения кода обновляется"));
    expect(mockedApi.runCode).toHaveBeenCalledTimes(1);
    expect(mockedApi.submitCode).not.toHaveBeenCalled();
    expect(result.current.isRunning).toBe(false);
  });

  beforeEach(() => {
    jest.clearAllMocks();
    Object.defineProperty(window, "innerWidth", { value: 1024, configurable: true });
  });

  it("does not send duplicate runs from rapid repeated clicks", async () => {
    let finish!: (value: any) => void;
    mockedApi.runCode.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const { result } = setup();
    await act(async () => {
      const first = result.current.handleRunCode();
      await result.current.handleRunCode();
      expect(mockedApi.runCode).toHaveBeenCalledTimes(1);
      finish({ result: true, output: "1" });
      await first;
    });
    expect(result.current.isRunning).toBe(false);
  });

  it("explains a real rate limit with the server cooldown", async () => {
    mockedApi.runCode.mockRejectedValue({ response: { status: 429, headers: { "retry-after": "17" } } });
    const { result, callbacks } = setup();
    await act(() => result.current.handleRunCode());
    expect(callbacks.setOutput).toHaveBeenLastCalledWith("Слишком много запусков. Повторите через 17 с. Код сохранён в редакторе.");
  });

  it("shows readable guidance when the runner is unavailable", async () => {
    const error = Object.assign(new Error("Request failed with status code 503"), { response: { status: 503 } });
    mockedApi.runCode.mockRejectedValue(error);
    const { result, callbacks } = setup();
    await act(() => result.current.handleRunCode());
    const [message] = callbacks.setOutput.mock.lastCall!;
    expect(message).toContain("Код остался в редакторе");
    expect(message).toContain("напишите в поддержку");
    expect(message).not.toContain("503");
  });

  it("runs standalone code and displays output", async () => {
    mockedApi.runCode.mockResolvedValue({ result: true, output: "1", input: "stdin" } as any);
    const { result, callbacks } = setup({ inputData: "stdin" });
    await act(() => result.current.handleRunCode());
    expect(mockedApi.runCode).toHaveBeenCalledWith(
      expect.objectContaining({ program: "print(1)" }),
      Language.PY,
    );
    expect(callbacks.setOutput).toHaveBeenCalledWith("1");
    expect(callbacks.setStatus).toHaveBeenLastCalledWith("idle");
  });

  it("preserves room source lines and displays the complete traceback", async () => {
    const code = "\n\ndef fail():\n    raise ValueError('broken')\nfail()";
    const traceback = "Traceback (most recent call last):\n  File \"script.py\", line 4, in fail\n    raise ValueError('broken')\nValueError: broken";
    mockedApi.runCode.mockResolvedValue({ result: false, output: traceback } as any);
    const { result, callbacks } = setup({ code });
    await act(() => result.current.handleRunCode());
    expect(mockedApi.runCode).toHaveBeenCalledWith(expect.objectContaining({ program: code }), Language.PY);
    expect(callbacks.setOutput).toHaveBeenCalledWith(traceback);
    expect(callbacks.setStatus).toHaveBeenLastCalledWith("error");
  });

  it("does not add a leading line to tasks without protected wrappers", async () => {
    mockedApi.runCode.mockResolvedValue({ result: false, output: "line 3" } as any);
    const code = "\n\nraise ValueError('broken')";
    const { result } = setup({ taskId: "7", code, currentAnswer: { code_before: "", code_after: "", output: "" } });
    await act(() => result.current.handleRunCode());
    expect(mockedApi.runCode).toHaveBeenCalledWith(expect.objectContaining({ program: code }), Language.PY);
  });

  it("checks task code against the single public sample without receiving hidden tests", async () => {
    mockedApi.checkCode.mockResolvedValue({ result: true, output: "out" } as any);
    const answer = {
      code_before: "before\n",
      code_after: "\nafter",
      input: "in",
      output: "out",
      timeout: 5,
    };
    const { result, callbacks } = setup({
      taskId: "7",
      language: Language.JS,
      code: "before\neditable\nafter",
      currentAnswer: answer,
      task: { answers: [answer] },
    });
    await act(() => result.current.handleRunCode());
    expect(mockedApi.checkCode).toHaveBeenCalledWith(
      expect.objectContaining({
        input_data: "in",
        output_data: "out",
        program: "before\n\neditable\n\nafter",
      }),
      Language.PY,
    );
    expect(mockedApi.runCode).not.toHaveBeenCalled();
    expect(callbacks.setStatus).toHaveBeenCalledWith("success");
    expect(result.current.programOutput).toBe("out");
    expect(callbacks.setOutput).toHaveBeenLastCalledWith(
      "Первый тест пройден. Для сдачи задания отправь решение на полную проверку",
    );
  });

  it("runs Java task examples with the Java runtime", async () => {
    mockedApi.checkCode.mockResolvedValue({ result: true, output: "42" } as any);
    const answer = {
      code_before: "public class Main { public static void main(String[] args) {",
      code_after: "} }",
      input: "",
      output: "42",
      timeout: 5,
    };
    const { result, callbacks } = setup({
      taskId: "230001",
      language: Language.JAVA,
      code: 'System.out.println(42);',
      currentAnswer: answer,
      task: { answers: [answer] },
    });

    await act(() => result.current.handleRunCode());

    expect(mockedApi.checkCode).toHaveBeenCalledWith(
      expect.objectContaining({ program: expect.stringContaining("System.out.println(42);") }),
      Language.JAVA,
    );
  });

  it("uses the first-test guidance for task runs without a public expected output", async () => {
    mockedApi.runCode.mockResolvedValue({
      result: true,
      output: "",
      comment: "Программа выполнена успешно.",
      input: "",
    } as any);
    const { result, callbacks } = setup({
      taskId: "11",
      currentAnswer: { code_before: "prefix", output: "" },
      task: {
        task_type: "paste",
        answers: [{ code_before: "prefix", output: "" }],
      },
    });

    await act(() => result.current.handleRunCode());

    expect(mockedApi.runCode).toHaveBeenCalled();
    expect(callbacks.setStatus).toHaveBeenLastCalledWith("success");
    expect(callbacks.setOutput).toHaveBeenLastCalledWith(
      "Первый тест пройден. Для сдачи задания отправь решение на полную проверку",
    );
  });

  it("shows the SQL checker hint without the Python harness traceback", async () => {
    mockedApi.checkTaskAnswer.mockResolvedValue({
      result: false, status: 200,
      message: "Traceback (most recent call last):\n File script.py\nAssertionError: Укажите INT",
    });
    const { result, callbacks } = setup({ taskId: "140054", language: Language.SQL, isInIframe: true });
    await act(() => result.current.onSendCheck());
    expect(callbacks.setSubmitMessage).toHaveBeenCalledWith("Укажите INT");
  });

  it.each(["idle", "success"])("runs SQL without submitting after %s", async status => {
    mockedApi.runCode.mockResolvedValue({
      result: true,
      output: "",
      input: "",
      sql_results: [{ columns: ["item", "unit_price * units"], rows: [["Книга", "1000"]] }],
    } as any);
    const { result } = setup({
      isInIframe: true,
      status,
      taskId: "70105",
      language: Language.SQL,
      code: "SELECT item, unit_price * units FROM sales",
      task: { has_multiple_tests: false, answers: [{ hint: "" }] },
    });

    expect(result.current.embeddedTaskGrading).toBe("manual");
    await act(() => result.current.handleRunCode());

    expect(mockedApi.runCode).toHaveBeenCalledWith(
      expect.objectContaining({
        task_id: 70105,
        include_sql_results: true,
        program: expect.stringContaining("SELECT item"),
      }),
      Language.SQL,
    );
    expect(result.current.sqlResults).toEqual([
      { columns: ["item", "unit_price * units"], rows: [["Книга", "1000"]] },
    ]);
    expect(mockedApi.checkTaskAnswer).not.toHaveBeenCalled();
  });

	it("checks the public example before submitting an iframe task with one server validator", async () => {
		mockedApi.checkCode.mockResolvedValue({ result: true, output: "42" } as any);
		let resolveFullCheck!: (value: any) => void;
		mockedApi.checkTaskAnswer.mockImplementation(
			() => new Promise((resolve) => { resolveFullCheck = resolve; }),
		);
    const { result, callbacks } = setup({
      isInIframe: true,
      taskId: "180068",
      clientId: "77",
      answer_id: "answer",
      language: Language.JS,
      code: "function Settings() { return null; }",
			task: {
				task_type: "code",
				has_multiple_tests: false,
				answers: [{ id: 1, input: "21", output: "42", hint: "hint" }],
			},
    });

		let runPromise!: Promise<void>;
		expect(result.current.embeddedTaskGrading).toBe("automatic");
		await act(async () => {
			runPromise = result.current.handleRunCode();
			await Promise.resolve();
			await Promise.resolve();
		});

    expect(mockedApi.checkTaskAnswer).toHaveBeenCalledWith(180068, {
      client_id: "77",
      answer_id: "answer",
      program: "function Settings() { return null; }",
    }, expect.any(Function));
		expect(mockedApi.checkCode).toHaveBeenCalled();
		expect(callbacks.setOutput).toHaveBeenCalledWith(
			"Первый тест пройден. Идёт полная проверка решения",
		);
		expect(callbacks.setStatus).toHaveBeenCalledWith("success");
		expect(callbacks.setActiveTab).toHaveBeenCalledWith("output");

		resolveFullCheck({ result: true, message: "Верно", status: 200 });
		await act(() => runPromise);
	});

	it("submits a single hidden validator directly when no public example is available", async () => {
		mockedApi.checkTaskAnswer.mockResolvedValue({
			result: true,
			message: "Верно",
			status: 200,
		});
		const { result } = setup({
			isInIframe: true,
			taskId: "180068",
			clientId: "77",
			answer_id: "answer",
			code: "function Settings() { return null; }",
			task: {
				task_type: "paste",
				has_multiple_tests: false,
				answers: [{ id: 1, hint: "hint" }],
			},
		});

		expect(result.current.embeddedTaskGrading).toBe("direct");
		await act(() => result.current.handleRunCode());

		expect(mockedApi.checkTaskAnswer).toHaveBeenCalled();
		expect(mockedApi.runCode).not.toHaveBeenCalled();
		expect(mockedApi.checkCode).not.toHaveBeenCalled();
	});

	it("does not start the full check when the public example fails", async () => {
		mockedApi.checkCode.mockResolvedValue({
			result: false,
			comment: "Неверный ответ",
			output: "0",
		} as any);
		const { result, callbacks } = setup({
			isInIframe: true,
			taskId: "180068",
			clientId: "77",
			answer_id: "answer",
			code: "print(0)",
			task: {
				task_type: "code",
				has_multiple_tests: false,
				answers: [{ id: 1, input: "21", output: "42", hint: "hint" }],
			},
		});

		await act(() => result.current.handleRunCode());

		expect(mockedApi.checkCode).toHaveBeenCalled();
		expect(mockedApi.checkTaskAnswer).not.toHaveBeenCalled();
		expect(callbacks.setStatus).toHaveBeenLastCalledWith("error");
	});

  it("runs a paste task with its public call but submits only editable code", async () => {
    mockedApi.runCode.mockResolvedValue({
      result: true,
      output: "k L",
      input: "",
    } as any);
    mockedApi.submitCode.mockResolvedValue({} as any);
    const answer = {
      code_before: "",
      code_after: 'print(f("kpVxLVsstFa", "Lkjm"))',
      output: "k L",
    };
    const { result } = setup({
      taskId: "10046",
      answer_id: "429",
      code: "def f(first, second):\n    return 'k L'",
      currentAnswer: answer,
      task: {
        task_type: "paste",
        answers: [answer],
      },
    });

    await act(() => result.current.handleRunCode());

    expect(mockedApi.runCode).toHaveBeenCalledWith(
      expect.objectContaining({
        program:
          "def f(first, second):\n    return 'k L'\nprint(f(\"kpVxLVsstFa\", \"Lkjm\"))",
      }),
      Language.PY,
    );

    await act(() => result.current.onSendCheck());

    expect(mockedApi.submitCode).toHaveBeenCalledWith(
      expect.objectContaining({
        program: "def f(first, second):\n    return 'k L'",
      }),
    );
  });

  it("runs a public single paste suffix once and sends only learner code in iframe", async () => {
    mockedApi.checkCode.mockResolvedValue({ result: true, output: "-1", input: "" } as any);
    mockedApi.checkTaskAnswer.mockResolvedValue({ result: true, message: "Верно" } as any);
    const answer = { code_before: "", code_after: "print(-robot1)", output: "-1" };
    const { result } = setup({ isInIframe: true, taskId: "30068", answer_id: "1013",
      code: "class PurpleRobot: pass", currentAnswer: answer,
      task: { task_type: "paste", has_multiple_tests: false, has_public_example: true,
        answers: [answer] } });
    await act(() => result.current.handleRunCode());
    expect(mockedApi.checkCode).toHaveBeenCalledTimes(1);
    expect(mockedApi.checkCode).toHaveBeenCalledWith(expect.objectContaining({
      program: "class PurpleRobot: pass\nprint(-robot1)",
    }), Language.PY);
    expect(mockedApi.checkTaskAnswer).toHaveBeenCalledTimes(1);
    expect(mockedApi.checkTaskAnswer).toHaveBeenCalledWith(30068, expect.objectContaining({
      program: "class PurpleRobot: pass",
    }), expect.any(Function));
  });

  it("does not treat the protected document as learner code when the task editor is empty", async () => {
    mockedApi.checkCode.mockResolvedValue({ result: false, output: "wrong" } as any);
    const answer = { code_before: "", code_after: 'print("sample")', output: "sample" };
    const { result } = setup({ isInIframe: true, taskId: "30068", code: "",
      currentAnswer: answer, task: { has_multiple_tests: false, has_public_example: true,
        answers: [answer] } });
    act(() => result.current.setCurrentCode('\n\nprint("sample")\n\n'));
    await act(() => result.current.handleRunCode());
    expect(mockedApi.checkCode).toHaveBeenCalledWith(expect.objectContaining({
      program: '\nprint("sample")',
    }), Language.PY);
    expect(mockedApi.checkTaskAnswer).not.toHaveBeenCalled();
  });

  it("reports failed checks and execution exceptions on the output tab", async () => {
    Object.defineProperty(window, "innerWidth", { value: 500, configurable: true });
    mockedApi.runCode.mockResolvedValue({
      result: true, output: "actual",
    } as any);
    const first = setup({ outputData: "expected" });
    await act(() => first.result.current.handleRunCode());
    expect(first.result.current.outputMismatch).toMatchObject({ expected: "expected" });
    expect(first.callbacks.setActiveTab).toHaveBeenCalledWith("output");

    mockedApi.runCode.mockRejectedValue(new Error("offline"));
    const second = setup();
    await act(() => second.result.current.handleRunCode());
    expect(second.callbacks.setOutput).toHaveBeenCalledWith("Ошибка выполнения: offline");
    expect(second.callbacks.setStatus).toHaveBeenCalledWith("error");
  });

  it("opens the result pane for task runs on desktop", async () => {
    Object.defineProperty(window, "innerWidth", {
      value: 1280,
      configurable: true,
    });
    mockedApi.checkCode.mockResolvedValue({
      result: true,
      output: "136",
    } as any);
    const { result, callbacks } = setup({
      taskId: "10006",
      task: {
        answers: [{ input: "1\n16", output: "136" }],
      },
    });

    await act(() => result.current.handleRunCode());

    expect(callbacks.setActiveTab).toHaveBeenCalledWith("output");
  });

  it("submits regular solutions and closes Telegram WebApp", async () => {
    mockedApi.submitCode.mockResolvedValue({} as any);
    const close = jest.fn();
    window.Telegram = { WebApp: { close } } as any;
    const { result, callbacks } = setup({
      taskId: "8", answer_id: "answer", clientId: "42",
    });
    await act(() => result.current.onSendCheck());
    expect(mockedApi.submitCode).toHaveBeenCalledWith({
      program: "print(1)", user_id: 42, answer_id: "answer", task_id: 8,
    });
    expect(callbacks.setSubmitResult).toHaveBeenCalledWith("success");
    expect(callbacks.onOpen).toHaveBeenCalled();
    expect(close).toHaveBeenCalled();
  });

  it("checks embedded answers and notifies the parent on success", async () => {
    mockedApi.checkTaskAnswer.mockResolvedValue({
      result: true,
      message: "Done",
      status: 200,
      completion_token: "signed-completion-token",
    });
    const { result, callbacks } = setup({
      taskId: "9", answer_id: "a", clientId: "77", isInIframe: true,
    });
    await act(() => result.current.onSendCheck());
    expect(mockedApi.checkTaskAnswer).toHaveBeenCalledWith(9, {
      client_id: "77", answer_id: "a", program: "print(1)",
    }, expect.any(Function));
    expect(callbacks.setSubmitMessage).toHaveBeenCalledWith("Done");
    expect(callbacks.onCodeAccepted).toHaveBeenCalledWith("print(1)");
    expect(mockPostToParent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "task-completed",
        taskId: 9,
        completion_token: "signed-completion-token",
      }),
    );
  });

  it("keeps the modal open with a useful embedded failure", async () => {
    mockedApi.checkTaskAnswer.mockRejectedValue(new Error("network"));
    const { result, callbacks } = setup({
      taskId: "9", isInIframe: true,
    });
    await act(() => result.current.onSendCheck());
    expect(callbacks.setSubmitMessage).toHaveBeenCalledWith(
      "Сервис не смог проверить решение",
    );
    expect(callbacks.setSubmitResult).toHaveBeenCalledWith("error");
    expect(callbacks.onCodeAccepted).not.toHaveBeenCalled();
    expect(callbacks.setOutput).toHaveBeenLastCalledWith("");
    expect(callbacks.onOpen).toHaveBeenCalled();
  });

  it("clears a previous output message when the embedded check rejects the solution", async () => {
    mockedApi.checkTaskAnswer.mockResolvedValue({
      result: false,
      message: "AttributeError: 'int' object has no attribute 'strip'",
      status: 200,
    });
    const { result, callbacks } = setup({
      taskId: "290045",
      answer_id: "answer",
      clientId: "77",
      isInIframe: true,
      status: "success",
    });

    await act(() => result.current.onSendCheck());

    expect(callbacks.setSubmitResult).toHaveBeenCalledWith("error");
    expect(callbacks.setOutput).toHaveBeenLastCalledWith("");
    expect(callbacks.setStatus).toHaveBeenLastCalledWith("idle");
    expect(callbacks.onOpen).toHaveBeenCalled();
  });
});

it('keeps real progress visible while awaiting verification and does not complete early', async () => {
  let complete: (value: any) => void = () => {};
  mockedApi.checkTaskAnswer.mockImplementation((_task, _data, progress) => {
    progress?.({ completed: 8, total: 26 });
    return new Promise(resolve => { complete = resolve; });
  });
  const { result } = setup({ taskId: '10019', isInIframe: true });
  let pending: Promise<void>;
  await act(async () => { pending = result.current.onSendCheck(); });
  expect(result.current.isRunning).toBe(true);
  expect(result.current.executionAction).toBe("submit");
  expect(result.current.checkProgress).toEqual({ completed: 8, total: 26 });
  expect(mockPostToParent).not.toHaveBeenCalled();
  await act(async () => { complete({ result: true, message: 'Верно' }); await pending; });
  expect(result.current.isRunning).toBe(false);
  expect(result.current.executionAction).toBeNull();
  expect(result.current.checkProgress).toBeNull();
});


describe("standalone Python expected output", () => {
  beforeEach(() => jest.clearAllMocks());

  it.each([true, false])("uses separated run output when the expected answer matches: %s", async (matches) => {
    mockedApi.runCode.mockResolvedValue({
      result: true, input: "Name: Ada", output: "Hello Ada",
    } as any);
    const { result, callbacks } = setup({
      code: 'name=input("Name: ")\nprint("Hello", name)',
      inputData: "Ada", outputData: matches ? "Hello Ada" : "other",
    });
    await act(() => result.current.handleRunCode());
    expect(mockedApi.runCode).toHaveBeenCalledTimes(1);
    expect(mockedApi.checkCode).not.toHaveBeenCalled();
    expect(callbacks.setRunInputData).toHaveBeenLastCalledWith("Name: Ada");
    expect(callbacks.setStatus).toHaveBeenLastCalledWith(matches ? "success" : "error");
    if (matches) {
      expect(callbacks.setOutput.mock.calls.at(-1)[0]).toContain("Hello Ada");
      expect(callbacks.setOutput.mock.calls.at(-1)[0]).not.toContain("Name:");
    } else {
      expect(result.current.outputMismatch?.actual).toBe("Hello Ada");
    }
  });
});

describe('automatic C++ teaching context',()=>{
 beforeEach(()=>jest.clearAllMocks());

it.each([true,false])('compares free C++ through teaching run without invoking task grading (%s)',async(matches)=>{
  mockedApi.runCode.mockResolvedValue({result:true,output:matches?'MOVE\n':'OTHER\n',input:''} as any);
  const {result,callbacks}=setup({language:Language.CPP,code:'C++ source',outputData:'MOVE'});
  await act(async()=>{await result.current.handleRunCode();});
  expect(mockedApi.runCode).toHaveBeenCalledWith(expect.objectContaining({program:'C++ source',task_id:undefined}),Language.CPP);
  expect(mockedApi.checkCode).not.toHaveBeenCalled();
  expect(callbacks.setStatus).toHaveBeenLastCalledWith(matches?'success':'error');
});

it('keeps assigned C++ public examples on task checking',async()=>{
  mockedApi.checkCode.mockResolvedValue({result:true,output:'MOVES=0'} as any);
  const answer={input:'-',output:'MOVES=0',timeout:5};
  const {result}=setup({language:Language.CPP,taskId:'7',code:'C++ source',currentAnswer:answer,task:{answers:[answer]}});
  await act(async()=>{await result.current.handleRunCode();});
  expect(mockedApi.checkCode).toHaveBeenCalled();
  expect(mockedApi.runCode).not.toHaveBeenCalled();
});

});
