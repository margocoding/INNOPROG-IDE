import { compiledStarters } from "../CodeEditor/compiledStarters";
import { debugLanguage, DebugLauncher, ObservedDebug, sourceKey } from "../CodeEditor/debugger";
import PythonDebugger, {DebugPanel} from "../CodeEditor/PythonDebugger";
import type { EditorView } from "@codemirror/view";
import { HistoryRoom } from "../CodeEditor/RoomVersions";
import { isDocument, runtimes } from "../CodeEditor/editorLanguage";
import { runtimeIssue } from "../CodeEditor/diagnostics";
import { useEditorTheme, setEditorTheme } from "../../../../utils/editorTheme";
import { LessonSelection, RoomLessonState } from '../../../../types/roomLesson';
import { CodeIcon, TerminalIcon, InputIcon } from '../ConsoleSection/ConsoleIcons';
import ConsoleSection from '../ConsoleSection/ConsoleSection';
import { MAX_SHARED_SQL_BYTES, SHARED_SQL_TOO_LARGE, sharedOutputChunks, useSharedRoomConsole, type RunMode, type SharedConsoleSnapshot } from '../../../../hooks/useSharedRoomConsole';
import { useConsoleExecution, CONSOLE_LANGUAGES } from '../../../../hooks/useConsoleExecution';
import { extractPasteRoomCode, pasteTaskWrappers } from "../../../../utils/pasteTaskWrappers";
import { useDisclosure } from "@heroui/react";
import React, { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { SqliteWorkspace } from "../../../../services/sqliteWorkspace";
import { useCodeExecution, type ExecutionAction } from "../../../../hooks/useCodeExecution";
import { api } from "../../../../services/api";
import { getInitialCode, getInitialTask } from "../../../../services/initialTask";
import { clearSubmittedTaskCodeDraft, readTaskCodeDraft, taskCodeDraftKey, writeTaskCodeDraft } from "../../../../services/taskCodeDraft";
import { Answer, Language, Task } from "../../../../types/task";
import { postToParent, resolveParentOrigin } from "../../../../utils/parentMessaging";
import {
  normalizeTaskLanguage,
  resolveConfigurationTaskLanguage,
  resolveTaskLanguage,
} from "../../../../utils/taskLanguage";

import { Socket } from "socket.io-client";
import type * as Y from "yjs";
import CodeEditorSection from "../CodeEditorSection/CodeEditorSection";
import Loader, { EditorSkeleton } from "../../Room/Loader/Loader";
import OutputSection from "../OutputSection/OutputSection";
import SubmitModal from "../SubmitModal/SubmitModal";
import TaskDescription from "../TaskDescription/TaskDescription";
import Header from "../../Header/Header";
import Footer from "../../Footer/Footer";
import Resizer from "../Resizer/Resizer";
import { CursorData, RoomMember } from "../../../../hooks/useWebSocket";
import "./IDE.css";
import { useRoomFocus } from "./useRoomFocus";
import "./RoomFocus.css";

const LessonPicker = lazy(() => import('../../Room/LessonPicker/LessonPicker'));

interface RoomPermissions {
  studentCursorEnabled: boolean;
  studentSelectionEnabled: boolean;
  studentEditCodeEnabled: boolean;
}

interface WebSocketData {
  socket: Socket | null;
  keepRoomConnected?: (keep: boolean) => void;
  lesson?: RoomLessonState;
  selectLesson?: (selection: LessonSelection, expectedRevision?: number) => Promise<void>;
  isConnected: boolean;
  isJoinedRoom: boolean;
  connectionError: string | null;
  roomMembers: RoomMember[];
  cursors: Map<string, CursorData>;
  completeSession: () => void;
  selections: Map<
    string,
    {
      line?: number;
      column?: number;
      selectionStart?: { line: number; column: number };
      selectionEnd?: { line: number; column: number };
      selectedText?: string;
      userColor: string;
    }
  >;
  myUserColor: string;
  roomPermissions: RoomPermissions;
  isTeacher?: boolean;
  sendCursorPosition: (position: [number, number]) => void;
  sendSelection: (selectionData: {
    line?: number;
    column?: number;
    selectionStart?: { line: number; column: number };
    selectionEnd?: { line: number; column: number };
    selectedText?: string;
  }) => void;
  onSendUpdate?: (update: Uint8Array) => void;
  updatesFromProps?: unknown[];
  sendEditMember: (username?: string) => void;
  sendRoomPermissions: (permissions: RoomPermissions) => void;
  completed: boolean;
  sendChangeLanguage: (language: Language) => void;
  language?: Language;
  joinedCode?: string;
  codeSyncState?:
    | "connecting"
    | "joined"
    | "synchronizing"
    | "synchronized"
    | "reconnecting"
    | "waiting-permission";
  hasPendingCodeChanges?: boolean;
  showSyncSuccess?: boolean;
  hasDurableStorageError?: boolean;
  isPersistRetrying?: boolean;
  isSessionReplaced?: boolean;
  resumeRoomSession?: () => void;
  isCodeQueueRestored?: boolean;
  bindYDoc?: (doc: Y.Doc | null) => void;
}

interface IDEProps {
  webSocketData?: WebSocketData;
  telegramId: string;
}

const DEFAULT_HTML_TEMPLATE = `<!DOCTYPE html>
<html lang="ru">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Document</title>
    <style>
      body {
        font-family: sans-serif;
        padding: 24px;
      }
    </style>
  </head>
  <body>
    <h1>Привет, HTML!</h1>
    <p>Начните редактировать код слева.</p>
  </body>
</html>`;
const DEFAULT_BASH_TEMPLATE = "#!/bin/bash";

const IDE: React.FC<IDEProps> = React.memo(({ webSocketData, telegramId }) => {
  const [searchParams, setSearchParams] = useSearchParams();
  const taskTheme = useEditorTheme();
  const lesson = webSocketData?.lesson;
  const lessonTask = lesson?.task;
  const [task, setTask] = useState<Task | null>(null);
  const roomId = searchParams.get("roomId");
  const standalone = !searchParams.get("task_id") && !roomId;
  const [tabDraft] = useState(() => {
    if (!standalone) return null;
    try { return sessionStorage.getItem("innoprog:ide:tab-code"); }
    catch { return null; }
  });
  const [draftCode, setCode] = useState<string>(tabDraft ?? "");
  const [clearedLanguage, setClearedLanguage] = useState<string | null>(null);
  const [output, setOutput] = useState<string>("");
  const [runInputData, setRunInputData] = useState<string>("");
  const [activeTab, setActiveTab] = useState<"editor" | "output">("editor");
  const [outputCollapsed, setOutputCollapsed] = useState(false);
  const [status, setStatus] = useState<"idle" | "success" | "error">("idle");
  const [currentAnswer, setCurrentAnswer] = useState<Answer | null>(null);
  const [submitResult, setSubmitResult] = useState<
    "success" | "error" | "no_data"
  >("success");
  const [submitMessage, setSubmitMessage] = useState<string>("");
  const [inputData, setInputData] = useState<string>("");
  const [outputData, setOutputData] = useState<string>("");
  const [isOutputData, setIsOutputData] = useState<boolean>(false);
  const [isInputData, setIsInputData] = useState<boolean>(true);
  const [hasJoinedOnce, setHasJoinedOnce] = useState<boolean>(false);
  const [showBlockingLoader, setShowBlockingLoader] = useState<boolean>(true);
  const [taskLoadFailed, setTaskLoadFailed] = useState(false);
  const [taskDataReady, setTaskDataReady] = useState<boolean>(false);
  const [initialCodeReady, setInitialCodeReady] = useState<boolean>(false);
  const [initialCodeLoadFailed, setInitialCodeLoadFailed] =
    useState<boolean>(false);
  const [isAutoHtmlTemplateActive, setIsAutoHtmlTemplateActive] =
    useState(false);
  const [isAutoBashTemplateActive, setIsAutoBashTemplateActive] =
    useState(false);
  const loaderTimeoutRef = useRef<number | null>(null);
  const roomStateAppliedRef = useRef<boolean>(false);
  const wasHtmlModeRef = useRef(tabDraft !== null);
  const wasBashModeRef = useRef(tabDraft !== null);
  const announcedReadyKeyRef = useRef("");
  const primaryActionPendingRef = useRef(false);
  const [requestingSharedConsole, setRequestingSharedConsole] = useState(false);
  const [editorWidth, setEditorWidth] = useState<number>(() => {
    const saved = localStorage.getItem("innoprog-editor-width");
    return saved ? parseFloat(saved) : 50;
  });
  const [taskPanelWidth, setTaskPanelWidth] = useState<number>(() => {
    const saved = localStorage.getItem("innoprog-task-panel-width");
    return saved ? parseFloat(saved) : 38;
  });
  const [desktopEditorHeight, setDesktopEditorHeight] = useState<number | null>(() => {
    const saved = parseFloat(localStorage.getItem("innoprog-task-editor-height") || "");
    return Number.isFinite(saved) ? saved : null;
  });

  const { onOpen, onOpenChange, isOpen, onClose } = useDisclosure();

  const taskId = lesson?.revision ? null : searchParams.get("task_id") || null;
  const [hostExpanded, setHostExpanded] = useState(false);
  useEffect(() => {
    setHostExpanded(false);
    const onViewport = (event: MessageEvent) => {
      const origin = resolveParentOrigin();
      if (!origin || event.origin !== origin || event.source !== window.parent) return;
      const payload = event.data;
      if (payload?.source !== "innoprog-platform" || payload?.type !== "innoprog:ide-viewport"
        || payload?.version !== 1 || String(payload.taskId) !== String(taskId)
        || typeof payload.expanded !== "boolean") return;
      setHostExpanded(payload.expanded);
    };
    window.addEventListener("message", onViewport);
    return () => window.removeEventListener("message", onViewport);
  }, [taskId]);
  const fixedConfigurationLanguage = resolveConfigurationTaskLanguage(taskId);
  const metadataConfigurationLanguage =
    task?.submission_ui === "ide" &&
    (task.editor_language === Language.DOCKERFILE ||
      task.editor_language === Language.YAML)
      ? task.editor_language
      : null;
  const configurationLanguage =
    metadataConfigurationLanguage || fixedConfigurationLanguage;
  const roomLanguage = roomId ? normalizeTaskLanguage(webSocketData?.language) : null;
  const urlLanguage = searchParams.get("lang");
  const requestedLanguage =
    configurationLanguage ||
    roomLanguage ||
    (lesson?.revision ? normalizeTaskLanguage(lesson.language) : null) ||
    normalizeTaskLanguage(task?.editor_language) ||
    resolveTaskLanguage(taskId, urlLanguage);
  const language = ((!standalone && isDocument(requestedLanguage)) || (taskId && Object.hasOwn(runtimes,requestedLanguage))) ? resolveTaskLanguage(taskId, null) : requestedLanguage;
  // Unedited starters belong to the current language, never to the saved draft.
  // Clearing the editor intentionally must leave it blank until it is reopened.
  useEffect(() => setClearedLanguage(null), [language]);
  const starterCode = standalone && draftCode === "" && clearedLanguage !== language
    ? compiledStarters[language as Language] : undefined;
  const code = starterCode?.code ?? draftCode;
  const suppliedAnswerId = searchParams.get("answer_id")?.trim() || "";
  // Saved code belongs to the verified user and task. Direct task links may
  // omit the submission ID, so allocate one for this task visit as well.
  const answer_id = useMemo(() => suppliedAnswerId || (taskId
    ? (globalThis.crypto?.randomUUID?.() || `ide-${Date.now()}-${Math.random().toString(36).slice(2)}`)
    : null), [suppliedAnswerId, taskId]);
  const historySocket = webSocketData?.isJoinedRoom ? webSocketData.socket : null;
  const historyRoom = useMemo(() => roomId ? {
    roomId, telegramId, socket: historySocket, lessonRevision: lesson?.revision ?? 0,
  } : null, [roomId, telegramId, historySocket, lesson?.revision]);
  const sqliteWorkspace = useMemo(() => roomId || taskId ? undefined : new SqliteWorkspace(), [roomId, taskId]);
  useEffect(() => {
    if (!sqliteWorkspace || language !== Language.SQL) return;
    let current = true;
    void sqliteWorkspace.restore().then(source => {
      if (current && tabDraft === null && source !== undefined) setCode(previous => previous || source);
    });
    return () => { current = false; };
  }, [language, sqliteWorkspace, tabDraft]);

  const joinedFocusSocket = webSocketData?.isJoinedRoom && webSocketData.isConnected && !webSocketData.completed
    ? webSocketData.socket : null;
  const canShowRoomPlace = Boolean(roomId && joinedFocusSocket && webSocketData?.isTeacher);
  const roomFocus = useRoomFocus({
    socket: joinedFocusSocket, roomId, telegramId, lessonRevision: lesson?.revision ?? 0, taskId,
    owner: canShowRoomPlace, setTab: setActiveTab,
  });
  const taskScrollSocket = roomId && telegramId && webSocketData?.isJoinedRoom &&
    webSocketData.isConnected && !webSocketData.completed &&
    webSocketData.roomPermissions.studentCursorEnabled ? webSocketData.socket : null;
  const lightTheme = taskTheme === "light";

  function toggleTaskTheme() {
    setEditorTheme(lightTheme ? "dark" : "light");
  }

  const isHtmlMode = language === Language.HTML;
  const documentMode = standalone && isDocument(language);
  const [documentResult, setDocumentResult] = useState<string>();
  useEffect(() => setDocumentResult(undefined), [language]);
  const desktopTaskMode = Boolean(lessonTask || (taskId && task && !isHtmlMode));
  const isConfigurationMode = Boolean(configurationLanguage);
  const configurationFileName = isConfigurationMode
    ? language === Language.DOCKERFILE
      ? "Dockerfile"
      : fixedConfigurationLanguage === Language.YAML
      ? "compose.yaml"
      : undefined
    : undefined;
  const isBashMode = language === Language.BASH;
  const telegramWebAppUserId = roomId
    ? null
    : window.Telegram?.WebApp?.initDataUnsafe?.user?.id?.toString();
  const clientId =
      searchParams.get("telegramId") ||
      searchParams.get("client_id") ||
      telegramId ||
      telegramWebAppUserId ||
      localStorage.getItem("telegramId") ||
      "";
  const userId = Number.parseInt(clientId, 10) || 0;
  const draftKey = roomId ? null : taskCodeDraftKey(userId, taskId);
  const loadedDraftKey = useRef<string | null>(null);
  const platform = searchParams.get("platform");
  const platforma = searchParams.get("platforma");
  const isEmbeddedApp = useMemo(() => {
    const isAppPlatform = platform === "app" || platforma === "app";

    try {
      return isAppPlatform && window.self !== window.top;
    } catch {
      return isAppPlatform;
    }
  }, [platform, platforma]);

  const submitOnly = isConfigurationMode || (isEmbeddedApp && !roomId && language === Language.JAVA &&
    task?.has_public_example === false && !task.answers?.length);

  const parentOrigin = resolveParentOrigin();
  const isCabinetTask = isEmbeddedApp && !roomId && Boolean(parentOrigin) &&
    (document.referrer === parentOrigin || document.referrer.startsWith(`${parentOrigin}/`));

  useLayoutEffect(() => {
    document.body.classList.toggle("light", lightTheme);
    return () => {
      document.body.classList.remove("light");
    };
  }, [lightTheme]);

  const shareSelections = webSocketData?.roomPermissions.studentSelectionEnabled !== false;
  const consoleExecution = useConsoleExecution();
  const shared = useSharedRoomConsole(
    webSocketData?.socket, webSocketData?.isJoinedRoom, roomId, telegramId, lesson?.revision ?? 0,
    command => {
      if (command.type === 'stop') consoleExecution.stop();
      else if (command.type === 'clear') consoleExecution.clear();
      else consoleExecution.send(command.type, command.data);
    },
    consoleExecution.stop,
    webSocketData?.keepRoomConnected,
    shareSelections,
  );
  const { isRunning, executionAction, embeddedTaskGrading, checkProgress, outputMismatch, programOutput, outputImages, sqlResults, handleRunCode: runCode, onSendCheck, setCurrentCode } =
    useCodeExecution({
      currentAnswer,
      sqliteWorkspace,
      task,
      code,
      inputData: isInputData ? inputData : "",
      outputData: isOutputData ? outputData : "",
      roomWorkspace: Boolean(lesson?.revision),
      taskId,
      answer_id,
      clientId,
      language,
      setOutput,
      setRunInputData,
      onRunFinished: () => setOutputCollapsed(false),
      onCodeAccepted: submittedCode => clearSubmittedTaskCodeDraft(draftKey, submittedCode),
      setStatus,
      setActiveTab,
      setSubmitResult,
      onOpen,
      status,
      isInIframe: isEmbeddedApp,
      setSubmitMessage,
    });

  const [selectedRunMode, setSelectedRunMode] = useState<RunMode>();
  useEffect(() => {
    if (shared.enabled !== undefined) setSelectedRunMode(current => current ?? (shared.enabled ? 'console' : 'batch'));
  }, [shared.enabled]);
  const [dismissedRun, setDismissedRun] = useState<string>();
  const [batchRun, setBatchRun] = useState<{ id: string; phase: 'running' | 'finished' }>();
  const standaloneEditor = !taskId && !roomId;
  const consoleAvailable = !taskId && CONSOLE_LANGUAGES.has(language);
  const [detachedDraft, setDetachedDraft] = useState<typeof shared.detachedRun>();
  useEffect(() => {
    const detached = shared.detachedRun;
    if (!detached) return;
    setSelectedRunMode(shared.run?.mode);
    setDismissedRun(detached.id);
    setDetachedDraft(detached);
  }, [shared.detachedRun]);
  const sharedRun = shared.run?.id === dismissedRun || shared.run?.id === shared.detachedRun?.id ? null : shared.run;
  const sharedConsoleRun = sharedRun?.mode === 'console' ? sharedRun : null;
  const sharedBatchRun = sharedRun?.mode === 'batch' ? sharedRun : null;
  const sharedBatchObserver = Boolean(sharedBatchRun &&
    (sharedBatchRun.id !== shared.startedRunId || sharedBatchRun.snapshot.state === 'error'));
  const useSharedBatchOutput = sharedBatchObserver || Boolean(sharedBatchRun && shared.isRunning);
  const observedBatch = useSharedBatchOutput ? sharedBatchRun?.snapshot.batch : undefined;
  const ownsSharedBatch = Boolean(sharedBatchRun && !sharedBatchObserver);
  const sharedSqlLimitExceeded = useMemo(() => Boolean(ownsSharedBatch &&
    sqlResults.length && !outputMismatch &&
    new TextEncoder().encode(JSON.stringify(sqlResults)).length > MAX_SHARED_SQL_BYTES),
  [ownsSharedBatch, sqlResults, outputMismatch]);
  const runMode = sharedRun?.mode ?? selectedRunMode ?? (shared.enabled ? 'console' : 'batch');
  const consoleMode = Boolean(sharedConsoleRun) || (consoleAvailable && runMode === 'console');
  const activeConsole = sharedConsoleRun ? {
    ...consoleExecution,
    state: sharedConsoleRun.snapshot.state,
    outputChunks: sharedConsoleRun.snapshot.chunks,
    transcript: sharedConsoleRun.snapshot.chunks.map(chunk => chunk.text).join(''),
    message: sharedConsoleRun.snapshot.message,
    exitCode: sharedConsoleRun.snapshot.exitCode,
    remaining: Math.max(0, Math.ceil((sharedConsoleRun.snapshot.deadline - Date.now()) / 1000)),
    isRunning: shared.isRunning,
    send: shared.send,
    stop: () => shared.send('stop'),
    clear: () => shared.clearOutput(),
  } : consoleExecution;
  const displayConsole = requestingSharedConsole && !shared.isRunning
    ? { ...activeConsole, state: 'connecting' as const }
    : activeConsole;
  const consoleBusy = requestingSharedConsole || consoleExecution.isRunning || shared.isRunning;
  const desktopOutputLayout = desktopTaskMode && activeTab === "output" && !consoleMode && !isHtmlMode;
  const desktopOutputCollapsed = desktopOutputLayout && outputCollapsed;
  const consoleContext = `${roomId || ''}:${taskId || ''}`;
  const previousConsoleContext = useRef(consoleContext);
  useEffect(() => {
    if (previousConsoleContext.current !== consoleContext) consoleExecution.stop();
    previousConsoleContext.current = consoleContext;
  }, [consoleContext, consoleExecution.stop]);

  const seenRun = useRef<string>();
  useEffect(() => {
    if (shared.run && seenRun.current !== shared.run.id) {
      seenRun.current = shared.run.id;
      if (shared.isRunning || shared.run.mode === 'batch') {
        setActiveTab('output');
        setOutputCollapsed(false);
      }
    }
  }, [shared.run, shared.isRunning]);

  const { start: startSharedRun, ownsRun: ownsSharedRun, publish: publishSharedRun } = shared;
  const [lastRun, setLastRun] = useState<{ code: string; language: string; mode: RunMode }>();
  const [observedSource, setObservedSource] = useState<{ id: string; code: string; language: string }>();
  useEffect(() => {
    // Capture once, while both clients are showing the start of this run.
    if (sharedRun && shared.isRunning && sharedRun.id !== observedSource?.id) {
      setObservedSource({ id: sharedRun.id, code, language });
    }
  }, [sharedRun, shared.isRunning, observedSource, code, language]);

  const runText = consoleMode
    ? displayConsole.outputChunks?.filter(chunk => chunk.stream === "stderr").map(chunk => chunk.text).join("")
    : useSharedBatchOutput
      ? observedBatch?.status === "error" ? observedBatch.output : ""
      : status === "error" && !isRunning ? output : "";
  const source = sharedRun && sharedRun.id !== shared.startedRunId
    ? observedSource?.id === sharedRun.id ? observedSource : undefined
    : lastRun?.mode === (consoleMode ? "console" : "batch") ? lastRun : undefined;
  const issue = source?.code === code && source.language === language ? runText : undefined;
  const selected = currentAnswer ?? task?.answers?.[0];
  const prefix = pasteTaskWrappers(task, selected).before;
  // The batch runner inserts one newline after code_before. The editor may pad the example.
  const offset = consoleMode ? 0 : prefix.split("\n").length - 1
    - (selected?.code_before ? selected.code_before.split("\n").length : 0);
  const problem = useMemo(() => runtimeIssue(issue, offset), [issue, offset]);
  const errorLink = problem && problem.line <= (prefix + code).split("\n").length ? (
    <button className="ide-error-link" title="Перейти к строке в редакторе" type="button" onClick={() => {
      if (window.innerWidth < 768 || (desktopTaskMode && !desktopOutputLayout)) setActiveTab("editor");
      requestAnimationFrame(() => window.dispatchEvent(new Event("ide-focus-error")));
    }}>
      <span>Ошибка в строке {problem.line}</span>
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none"
        stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M20 5v6a4 4 0 0 1-4 4H4m5-5-5 5 5 5" />
      </svg>
    </button>
  ) : null;
  const handleRunCode = async () => {
    if (documentMode) return;
    setLastRun({ code, language, mode: "batch" });
    if (!shared.enabled || (status === 'success' && taskId)) {
      setSelectedRunMode('batch');
      setDismissedRun(shared.run?.id);
      await runCode();
      return;
    }
    const id = await startSharedRun('batch');
    if (!id) return;
    setBatchRun({ id, phase: 'running' });
    try {
      await runCode();
    } finally {
      setBatchRun({ id, phase: 'finished' });
    }
  };

  const { state: consoleState, outputChunks, message: consoleMessage, exitCode, remaining } = consoleExecution;
  const sharedMode = shared.run?.mode;
  useEffect(() => {
    if (sharedMode === 'console' && consoleState !== 'idle') {
      publishSharedRun({
        state: consoleState, chunks: sharedOutputChunks(outputChunks), message: consoleMessage, exitCode,
        deadline: remaining > 0 ? Date.now() + remaining * 1000 : 0,
      });
    }
  }, [sharedMode, consoleState, outputChunks, consoleMessage, exitCode, remaining, publishSharedRun]);

  const sharedRunId = shared.run?.id;
  useEffect(() => {
    if (sharedMode !== 'batch' || !batchRun || sharedRunId !== batchRun.id) return;
    const snapshot: SharedConsoleSnapshot = {
      state: batchRun.phase, chunks: [], message: '', exitCode: null, deadline: 0,
    };
    if (batchRun.phase === 'finished') {
      const sharedSqlResults = !outputMismatch && !sharedSqlLimitExceeded && sqlResults.length ? sqlResults : undefined;
      snapshot.batch = {
        output: sharedSqlLimitExceeded ? SHARED_SQL_TOO_LARGE
          : sharedSqlResults ? output.slice(-1_000) : (programOutput ?? output).slice(-64_000),
        input: runInputData.slice(0, 16_000), status,
        mismatch: outputMismatch ? { actual: outputMismatch.actual.slice(-32_000), expected: outputMismatch.expected.slice(-32_000) } : null,
        sqlResults: sharedSqlResults,
      };
    }
    publishSharedRun(snapshot);
  }, [sharedMode, sharedRunId, batchRun, output, programOutput, runInputData, status, outputMismatch, sqlResults, sharedSqlLimitExceeded, publishSharedRun]);

  const selectRunMode = (mode: RunMode) => {
    setSelectedRunMode(mode);
    setDismissedRun(shared.run?.id);
    if (mode === 'console' && desktopTaskMode && window.innerWidth >= 768) setActiveTab('output');
  };

  const onModalRunCode = useCallback(async () => {
    if (!task?.answers?.length || !taskId) {
      setSubmitResult("no_data");
      onOpen();
    } else {
      await handleRunCode();
    }
  }, [handleRunCode, onOpen, task?.answers?.length, taskId]);

  const taskPending = Boolean(taskId && !roomId && !taskLoadFailed &&
    (!taskDataReady || (answer_id && !initialCodeReady && !initialCodeLoadFailed)));
  const resumeRoom = roomId && webSocketData?.isSessionReplaced ? webSocketData.resumeRoomSession : undefined;
  const isRoomLoading = Boolean(
    roomId && !hasJoinedOnce && showBlockingLoader &&
    (!webSocketData?.isConnected || !webSocketData?.isJoinedRoom)
  );

  const [debugView, setDebugView] = useState<EditorView>();
  // Debug only the visible editor document. No answers, tests, or task files
  // are sent to the interactive runner. EditorSearch also rejects protected
  // wrappers and read-only views before installing the breakpoint handlers.
  const taskReadyForDebug = !taskId || (
    task?.id === Number(taskId) && taskDataReady && initialCodeReady &&
    !taskLoadFailed && !initialCodeLoadFailed && !task.input_file &&
    !searchParams.has("exam_id") && searchParams.get("mode") !== "exam" &&
    searchParams.get("exam") !== "1"
  );
  const debugAvailable = !!debugLanguage(language) && taskReadyForDebug &&
    (!roomId || Boolean(joinedFocusSocket && !webSocketData?.isSessionReplaced));
  const canLaunchDebug = debugAvailable && (!roomId ||
    webSocketData?.isTeacher || webSocketData?.roomPermissions.studentEditCodeEnabled);
  const broadcastDebug = debugAvailable && shared.enabled && joinedFocusSocket
    ? shared.publishDebug : undefined;
  const observedDebug = debugAvailable && shared.enabled && joinedFocusSocket && shared.debug?.owner !== joinedFocusSocket.id &&
    shared.debug && shared.debug.source === sourceKey(code) ? shared.debug : null;
  const debugging = (!!canLaunchDebug && !!debugView) || !!observedDebug;
  const followingDebug = !!observedDebug;
  useEffect(() => {
    if (followingDebug) {
      setActiveTab("editor");
      setDebugView(undefined);
    }
  }, [followingDebug]);
  useEffect(() => setDebugView(undefined), [
    language, roomId, taskId, lesson?.revision, answer_id, userId, canLaunchDebug,
  ]);
  const runPrimaryAction = useCallback(async (requested?: ExecutionAction) => {
    if (
      isRoomLoading || primaryActionPendingRef.current ||
      debugging || isRunning || consoleBusy ||
      isOpen ||
      (lesson?.revision && webSocketData?.codeSyncState !== "synchronized") ||
      (taskId &&
        (!taskDataReady || !initialCodeReady || initialCodeLoadFailed))
    ) {
      return;
    }

    primaryActionPendingRef.current = true;
    try {
      if (documentMode) {
        setDocumentResult(code);
        setActiveTab("output");
        return;
      }
      if (requested === "submit" && taskId) {
        await onSendCheck();
        return;
      }
      if (consoleMode) {
        setActiveTab("output");
        if (shared.enabled) {
          setRequestingSharedConsole(true);
          const id = await startSharedRun('console').finally(() => setRequestingSharedConsole(false));
          if (!id || !ownsSharedRun(id)) return;
        } else {
          setSelectedRunMode('console');
          setDismissedRun(shared.run?.id);
        }
        setDetachedDraft(undefined);
        setLastRun({ code, language, mode: "console" });
        await consoleExecution.start(code, language, shared.enabled ? 'shared' : 'local');
        return;
      }
      if (isHtmlMode || submitOnly) {
        if (taskId) await onSendCheck();
        return;
      }

      if (status === "success" && taskId && !(isEmbeddedApp && !roomId && embeddedTaskGrading === "manual")) {
        await onSendCheck();
        return;
      }

      await onModalRunCode();
    } finally {
      primaryActionPendingRef.current = false;
    }
  }, [
    documentMode, isEmbeddedApp, roomId, embeddedTaskGrading,
    debugging, consoleMode, consoleExecution.start, consoleBusy, code, language,
    shared.enabled, shared.run?.id, startSharedRun, ownsSharedRun,
    lesson?.revision, webSocketData?.codeSyncState,
    initialCodeReady,
    initialCodeLoadFailed,
    submitOnly,
    isHtmlMode,
    isOpen,
    isRunning,
    isRoomLoading,
    onModalRunCode,
    onSendCheck,
    status,
    taskDataReady,
    taskId,
  ]);

  useEffect(() => {
    const handleRunShortcut = (event: KeyboardEvent) => {
      const isRunShortcut =
        event.key === "Enter" && (event.ctrlKey || event.metaKey) &&
        !event.altKey && !event.shiftKey;

      if (!isRunShortcut || event.isComposing || event.defaultPrevented ||
          isOpen) {
        return;
      }

      event.preventDefault();
      if (!event.repeat) void runPrimaryAction();
    };

    // Handle the shortcut before CodeMirror uses it to insert a blank line.
    window.addEventListener("keydown", handleRunShortcut, true);

    return () => {
      window.removeEventListener("keydown", handleRunShortcut, true);
    };
  }, [isOpen, runPrimaryAction]);

  useEffect(() => {
    if (!roomLanguage || roomLanguage === urlLanguage) return;
    const next = new URLSearchParams(searchParams);
    next.set("lang", roomLanguage);
    setSearchParams(next, { replace: true });
  }, [roomLanguage, urlLanguage, searchParams, setSearchParams]);

  useEffect(() => {
    if (webSocketData?.isJoinedRoom) {
      setHasJoinedOnce(true);
    }
  }, [webSocketData?.isJoinedRoom]);

  useEffect(() => {
    setHasJoinedOnce(false);
  }, [roomId]);

  useEffect(() => {
    if (loaderTimeoutRef.current) {
      window.clearTimeout(loaderTimeoutRef.current);
      loaderTimeoutRef.current = null;
    }

    if (roomId && !webSocketData?.isJoinedRoom) {
      setShowBlockingLoader(true);
      loaderTimeoutRef.current = window.setTimeout(() => {
        setShowBlockingLoader(false);
      }, 12000);
    } else {
      setShowBlockingLoader(false);
    }

    return () => {
      if (loaderTimeoutRef.current) {
        window.clearTimeout(loaderTimeoutRef.current);
        loaderTimeoutRef.current = null;
      }
    };
  }, [roomId, webSocketData?.isJoinedRoom]);

  useEffect(() => {
    if (!roomId) {
      return;
    }

    if (!webSocketData?.isConnected || !webSocketData?.isJoinedRoom) {
      return;
    }

    const savedUsername = localStorage.getItem("innoprog-username");

    const currentMember = webSocketData.roomMembers?.find(
      (member) => member.isYourself
    );

    if (savedUsername && !currentMember?.username?.trim()) {
      webSocketData.sendEditMember?.(savedUsername);
    }
  // The hook intentionally reacts only to connection identity changes. Member
  // collections/callbacks are consumed from the current socket facade.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    webSocketData?.isConnected,
    webSocketData?.isJoinedRoom,
    roomId,
    telegramId,
  ]);

  const [codeSource, setCodeSource] = useState<"none" | "api" | "room">("none");
  const [roomCodeLoaded, setRoomCodeLoaded] = useState(false);

  const extractEditableRoomCode = useCallback(
    (roomCode: string) => {
      return extractPasteRoomCode(roomCode, task);
    },
    [task]
  );

  useEffect(() => {
    roomStateAppliedRef.current = false;
    loadedDraftKey.current = null;
    setCodeSource("none");
    setRoomCodeLoaded(!roomId);
  }, [roomId, taskId, clientId, answer_id]);

  useEffect(() => {
    let active = true;

    const loadTask = async () => {
      setTaskLoadFailed(false);
      setTaskDataReady(!taskId);
      setTask(null);
      setCurrentAnswer(null);
      if (!taskId) return;

      try {
        const taskData = await getInitialTask(taskId, clientId, isCabinetTask);
        if (!active) return;
        setTask(taskData);
        if (taskData.answers && taskData.answers.length > 0) {
          setCurrentAnswer({
            ...taskData.answers[0],
          });
        }
        setTaskDataReady(true);
      } catch (error) {
        if (!active) return;
        console.error("Failed to load task");
        setTaskLoadFailed(true);
        setTaskDataReady(false);
        if (isEmbeddedApp) {
          postToParent({
            source: "innoprog-ide",
            type: "ide-load-error",
            event: "task-load-failed",
            taskId: Number(taskId),
            ready: false,
          });
        }
      }
    };

    // A discarded StrictMode mount must not consume the cabinet prefetch.
    queueMicrotask(() => { if (active) void loadTask(); });

    return () => {
      active = false;
    };
  }, [clientId, isCabinetTask, isEmbeddedApp, taskId]);

  useEffect(() => {
    setInitialCodeReady(!taskId);
    setInitialCodeLoadFailed(false);
  }, [answer_id, roomId, taskId]);

  const savedCodeRequest = useRef<ReturnType<typeof api.getSubmitCode> | null>(null);
  useEffect(() => {
    if (roomId || !taskId || !answer_id) return;

    let active = true;
    const request = Promise.resolve().then(() => {
      if (!active) return;
      return getInitialCode(answer_id, userId, Number(taskId));
    });
    // The request can fail before task metadata arrives. The code loader
    // handles that failure once it is ready to consume the result.
    void request.catch(() => {});
    savedCodeRequest.current = request;
    return () => { active = false; savedCodeRequest.current = null; };
  }, [answer_id, roomId, taskId, userId]);

  // Загрузка кода с приоритетами
  useEffect(() => {
    let active = true;

    const loadCode = async () => {
      // Wait for task metadata before choosing the initial editable code.
      if (taskId && !taskDataReady) {
        return;
      }

      // Если есть roomId, ждем сначала загрузки из комнаты
      if (roomId && !roomCodeLoaded) {
        return;
      }

      // Если код уже загружен из комнаты, не перезаписываем его
      if (codeSource === "room") {
        if (active) setInitialCodeReady(true);
        return;
      }

      if (codeSource === "api") {
        if (active) setInitialCodeReady(true);
        return;
      }

      // Загружаем код из API
      if (taskId && answer_id) {
        try {
          setInitialCodeLoadFailed(false);
          const data = await (savedCodeRequest.current ??
            api.getSubmitCode(answer_id, userId, Number(taskId)));
          if (!active) return;
          if (
            !data ||
            (data.status && data.status !== "success") ||
            typeof data.code !== "string"
          ) {
            throw new Error("Invalid submitted-code response");
          }

          // Проверяем, что код из комнаты не был загружен между запросом и ответом
          if (active) {
            const hasSavedCode = data.has_saved_code === true
              || (typeof data.has_saved_code !== "boolean" && Boolean(data.code));
            const initialCode = typeof task?.initial_code === "string"
              ? task.initial_code
              : "";
            const starterCode = task?.editable_starter_code ?? (initialCode ? "" : data.code);
            loadedDraftKey.current = draftKey;
            setCode(readTaskCodeDraft(draftKey) ?? (hasSavedCode ? data.code : starterCode));
            setCodeSource("api");
          }
        } catch (error) {
          console.error("Failed to load answer code");
          if (active) {
            setInitialCodeLoadFailed(true);
            if (isEmbeddedApp) {
              postToParent({
                source: "innoprog-ide",
                type: "ide-load-error",
                event: "saved-code-load-failed",
                taskId: Number(taskId),
                ready: false,
              });
            }
          }
        } finally {
          if (active) setInitialCodeReady(true);
        }
      } else if (!taskId) {
        if (active) setInitialCodeReady(true);
      }
    };

    loadCode();

    return () => {
      active = false;
    };
  }, [
    taskId,
    answer_id,
    roomId,
    roomCodeLoaded,
    codeSource,
    draftKey,
    userId,
    taskDataReady,
    task?.initial_code,
    task?.editable_starter_code,
    isEmbeddedApp,
  ]);

  useEffect(() => {
    if (!isEmbeddedApp) {
      return;
    }

    const readyTaskId = taskId ? Number(taskId) : null;
    if (
      taskId &&
      (!taskDataReady ||
        !initialCodeReady ||
        initialCodeLoadFailed ||
        !task ||
        Number(task.id) !== readyTaskId)
    ) {
      return;
    }

    const readyKey = `${readyTaskId ?? "standalone"}:${answer_id || ""}:${language}`;
    if (announcedReadyKeyRef.current === readyKey) {
      return;
    }
    announcedReadyKeyRef.current = readyKey;

    postToParent({
      source: "innoprog-ide",
      type: "ide-ready",
      event: "task-rendered",
      taskId: readyTaskId,
      language,
      ready: true,
    });
  }, [
    answer_id,
    initialCodeReady,
    initialCodeLoadFailed,
    isEmbeddedApp,
    language,
    task,
    taskDataReady,
    taskId,
  ]);

  useEffect(() => {
    const handleRoomStateLoaded = (event: CustomEvent) => {
      if (roomStateAppliedRef.current) {
        return;
      }
      roomStateAppliedRef.current = true;

      const { lastCode } = event.detail;

      if (typeof lastCode === "string") {
        setCode(extractEditableRoomCode(lastCode));
        setCodeSource("room");
      }
      setRoomCodeLoaded(true);
    };

    window.addEventListener(
      "roomStateLoaded",
      handleRoomStateLoaded as EventListener
    );

    return () => {
      window.removeEventListener(
        "roomStateLoaded",
        handleRoomStateLoaded as EventListener
      );
    };
  }, [extractEditableRoomCode]);

  useEffect(() => {
    if (!roomId || roomStateAppliedRef.current) {
      return;
    }

    if (typeof webSocketData?.joinedCode !== "string") {
      return;
    }

    roomStateAppliedRef.current = true;
    setCode(extractEditableRoomCode(webSocketData.joinedCode));
    setCodeSource("room");
    setRoomCodeLoaded(true);
  }, [roomId, webSocketData?.joinedCode, extractEditableRoomCode]);

  useEffect(() => {
    if (!roomId || roomStateAppliedRef.current) {
      return;
    }

    if (!webSocketData?.isJoinedRoom) {
      return;
    }

    if (typeof webSocketData?.joinedCode === "string") {
      return;
    }

    const timeout = window.setTimeout(() => {
      if (!roomStateAppliedRef.current) {
        setRoomCodeLoaded(true);
      }
    }, 2500);

    return () => {
      window.clearTimeout(timeout);
    };
  }, [roomId, webSocketData?.isJoinedRoom, webSocketData?.joinedCode]);

  const handleLanguageChange = useCallback(
    (lang: Language) => {
      if (configurationLanguage) {
        return;
      }
      // Wait for the room broadcast so a stale language cannot restore the old panels.
      if (roomId && webSocketData) {
        webSocketData.sendChangeLanguage(lang);
        return;
      }
      setSearchParams((prev) => {
        prev.set("lang", lang);
        return prev;
      });
    },
    [configurationLanguage, roomId, setSearchParams, webSocketData]
  );

  const memoizedWebSocketData = useMemo(() => {
    if (!roomId || !webSocketData) return undefined;

    return {
      sendSelection: webSocketData.sendSelection,
      selections: shareSelections ? webSocketData.selections : new Map(),
      onSendUpdate: webSocketData.onSendUpdate,
      updatesFromProps: webSocketData.updatesFromProps,
      myTelegramId: telegramId,
      completed: webSocketData.completed,
      roomPermissions: webSocketData.roomPermissions,
      isTeacher: webSocketData.isTeacher,
      joinedCode: webSocketData.joinedCode,
      isConnected: webSocketData.isConnected,
      isJoinedRoom: webSocketData.isJoinedRoom,
      isSessionReplaced: webSocketData.isSessionReplaced,
      isCodeQueueRestored: webSocketData.isCodeQueueRestored,
      onYDocReady: webSocketData.bindYDoc,
    };
  // Keep the memo keyed by the fields passed to the editor. The socket facade
  // also exposes volatile members that must not invalidate this value.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    webSocketData?.isTeacher,
    telegramId,
    webSocketData?.sendSelection,
    webSocketData?.selections,
    shareSelections,
    webSocketData?.onSendUpdate,
    webSocketData?.updatesFromProps,
    webSocketData?.joinedCode,
    webSocketData?.isConnected,
    webSocketData?.isJoinedRoom,
    webSocketData?.isSessionReplaced,
    webSocketData?.isCodeQueueRestored,
    webSocketData?.bindYDoc,
    searchParams,
  ]);

  const handleResize = useCallback((newWidth: number) => {
    setEditorWidth(newWidth);
    localStorage.setItem("innoprog-editor-width", newWidth.toString());
  }, []);

  const handleTaskPanelResize = useCallback((newWidth: number) => {
    setTaskPanelWidth(newWidth);
    localStorage.setItem("innoprog-task-panel-width", newWidth.toString());
  }, []);

  const handleDesktopEditorResize = useCallback((newHeight: number) => {
    setDesktopEditorHeight(newHeight);
    localStorage.setItem("innoprog-task-editor-height", newHeight.toString());
  }, []);

  useEffect(() => {
    const wasHtmlMode = wasHtmlModeRef.current;

    if (isHtmlMode && !taskId && !wasHtmlMode && code.trim().length === 0) {
      setCode(DEFAULT_HTML_TEMPLATE);
      setIsAutoHtmlTemplateActive(true);
    } else if (isHtmlMode && !taskId && !wasHtmlMode) {
      setIsAutoHtmlTemplateActive(false);
    } else if (!isHtmlMode || taskId) {
      setIsAutoHtmlTemplateActive(false);
    }

    wasHtmlModeRef.current = isHtmlMode;
  }, [code, isHtmlMode, taskId]);

  useEffect(() => {
    const wasBashMode = wasBashModeRef.current;

    if (isBashMode && !taskId && !wasBashMode && code.trim().length === 0) {
      setCode(DEFAULT_BASH_TEMPLATE);
      setIsAutoBashTemplateActive(true);
    } else if (isBashMode && !taskId && !wasBashMode) {
      setIsAutoBashTemplateActive(false);
    } else if (!isBashMode || taskId) {
      setIsAutoBashTemplateActive(false);
    }

    wasBashModeRef.current = isBashMode;
  }, [code, isBashMode, taskId]);

  const handleCodeChange = useCallback(
    (nextCode: string) => {
      if (isHtmlMode && !taskId && isAutoHtmlTemplateActive) {
        setIsAutoHtmlTemplateActive(false);
      }

      if (isBashMode && !taskId && isAutoBashTemplateActive) {
        setIsAutoBashTemplateActive(false);
      }

      setCode(nextCode);
      if (standalone) {
        setClearedLanguage(nextCode === "" ? language : null);
        try { sessionStorage.setItem("innoprog:ide:tab-code", nextCode); }
        catch { /* The editor remains usable with storage blocked. */ }
      } else if (loadedDraftKey.current === draftKey) {
        writeTaskCodeDraft(draftKey, nextCode);
      }
    },
    [standalone, language, draftKey, isAutoBashTemplateActive, isAutoHtmlTemplateActive, isBashMode, isHtmlMode, taskId]
  );

  const htmlPreviewContent = useMemo(() => {
    if (!isHtmlMode) {
      return "";
    }

    if (code.trim().length > 0) {
      return code;
    }

    return isAutoHtmlTemplateActive ? DEFAULT_HTML_TEMPLATE : "";
  }, [code, isAutoHtmlTemplateActive, isHtmlMode]);
  const displayTask: Task | null = lessonTask ? {
    id: lessonTask.platformId ?? 0,
    title: lessonTask.title,
    description: lessonTask.description,
    task_type: 'code',
    has_public_example: Boolean(lessonTask.input || lessonTask.output),
    answers: [{
      id: 0, input: lessonTask.input, output: lessonTask.output ?? '',
      code_before: '', code_after: '', hint: '', timeout: 30,
    }],
  } : task;
  const handleEmbeddedTaskNext = useCallback(() => {
    if (!isEmbeddedApp || !taskId) {
      return;
    }

    onClose();
    postToParent({
      source: "innoprog-ide",
      type: "task-next-requested",
      event: "advance-to-next-task",
      taskId: Number(taskId),
    });
  }, [isEmbeddedApp, onClose, taskId]);

  const [debugHeight, setDebugHeight] = useState<number>();
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    if (!debugging || !viewport) return;
    const resize = () => setDebugHeight(viewport.scale === 1 && viewport.height < window.innerHeight - 80
      ? Math.floor(viewport.height) : undefined);
    resize();
    viewport.addEventListener("resize", resize);
    return () => {
      viewport.removeEventListener("resize", resize);
      setDebugHeight(undefined);
    };
  }, [debugging]);

  const mobileConsoleNavigation = consoleMode && !debugging ? <nav className="console-mobile-tabs" aria-label="Панель редактора">
    <button type="button" aria-label="Код" title="Код" aria-pressed={activeTab === 'editor'} onClick={() => setActiveTab('editor')}><CodeIcon/><span>Код</span></button>
    <button type="button" aria-label={displayConsole.isRunning ? "Консоль, программа выполняется" : "Консоль"} title="Консоль" aria-pressed={activeTab === 'output'} onClick={() => setActiveTab('output')}><TerminalIcon/><span>{displayConsole.isRunning ? 'Выполняется…' : 'Консоль'}</span></button>
  </nav> : undefined;

  return (
    <div
      className={`min-h-[100dvh] h-[100dvh] flex flex-col bg-ide-background text-ide-text-primary overflow-hidden${lightTheme ? " ide-task-light" : ""}`}
      style={debugging && debugHeight ? { height: debugHeight, minHeight: 0 } : undefined}
      data-host-expanded={isEmbeddedApp && hostExpanded ? "" : undefined}
      ref={(workspace) => {
        workspace?.toggleAttribute("inert", isRoomLoading || !!resumeRoom);
      }}
    >
      {taskPending && <EditorSkeleton message="Загрузка задания" />}
      {taskLoadFailed && <div role="alert" className="ide-load-failure">Не удалось загрузить задание. Обновите страницу.</div>}
      {resumeRoom ? <Loader onResume={resumeRoom} /> : isRoomLoading && (
        <Loader
          message={webSocketData?.connectionError || (
            webSocketData?.isConnected
              ? "Присоединяемся к комнате…"
              : "Подключаемся к серверу…"
          )}
          isError={Boolean(webSocketData?.connectionError)}
        />
      )}


      <SubmitModal
        isOpen={isOpen}
        onOpenChange={onOpenChange}
        onClose={onClose}
        submitResult={submitResult}
        submitMessage={submitMessage}
        isRunning={isRunning}
        inputData={inputData}
        setInputData={setInputData}
        outputData={outputData}
        setOutputData={setOutputData}
        isInputData={isInputData}
        setIsInputData={setIsInputData}
        isOutputData={isOutputData}
        setIsOutputData={setIsOutputData}
        onApply={handleRunCode}
        showNextAction={isEmbeddedApp && Boolean(taskId)}
        onNext={handleEmbeddedTaskNext}
      />

      {!isEmbeddedApp && (
        <Header
          lightTheme={lightTheme}
          mobileNavigation={mobileConsoleNavigation}
          sharedConsole={shared.enabled === undefined ? undefined : {
            enabled: shared.enabled, saving: shared.saving, onChange: shared.toggle,
          }}
          roomLessonControl={roomId && webSocketData?.isTeacher && !webSocketData.completed &&
            webSocketData.isJoinedRoom && webSocketData.selectLesson ?
            <Suspense fallback={<span className="lesson-loading" role="status" aria-label="Загрузка списка задач" />}>
              <LessonPicker lightTheme={lightTheme} room={roomId} active={lesson} select={webSocketData.selectLesson} />
            </Suspense> : undefined}
          completedSession={webSocketData?.completed}
          onCompleteSession={webSocketData?.completeSession}
          members={webSocketData?.roomMembers}
          onEditMember={webSocketData?.sendEditMember}
          myTelegramId={telegramId}
          roomPermissions={webSocketData?.roomPermissions}
          isTeacher={webSocketData?.isTeacher || false}
          onPermissionsChange={webSocketData?.sendRoomPermissions}
          roomId={roomId}
          onShowRoomPlace={canShowRoomPlace ? roomFocus.start : undefined}
        />
      )}

      {isEmbeddedApp && mobileConsoleNavigation}
      <div
        ref={roomFocus.workspace}
        onClickCapture={roomFocus.pick}
        onMouseDownCapture={event => {
          if (roomFocus.picking && event.target instanceof Element && event.target.closest(".cm-editor")) {
            event.preventDefault();
          }
        }}
        className={`flex-1 min-h-0 overflow-hidden ${
          desktopTaskMode ? "flex flex-col ide-task-workspace" : "flex flex-col"
        } ${desktopTaskMode && debugging ? "ide-task-debug" : ""} ${roomFocus.picking ? "room-focus-picking" : ""}`}
        style={desktopTaskMode ? { "--ide-task-width": `${taskPanelWidth}%` } as React.CSSProperties : undefined}
        data-testid={desktopTaskMode ? "desktop-task-workspace" : undefined}
      >
        <TaskDescription
          language={language}
          task={displayTask}
          showTeacherTests={isCabinetTask}
          restrictSelection={Boolean(taskId) && !roomId && searchParams.get("restrict_task_selection") === "1"}
          lesson={lessonTask}
          hideTopSpacing={isEmbeddedApp || Boolean(lessonTask)}
          desktopSidebar={desktopTaskMode}
          desktopWidth={taskPanelWidth}
          scrollSync={taskScrollSocket && roomId
            ? { socket: taskScrollSocket, roomId, telegramId, lessonRevision: lesson?.revision ?? 0, taskId }
            : undefined}
        />

        {desktopTaskMode && (
          <Resizer
            onResize={handleTaskPanelResize}
            minSize={25}
            maxSize={60}
          />
        )}

        <main className="flex-1 min-w-0 min-h-0 overflow-hidden">
          <div
            className={`h-full flex flex-col ${
              desktopTaskMode
                ? debugging
                  ? "ide-debug-layout desktop-task-console-layout"
                  : consoleMode && activeTab === "output"
                  ? "desktop-task-console-layout"
                  : desktopOutputLayout
                    ? `desktop-task-output-layout ${desktopOutputCollapsed ? "desktop-task-output-collapsed" : ""}`
                    : ""
                : debugging ? "ide-debug-layout ide-console-split md:flex-row" : "ide-console-split md:flex-row"
            }`}
            style={!desktopTaskMode ? {
              "--ide-console-editor-share": `${editorWidth}fr`,
              "--ide-console-output-share": `${100 - editorWidth}fr`,
            } as React.CSSProperties : undefined}
          >
            <ObservedDebug.Provider value={observedDebug ? {...observedDebug,command:shared.controlDebug}:null}>
            <DebugLauncher.Provider value={canLaunchDebug ? view => {
              if (isRunning || consoleBusy || isOpen || view.state.readOnly) return;
              setActiveTab("editor");
              setDebugView(prev => prev === view ? undefined : view);
            } : null}>
            <HistoryRoom.Provider value={historyRoom}>
            <CodeEditorSection
              standalone={standaloneEditor}
              starterCursor={starterCode?.cursor}
              issue={problem}
              scope={JSON.stringify([roomId, taskId, answer_id, lesson?.revision, draftKey])}
              key={roomId || draftKey || "standalone"}
              lightTheme={lightTheme}
              onToggleTheme={isEmbeddedApp ? undefined : toggleTaskTheme}
              code={draftKey && loadedDraftKey.current !== draftKey ? "" : code}
              setCode={handleCodeChange}
              language={language}
              currentAnswer={currentAnswer}
              task={task}
              setCurrentCode={setCurrentCode}
              sqliteWorkspace={sqliteWorkspace}
              activeTab={activeTab}
              webSocketData={memoizedWebSocketData}
              handleLanguageChange={handleLanguageChange}
              languageLocked={Boolean(configurationLanguage) || consoleBusy || debugging}
              fileName={configurationFileName}
              width={editorWidth}
              desktopStackedPane={desktopTaskMode}
              desktopPaneSize={
                desktopTaskMode && (debugging || activeTab === "output")
                  ? desktopEditorHeight ?? (debugging || outputImages?.length ? 45 : 58)
                  : 100
              }
              collaborativeCodeSeed={
                roomId && isAutoHtmlTemplateActive
                  ? DEFAULT_HTML_TEMPLATE
                  : undefined
              }
              canInitializeCollaborativeCode={Boolean(
                webSocketData?.isTeacher && !webSocketData?.isSessionReplaced
              )}
            />
            </HistoryRoom.Provider>
            </DebugLauncher.Provider>
            </ObservedDebug.Provider>

            {desktopTaskMode && (debugging || activeTab === "output") ? (
              <Resizer
                onResize={handleDesktopEditorResize}
                minSize={30}
                maxSize={75}
                orientation="horizontal"
              />
            ) : !desktopTaskMode ? (
              <Resizer
                onResize={handleResize}
                minSize={20}
                maxSize={80}
              />
            ) : null}

            {observedDebug ? <DebugPanel language={language} shared action={shared.controlDebug} frame={observedDebug} width={100-editorWidth}/> :
              debugging && debugView ? <PythonDebugger language={language} handler={shared.debugHandler} publish={broadcastDebug} view={debugView} width={100-editorWidth} onClose={() => setDebugView(undefined)}/> : consoleMode ? <ConsoleSection errorLink={errorLink}
              execution={displayConsole}
              activeTab={activeTab}
              width={100 - editorWidth}
              desktopStackedPane={desktopTaskMode}
              detachedDraft={detachedDraft}
              frozenLine={sharedConsoleRun?.frozenLine}
              sharedTitle={Boolean(requestingSharedConsole || sharedConsoleRun || (consoleState === 'idle' && shared.enabled))}
              sharedInput={sharedConsoleRun ? {
                line: shared.line, eof: sharedConsoleRun.eof, edit: shared.edit, moveCursor: shared.moveCursor,
                showMarkers: shareSelections,
                cursors: (webSocketData?.roomMembers ?? []).flatMap(member => {
                  const position = shared.cursors[member.telegramId];
                  return member.online && position !== undefined ? [{
                    id: member.telegramId, isLocal: member.telegramId === telegramId,
                    color: member.userColor || '#9c78ff', position,
                  }] : [];
                }),
              } : undefined}
            /> : <OutputSection errorLink={errorLink}
              output={useSharedBatchOutput ? observedBatch?.output ?? sharedBatchRun?.snapshot.message ?? ""
                : sharedSqlLimitExceeded ? SHARED_SQL_TOO_LARGE : output}
              mismatch={useSharedBatchOutput ? observedBatch?.mismatch : outputMismatch}
              running={(isRunning || Boolean(sharedBatchRun && shared.isRunning)) && activeTab === "output"}
              inputData={useSharedBatchOutput ? observedBatch?.input ?? "" : task?.input_file ? "" : runInputData}
              inputFile={task?.input_file}
              programOutput={useSharedBatchOutput || sharedSqlLimitExceeded ? undefined : programOutput}
              images={useSharedBatchOutput ? undefined : outputImages}
              sqlResults={useSharedBatchOutput ? observedBatch?.sqlResults : sharedSqlLimitExceeded ? undefined : sqlResults}
              status={useSharedBatchOutput ? observedBatch?.status ?? (sharedBatchRun?.snapshot.state === 'error' ? 'error' : 'idle') : status}
              activeTab={activeTab}
              language={language}
              documentResult={documentResult}
              htmlPreview={htmlPreviewContent}
              width={100 - editorWidth}
              desktopStackedPane={desktopTaskMode}
              collapsed={outputCollapsed}
              onToggleCollapsed={desktopTaskMode && !isHtmlMode
                ? () => setOutputCollapsed(previous => !previous)
                : undefined}
            />}
          </div>
        </main>

        {!debugging && <Footer
          hideRetry={consoleMode}
          runModeSelector={consoleAvailable || (standaloneEditor && !documentMode && !isHtmlMode && !isConfigurationMode) ? <div className="console-run-mode" role="group" aria-label="Режим запуска">
            <button type="button" aria-pressed={!consoleMode} disabled={isRunning || consoleBusy} onClick={() => {
              selectRunMode('batch');
            }}><InputIcon/><span>{standaloneEditor ? "Параметры" : "С входными данными"}</span></button>
            {consoleAvailable && <button type="button" aria-pressed={consoleMode} disabled={isRunning || consoleBusy} onClick={() => {
              selectRunMode('console');
            }}><TerminalIcon/><span>Консоль</span></button>}
          </div> : undefined}
          executionAction={executionAction}
          checkProgress={checkProgress}
          status={status}
          taskId={taskId}
          isRunning={isRunning || consoleBusy}
          hideBusyIndicator={isOpen && submitResult === "no_data"}
          blockedReason={lesson?.revision && webSocketData?.codeSyncState !== "synchronized"
            ? "Синхронизируем редактор"
            : taskLoadFailed ? "Задание недоступно"
            : taskId && initialCodeLoadFailed
            ? "Решение не загружено"
            : taskId && (!taskDataReady || !initialCodeReady)
            ? "Загружаем задание"
            : undefined}
          activeTab={activeTab}
          language={language}
          onRunCode={onModalRunCode}
          onSubmitCheck={onSendCheck}
          setActiveTab={setActiveTab}
          setStatus={setStatus}
          desktopTaskMode={desktopTaskMode}
          compactEmbedded={isEmbeddedApp && !hostExpanded}
          submitOnly={submitOnly}
          taskGradingMode={isEmbeddedApp && taskId && !roomId ? embeddedTaskGrading : undefined}
          onPrimaryAction={runPrimaryAction}
        />}
      </div>
    </div>
  );
});

export default IDE;
