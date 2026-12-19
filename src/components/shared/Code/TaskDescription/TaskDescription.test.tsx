import {
	processTaskDescription,
	stripInlineIdeFormattingHint,
} from "./TaskDescription.utils";
import { fireEvent, render, screen } from "@testing-library/react";
import TaskDescription from "./TaskDescription";

jest.mock("../../../../utils/platform", () => ({ isDesktop: () => true }));

describe("processTaskDescription", () => {
	it("keeps protocol field names as code inside a scrollable table", () => {
		const container = document.createElement("div");
		container.innerHTML = processTaskDescription(
			"<p>Проверьте <code>protocol</code>.</p><table><thead><tr><th>Поле</th></tr></thead>"
			+ "<tbody><tr><td><code>population</code></td></tr></tbody></table>",
		);
		const region = container.querySelector('[role="region"]');
		expect(region?.getAttribute("tabindex")).toBe("0");
		expect(region?.querySelector("table th")?.textContent).toBe("Поле");
		expect(region?.querySelector("table td code")?.textContent).toBe("population");
		expect(container.querySelector("p code")?.textContent).toBe("protocol");
	});

	it("removes inline IDE monospace formatting hint from task descriptions", () => {
		const description = `Реализуйте функцию

❗ При отправке кода текстом, примените форматирование Моноширинный к коду

Проверьте результат`;

		expect(stripInlineIdeFormattingHint(description)).toBe(
			"Реализуйте функцию\n\nПроверьте результат"
		);

		const processed = processTaskDescription(description);
		expect(processed).toContain("Реализуйте функцию");
		expect(processed).toContain("Проверьте результат");
		expect(processed).not.toContain("При отправке кода текстом");
		expect(processed).not.toContain("Моноширинный");
	});

	it("removes the legacy red marker with its emoji variation selector", () => {
		const description =
			'Условие задания.\n\n❗️ При отправке кода текстом, примените форматирование <b>Моноширинный</b> к коду';

		expect(stripInlineIdeFormattingHint(description)).toBe("Условие задания.");
		const processed = processTaskDescription(description);
		expect(processed).toBe("Условие задания.");
		expect(processed).not.toContain("❗");
	});

	it("removes inline IDE monospace formatting hint when the keyword is formatted as html", () => {
		const description =
			"<p>Условие задания</p><p>❗ При отправке кода текстом, примените форматирование <b>Моноширинный</b> к коду</p>";

		const processed = processTaskDescription(description);

		expect(processed).toBe("<p>Условие задания</p>");
		expect(processed).not.toContain("При отправке");
	});

	it("keeps escaped html tags visible in task text", () => {
		const description =
			"напишите код HTML для подключения JS файла. Используйте тег &lt;script&gt;";

		expect(processTaskDescription(description)).toBe(
			"Напишите код HTML для подключения JS файла. Используйте тег &lt;script&gt;"
		);

		const container = document.createElement("div");
		container.innerHTML = processTaskDescription(description);
		expect(container.textContent).toContain("Используйте тег <script>");
		expect(container.querySelector("script")).not.toBeInTheDocument();
	});

	it("keeps double-escaped html tags visible in task text", () => {
		const description = "используйте тег &amp;lt;script&amp;gt;";

		expect(processTaskDescription(description)).toBe(
			"Используйте тег &lt;script&gt;"
		);
	});

	it("renders paired safe html tags", () => {
		const description = "это <b>важно</b>";
		const container = document.createElement("div");

		container.innerHTML = processTaskDescription(description);

		expect(container.textContent).toBe("Это важно");
		expect(container.querySelector("b")).toHaveTextContent("важно");
	});

	it("preserves existing paired html formatting tags", () => {
		const description = "<p>условие</p>\nследующая строка";

		expect(processTaskDescription(description)).toBe(
			"<p>Условие</p><br>следующая строка"
		);
	});

	it("keeps one-line code as inline monospace code", () => {
		const description = "используйте <code>while</code>";
		const container = document.createElement("div");

		container.innerHTML = processTaskDescription(description);

		expect(container.textContent).toBe("Используйте while");
		expect(container.querySelector("pre")).not.toBeInTheDocument();
		expect(container.querySelector("code")).toHaveTextContent("while");
	});

	it("renders text in backticks with the inline code style", () => {
		const description = "создайте класс `Main` и выведите `<готово>`";
		const container = document.createElement("div");

		container.innerHTML = processTaskDescription(description);

		const codeElements = container.querySelectorAll("code.task-description-inline-code");
		expect(codeElements).toHaveLength(2);
		expect(codeElements[0]).toHaveTextContent("Main");
		expect(codeElements[1]).toHaveTextContent("<готово>");
		expect(container.querySelector("готово")).not.toBeInTheDocument();
		expect(container.textContent).not.toContain("`");
	});

	it("preserves the HTML wrapper, explicit languages, and literal fenced text", () => {
		const container = document.createElement("div");
		const literalHtml = '<script>alert("example")</script> &lt; &amp;';
		container.innerHTML = processTaskDescription([
			"<div><p>Перед запуском</p>",
			"```bash",
			"docker compose config --quiet",
			"````",
			"<p>проверьте `код` завершения</p>",
			"~~~html",
			literalHtml,
			"~~~",
			"</div>",
		].join("\r\n"), "python");

		const wrapper = container.firstElementChild;
		expect(wrapper?.tagName).toBe("DIV");
		expect(wrapper?.querySelector("pre code.language-bash")?.textContent).toBe("docker compose config --quiet");
		expect(wrapper?.querySelector("pre code.language-html")?.textContent).toBe(literalHtml);
		expect(wrapper?.querySelector("p .task-description-inline-code")).toHaveTextContent("код");
		expect(wrapper?.querySelector("script")).toBeNull();
	});

	it("preserves literal fence markers in an existing HTML code block", () => {
		const container = document.createElement("div");
		const text = "```python\nprint('example')\n```";
		container.innerHTML = processTaskDescription(`<pre><code>${text}</code></pre>`, "python");

		expect(container.querySelectorAll("pre")).toHaveLength(1);
		expect(container.querySelector("pre code")?.textContent).toBe(text);
	});

	it("renders one code block and does not show source line breaks between task paragraphs", () => {
		const container = document.createElement("div");
		container.innerHTML = processTaskDescription(
			"<p>Добавьте строку.</p>\n\n<pre><code>if ready:\n    print(1)</code></pre>\n<p>Выведите число.</p>",
			"python",
		);
		expect(Array.from(container.childNodes).map((node) => node.nodeName)).toEqual(["P", "PRE", "P"]);
		expect(container.querySelector("pre pre")).toBeNull();
		expect(container.querySelector("pre code")?.textContent).toBe("if ready:\n    print(1)");
	});

	it("renders multiline code as a code block and preserves indentation", () => {
		const description = `имеется код:
<code>
for (i = 0; i &lt; 10; i++) {
    console.log(i)
}
</code>
перепишите код`;
		const container = document.createElement("div");

		container.innerHTML = processTaskDescription(description);

		const pre = container.querySelector("pre");
		const code = container.querySelector("pre code");

		expect(pre).not.toBeNull();
		expect(code).toHaveClass("language-javascript");
		expect(code?.textContent).toBe(
			"for (i = 0; i < 10; i++) {\n    console.log(i)\n}"
		);
		expect(code?.querySelector(".token.keyword")).toHaveTextContent("for");
		expect(
			Array.from(code?.querySelectorAll(".token.operator") || []).some(
				(token) => token.textContent === "<"
			)
		).toBe(true);
		expect(pre?.innerHTML).not.toContain("<br>");
	});

	it("keeps unpaired tags visible as text", () => {
		const description = "используйте тег <script>";
		const container = document.createElement("div");

		container.innerHTML = processTaskDescription(description);

		expect(container.textContent).toBe("Используйте тег <script>");
		expect(container.querySelector("script")).not.toBeInTheDocument();
	});

	it("keeps unclosed safe tags visible as text", () => {
		const description = "это <b>важно";
		const container = document.createElement("div");

		container.innerHTML = processTaskDescription(description);

		expect(container.textContent).toBe("Это <b>важно");
		expect(container.querySelector("b")).not.toBeInTheDocument();
	});

	it("escapes dangerous paired tags", () => {
		const description = "код <script>alert(1)</script>";
		const container = document.createElement("div");

		container.innerHTML = processTaskDescription(description);

		expect(container.textContent).toBe("Код <script>alert(1)</script>");
		expect(container.querySelector("script")).not.toBeInTheDocument();
	});

	it("removes dangerous attributes from safe tags", () => {
		const description = '<b onclick="alert(1)">важно</b>';
		const container = document.createElement("div");

		container.innerHTML = processTaskDescription(description);

		expect(container.innerHTML).toBe("<b>Важно</b>");
		expect(container.querySelector("b")).not.toHaveAttribute("onclick");
	});

	it("removes javascript urls from links", () => {
		const description = '<a href="javascript:alert(1)">ссылка</a>';
		const container = document.createElement("div");

		container.innerHTML = processTaskDescription(description);

		expect(container.innerHTML).toBe("<a>Ссылка</a>");
		expect(container.querySelector("a")).not.toHaveAttribute("href");
	});
});

describe("TaskDescription component", () => {
	it("clears the illustration placeholder on failure and resets it for another source", () => {
		const show = (src: string) => <TaskDescription task={{
			id: 42, title: "Задача", description: "Условие", answers: [],
			illustration: { src, alt: "Схема" },
		}} />;
		const { rerender } = render(show("/first.png"));
		const image = () => screen.getByAltText("Схема");
		fireEvent.error(image());
		expect(image()).toHaveClass("failed");
		rerender(show("/second.png"));
		expect(image()).not.toHaveClass("failed");
		fireEvent.load(image());
		expect(image()).toHaveClass("ready");
	});

	it("drops the terminal period from the task title and keeps condition punctuation", () => {
		render(<TaskDescription task={{
			id: 810012,
			title: "Бронирование студии.",
			description: "Выведите итоговую стоимость.",
			answers: [],
		}} />);

		expect(screen.getByRole("heading", { name: "Бронирование студии" })).toBeInTheDocument();
		expect(screen.getByText("Выведите итоговую стоимость.")).toBeInTheDocument();
	});

	it("shows a title only once when an older condition starts with the same heading", () => {
		render(<TaskDescription task={{
			id: 810013,
			title: "Найдите сумму",
			description: "<h3>Найдите <strong>сумму</strong>.</h3><p>Сложите два числа.</p><h3>Формат ответа</h3>",
			answers: [],
		}} />);

		expect(screen.getAllByRole("heading", { name: /Найдите сумму/ })).toHaveLength(1);
		expect(screen.getByText("Сложите два числа.")).toBeInTheDocument();
		expect(screen.getByRole("heading", { name: "Формат ответа" })).toBeInTheDocument();
	});

	it("keeps a different opening heading and headings inside the condition", () => {
		render(<TaskDescription task={{
			id: 810014,
			title: "Проверьте вывод",
			description: "<h3>Исходные данные</h3><p>Даны две строки.</p><h3>Проверьте вывод</h3>",
			answers: [],
		}} />);

		expect(screen.getByRole("heading", { name: "Исходные данные" })).toBeInTheDocument();
		expect(screen.getByRole("heading", { name: "Проверьте вывод", level: 3 })).toBeInTheDocument();
	});

	it("renders the single public sample input/output and safely resizes", () => {
		const { container } = render(
			<TaskDescription
				task={{
					description: "решите задачу",
					has_multiple_tests: true,
					answers: [{ input: "1", output: "2" }],
				} as any}
			/>
		);
		expect(screen.getByText("Решите задачу")).toBeInTheDocument();
		expect(screen.getByRole("heading", { name: "Пример", level: 3 }).nextElementSibling)
		.toBe(screen.getByText("Входные данные:"));
	expect(screen.getByText("Входные данные:")).toHaveClass("mt-3");
		const handle = container.querySelector('[role="separator"]') as HTMLElement;
		jest.spyOn(handle, "getBoundingClientRect").mockReturnValue({
			top: 180,
			bottom: 212,
		} as DOMRect);
		window.PointerEvent = MouseEvent as typeof PointerEvent;
		handle.setPointerCapture = jest.fn();
		const pointer = (name: string, clientY: number) =>
			Object.assign(new MouseEvent(name, { bubbles: true, button: 0, clientY }), {
				pointerId: 1,
				pointerType: "touch",
			});

		fireEvent(handle, pointer("pointerdown", 177));
		fireEvent(handle, pointer("pointermove", 310));
		expect(handle).toHaveAttribute("aria-valuenow", "200");
		expect(handle.setPointerCapture).not.toHaveBeenCalled();

		fireEvent(handle, pointer("pointerdown", 210));
		fireEvent(handle, pointer("pointermove", 310));
		expect(handle).toHaveAttribute("aria-valuenow", "300");
		fireEvent.pointerCancel(handle);
		fireEvent(handle, pointer("pointermove", 410));
		expect(handle).toHaveAttribute("aria-valuenow", "300");
		fireEvent.keyDown(handle, { key: "ArrowUp" });
		expect(handle).toHaveAttribute("aria-valuenow", "276");
	});

	it.each(["-", "–", "—"])(
		"hides the technical %s input placeholder and keeps the output",
		(input) => {
			render(
				<TaskDescription
					task={{
						description: "выведите результат",
						has_multiple_tests: true,
						answers: [{ input, output: "Java готова к работе" }],
					} as any}
				/>
			);

			expect(screen.queryByText("Входные данные:")).toBeNull();
			expect(screen.getByText("Выходные данные:")).toBeInTheDocument();
			expect(screen.getByText("Java готова к работе")).toBeInTheDocument();
		}
	);

	it("does not expose the only test of a regular code task", () => {
		render(
			<TaskDescription
				task={{
					description: "решите задачу",
					task_type: "code",
					has_multiple_tests: false,
					answers: [{ input: "private input", output: "private output" }],
				} as any}
			/>
		);

		expect(screen.getByText("Решите задачу")).toBeInTheDocument();
		expect(screen.queryByText("Входные данные:")).toBeNull();
		expect(screen.queryByText("Выходные данные:")).toBeNull();
		expect(screen.queryByText("private input")).toBeNull();
		expect(screen.queryByText("private output")).toBeNull();
	});

	it("shows the expected output of an explicitly public single paste example", () => {
    render(<TaskDescription task={{ description: "Дополните класс", task_type: "paste",
      has_multiple_tests: false, has_public_example: true,
      answers: [{ code_before: "", code_after: "print(-robot1)", output: "Фиолетовый робот -1" }],
    } as any} />);
    expect(screen.getByText("Выходные данные:")).toBeInTheDocument();
    expect(screen.getByText("Фиолетовый робот -1")).toBeInTheDocument();
    expect(screen.queryByText("print(-robot1)")).toBeNull();
  });

	it("shows the public training CSV as both a downloadable file and a readable table", () => {
		const csv = "город,выручка\nМосква,10\nКазань,\n";
		render(<TaskDescription task={{
			id: 900001,
			description: "Найдите общую выручку",
			has_public_example: true,
			has_multiple_tests: false,
			input_file: {
				name: "sales.csv",
				content: csv,
				columns: ["город", "выручка"],
				rows: [["Москва", "10"], ["Казань", ""]],
			},
			answers: [{ id: 1, code_before: "", code_after: "", output: "10", hint: "", timeout: 30 }],
		}} />);
		const download = screen.getByRole("link", { name: "sales.csv" });
		expect(download).toHaveAttribute("download", "sales.csv");
		expect(decodeURIComponent(download.getAttribute("href")!.split(",")[1])).toBe(csv);
		expect(screen.getByRole("columnheader", { name: "выручка" })).toBeInTheDocument();
		expect(screen.getByRole("row", { name: /Москва 10/ })).toBeInTheDocument();
		expect(screen.getByRole("row", { name: /Казань Пустое поле/ })).toBeInTheDocument();
		const expectedOutputLabel = screen.getByText("Ожидаемый вывод для учебного файла");
		expect(expectedOutputLabel.nextElementSibling).toHaveTextContent("10");
	});

	it("keeps paste wrappers in the editor instead of duplicating them in the description", () => {
		const { rerender } = render(
			<TaskDescription
				task={{
					description: "дополните",
					task_type: "paste",
					answers: [
						{
							hint: "f('first', 'second')",
							code_before: "public setup",
							code_after: "print(f('first', 'second'))",
							output: "done",
						},
						{},
					],
				} as any}
				hideTopSpacing
			/>
		);
		expect(screen.getByText("public setup")).toBeInTheDocument();
		expect(screen.queryByText("f('first', 'second')")).toBeNull();
		rerender(<TaskDescription task={null} />);
		expect(screen.queryByText("public setup")).toBeNull();
	});

	it("hides input and output for a paste task with only one test", () => {
		render(
			<TaskDescription
				task={{
					description: "дополните",
					task_type: "paste",
					has_multiple_tests: false,
					answers: [
						{
							code_before: "public setup",
							code_after: "print(result)",
							output: "done",
						},
					],
				} as any}
			/>
		);

		expect(screen.getByText("Дополните")).toBeInTheDocument();
		expect(screen.queryByText("Входные данные:")).toBeNull();
		expect(screen.queryByText("Выходные данные:")).toBeNull();
		expect(screen.queryByText("public setup")).toBeNull();
		expect(screen.queryByText("done")).toBeNull();
	});

	it("keeps the first public example for paste tasks with multiple tests", () => {
		render(
			<TaskDescription
				task={{
					description: "дополните",
					task_type: "paste",
					has_multiple_tests: true,
					answers: [
						{
							code_before: "public setup",
							code_after: "print(result)",
							output: "done",
						},
					],
				} as any}
			/>
		);

		expect(screen.getByText("Входные данные:")).toBeInTheDocument();
		expect(screen.getByText("Выходные данные:")).toBeInTheDocument();
		expect(screen.getByText("public setup")).toBeInTheDocument();
		expect(screen.getByText("done")).toBeInTheDocument();
	});

	it("falls back to code-before for legacy paste payloads without a hint", () => {
		render(
			<TaskDescription
				task={{
					description: "дополните",
					task_type: "paste",
					answers: [{ code_before: "legacy prefix", output: "done" }],
				} as any}
			/>
		);

		expect(screen.getByText("legacy prefix")).toBeInTheDocument();
	});

	it("uses a full-height desktop sidebar without the horizontal resize handle", () => {
		const { container } = render(
			<TaskDescription
				task={{ description: "условие", answers: [{}] } as any}
				desktopSidebar
				desktopWidth={38}
			/>
		);
		const shell = container.querySelector(".task-description-shell");
		expect(shell).toHaveClass("task-description-shell--sidebar");
		expect(shell).toHaveStyle("--task-panel-width: 38%");
		expect(
			container.querySelector(".task-description-row-resizer")
		).toBeInTheDocument();
	});
});

it("shows extra tests as a disclosure only in the cabinet task view", () => {
	const task = {
		id: 42,
		description: "Проверьте функцию",
		teacher_tests: [
			{ number: 2, input: "4\n20", output: "5" },
			{ number: 3, append_code: "assert f(2) == 2" },
		],
	};
	const { rerender } = render(<TaskDescription task={task} />);
	expect(screen.queryByText("Посмотреть другие тесты")).not.toBeInTheDocument();
	rerender(<TaskDescription task={task} showTeacherTests />);
	const summary = screen.getByText("Посмотреть другие тесты").closest("summary")!;
	const details = summary.closest("details");
	expect(details).not.toHaveAttribute("open");
	fireEvent.click(summary);
	expect(details).toHaveAttribute("open");
	expect(screen.getByText("Выходные данные")).toBeVisible();
	expect(screen.getByText("assert f(2) == 2")).toBeVisible();
	rerender(<TaskDescription task={{ ...task, teacher_tests: [] }} showTeacherTests />);
	expect(screen.queryByText("Посмотреть другие тесты")).not.toBeInTheDocument();
});

it("keeps the task title visible while the Markdown renderer loads", async () => {
	render(
		<TaskDescription
			task={{ description: "" } as any}
			lesson={{
				title: "Обработка данных",
				description: "## Входные данные",
				descriptionFormat: "markdown",
				moduleId: 1,
				language: "python",
				initialCode: "",
				input: "",
			}}
		/>,
	);

	expect(screen.getByRole("heading", { name: "Обработка данных" })).toBeVisible();
	expect(screen.getByRole("status", { name: "Загрузка условия задания" })).toBeVisible();
	expect(await screen.findByRole("heading", { name: "Входные данные" })).toBeVisible();
	expect(screen.queryByRole("status", { name: "Загрузка условия задания" })).not.toBeInTheDocument();
});
