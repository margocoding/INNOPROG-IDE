import type { RoomLessonTask } from '../../../../types/roomLesson';
import React, { useMemo, useRef, useState } from "react";
import { isDesktop } from "../../../../utils/platform";
import { Task } from "../../../../types/task";
import { formatTaskTitle, getTaskType } from "../../../../utils/taskType";
import { isLegacyLessonTitle, processTaskDescription, removeDuplicateTaskHeading } from "./TaskDescription.utils";
import "./TaskDescription.css";
import { LazyLessonMarkdown } from "./LazyLessonMarkdown";
import { type TaskScrollSync, useTaskScrollSync } from "./useTaskScrollSync";

interface TaskDescriptionProps {
	task: Task | null;
	showTeacherTests?: boolean;
	restrictSelection?: boolean;
	lesson?: RoomLessonTask | null;
	language?: string;
	hideTopSpacing?: boolean;
	desktopSidebar?: boolean;
	desktopWidth?: number;
	scrollSync?: TaskScrollSync;
}

const TaskDescription: React.FC<TaskDescriptionProps> = ({
	task,
	showTeacherTests = false,
	restrictSelection = false,
	lesson,
	language,
	hideTopSpacing = false,
	desktopSidebar = false,
	desktopWidth = 38,
	scrollSync,
}) => {
	const [height, setHeight] = useState<number | null>(null);
	// Reserve room for the editor before opening the debugger. A manual resize wins.
	const [viewportHeight, setViewportHeight] = useState(window.innerHeight);
	React.useEffect(() => {
		if (!desktopSidebar) return;
		const resize = () => setViewportHeight(window.innerHeight);
		window.addEventListener("resize", resize);
		return () => window.removeEventListener("resize", resize);
	}, [desktopSidebar]);
	const defaultHeight = task?.illustration ? 260 : 200;
	const panelHeight = height ?? (desktopSidebar
		? Math.min(defaultHeight, Math.max(64, viewportHeight - 350))
		: defaultHeight);
	const resizeStart = useRef<{ pointerId: number; y: number; height: number } | null>(null);
	const scrollRef = useRef<HTMLDivElement | null>(null);
	useTaskScrollSync(scrollRef, task ? scrollSync : undefined);
	const description = task?.description;
	const descriptionLanguage = lesson?.language || task?.editor_language || language;
	const renderLegacyDescription = Boolean(task && (!lesson || lesson.platformId));
	const lessonTitle = lesson?.platformId && isLegacyLessonTitle(lesson.title, lesson.description)
		? lesson.topic?.trim()
		: lesson?.title;
	const headline = formatTaskTitle(lesson && !lesson.platformId ? lessonTitle : task?.title || lessonTitle);
	const legacyHtml = useMemo(() => renderLegacyDescription
		? { __html: removeDuplicateTaskHeading(processTaskDescription(description ?? "", descriptionLanguage), headline) }
		: undefined, [renderLegacyDescription, description, descriptionLanguage, headline]);
	const resizeBounds = () => ({ min: 64, max: Math.max(64, window.innerHeight - 200) });
	const resizeTo = (nextHeight: number) => {
		const { min, max } = resizeBounds();
		setHeight(Math.max(min, Math.min(max, nextHeight)));
	};
	const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
		if (event.button !== 0) return;
		const grip = event.currentTarget.getBoundingClientRect();
		if (event.pointerType === "touch" && (event.clientY < grip.top || event.clientY > grip.bottom)) return;
		event.preventDefault();
		resizeStart.current = { pointerId: event.pointerId, y: event.clientY, height: panelHeight };
		event.currentTarget.setPointerCapture(event.pointerId);
	};
	const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
		const start = resizeStart.current;
		if (start?.pointerId !== event.pointerId) return;
		resizeTo(start.height + event.clientY - start.y);
	};
	const stopResize = () => { resizeStart.current = null; };

	if (!task) return null;

	const isPasteTask = getTaskType(task) === "paste";
	const taskAnswer = task.answers?.[0];
	const teacherTests = showTeacherTests ? task.teacher_tests : undefined;
	const showPublicExample = task.has_public_example ?? (task.has_multiple_tests !== false);
	const rawTaskInput = showPublicExample
		? (isPasteTask
			? taskAnswer?.code_before?.trim()
			: taskAnswer?.input?.trim())
		: "";
	const taskInput = rawTaskInput && !/^[-–—]$/.test(rawTaskInput)
		? rawTaskInput
		: "";
	const hasPublicExample = showPublicExample
		&& !task.description?.includes("<b>Пример автоматической проверки</b>")
		&& Boolean(taskInput || taskAnswer?.output?.trim());

	return (
		<div
			className={`task-description-shell ${
				desktopSidebar ? "task-description-shell--sidebar" : ""
			} ${!hideTopSpacing && !isDesktop() ? "mt-[25px]" : ""}`}
			style={
				{
					"--task-panel-width": `${desktopWidth}%`,
				} as React.CSSProperties
			}
		>
			<div
				style={{
					position: "relative",
					height: `calc(${panelHeight}px + var(--task-description-touch-gap))`,
				}}
				className="task-description-panel flex-none bg-ide-secondary px-4 border-b border-ide-border"
			>
				<div
					ref={scrollRef}
					data-room-focus-task
					style={{
						overflow: "auto",
						height: "100%",
					}}
				>
					<div className="task-description-body container mx-auto">
						<div className="prose prose-invert max-w-none">
							{headline && <h2 className="lesson-task-title">{headline}</h2>}
							{task.illustration && (!lesson || lesson.platformId) && (
								<img
									key={task.illustration.src}
									className="task-description-illustration"
									src={task.illustration.src}
									alt={task.illustration.alt}
									decoding="async"
									onLoad={event => event.currentTarget.classList.add("ready")}
									onError={event => event.currentTarget.classList.add("failed")}
								/>
							)}
							{lesson && !lesson.platformId
								? lesson.descriptionFormat === "markdown"
									? <LazyLessonMarkdown source={lesson.description} language={lesson.language} />
								: <div className="room-focus-text whitespace-pre-wrap break-words">{lesson.description}</div>
								: <div className={`task-description-content${restrictSelection ? " restrict-task-selection" : ""}`} dangerouslySetInnerHTML={legacyHtml} />}
							{hasPublicExample && (
								<>
									<h3 className="task-example-title">Пример</h3>
									{task.input_file ? (
										<section className="task-file-preview" aria-label="Входные данные">
											<h4>Входные данные</h4>
											<p>
												Имя файла{" "}
												<a download={task.input_file.name}
													href={`data:text/csv;charset=utf-8,${encodeURIComponent(task.input_file.content)}`}>
													{task.input_file.name}
												</a>
											</p>
											<div className="task-file-table-scroll">
												<table>
													<thead><tr>{task.input_file.columns.map((column, index) => (
														<th key={index} scope="col">{column}</th>
													))}</tr></thead>
													<tbody>{task.input_file.rows.map((row, index) => (
														<tr key={index}>{row.map((cell, cellIndex) => (
															<td key={cellIndex}>{cell || <span aria-label="Пустое поле">—</span>}</td>
														))}</tr>
													))}</tbody>
												</table>
											</div>
										</section>
									) : taskInput && (
										<>
											<div className="mt-3">Входные данные:</div>
											<pre>{taskInput}</pre>
										</>
									)}
									{(!lesson || taskAnswer?.output) && <>
										<div className="mt-3">{task.input_file ? "Ожидаемый вывод для учебного файла" : "Выходные данные:"}</div>
										<pre>{taskAnswer?.output}</pre>
									</>}
								</>
							)}
							{Boolean(teacherTests?.length) && (
								<details className="task-teacher-tests" key={task.id}>
									<summary>
										<span>Посмотреть другие тесты</span>
										<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
											<path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
										</svg>
									</summary>
									{teacherTests?.map(test => (
										<div className="task-teacher-test" key={test.number}>
											<p className="task-teacher-test-number">Тест {test.number}</p>
											{"append_code" in test ? (
												<>
													<div>Код, который добавится в конце</div>
													<pre>{test.append_code}</pre>
												</>
											) : (
												<>
													<div>Входные данные</div>
													<pre>{test.input}</pre>
													{!test.input.trim() && <div className="task-teacher-test-note">
														{test.input === "\n" ? "Одна пустая строка" : "Только пробельные символы"}
													</div>}
													{test.output !== undefined && <>
														<div>Выходные данные</div>
														<pre>{test.output}</pre>
													</>}
												</>
											)}
										</div>
									))}
								</details>
							)}
						</div>
					</div>
				</div>

				<div
					className="task-description-row-resizer"
					role="separator"
					aria-label="Изменить высоту условия задания"
					aria-orientation="horizontal"
					aria-valuemin={resizeBounds().min}
					aria-valuemax={resizeBounds().max}
					aria-valuenow={panelHeight}
					tabIndex={0}
					onPointerDown={handlePointerDown}
					onPointerMove={handlePointerMove}
					onPointerUp={stopResize}
					onPointerCancel={stopResize}
					onLostPointerCapture={stopResize}
					onKeyDown={(event) => {
						if (event.key === "ArrowUp" || event.key === "ArrowDown") {
							event.preventDefault();
							resizeTo(panelHeight + (event.key === "ArrowUp" ? -24 : 24));
						}
					}}
				><span /></div>
			</div>
		</div>
	);
};

export default TaskDescription;
