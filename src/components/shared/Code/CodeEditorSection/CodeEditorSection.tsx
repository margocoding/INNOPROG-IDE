import React, { Dispatch, SetStateAction } from "react";
import type { SqliteWorkspace } from "../../../../services/sqliteWorkspace";
import { Answer, Language, Task } from "../../../../types/task";
import { pasteTaskWrappers } from "../../../../utils/pasteTaskWrappers";
import { getTaskType } from "../../../../utils/taskType";
import CodeEditor from "../CodeEditor/CodeEditor";
import type * as Y from "yjs";

interface CodeEditorSectionProps {
  issue?:import("../CodeEditor/diagnostics").Issue; standalone?:boolean; scope?:string;
  starterCursor?: number;
  code: string;
  setCode: (code: string) => void;
  language: string;
  currentAnswer: Answer | null;
  task: Task | null;
  activeTab: string;
  sqliteWorkspace?: SqliteWorkspace;
  setCurrentCode: Dispatch<SetStateAction<string>>;
  lightTheme?: boolean;
  onToggleTheme?: () => void;
  width?: number;
  desktopSinglePane?: boolean;
  desktopStackedPane?: boolean;
  desktopPaneSize?: number;
  collaborativeCodeSeed?: string;
  canInitializeCollaborativeCode?: boolean;
  webSocketData?: {
    isTeacher?: boolean;
    isConnected?: boolean;
    isJoinedRoom?: boolean;
    roomPermissions: {
      studentEditCodeEnabled: boolean;
    };
    sendSelection: (selectionData: {
      line?: number;
      column?: number;
      selectionStart?: { line: number; column: number };
      selectionEnd?: { line: number; column: number };
      selectedText?: string;
    }) => void;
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
    onSendUpdate?: (update: Uint8Array) => void;
    onYDocReady?: (doc: Y.Doc | null) => void;
    isCodeQueueRestored?: boolean;
    updatesFromProps?: unknown[];
    joinedCode?: string;
    myTelegramId: string;
    completed: boolean;
    isSessionReplaced?: boolean;
  };
  handleLanguageChange: (language: Language) => void;
  languageLocked?: boolean;
  fileName?: string;
}

const CodeEditorSection: React.FC<CodeEditorSectionProps> = React.memo(
  ({
    issue, standalone, scope, code, starterCursor,
    setCode,
    language,
    currentAnswer,
    task,
    activeTab,
    webSocketData,
    handleLanguageChange,
    languageLocked = false,
    fileName,
    setCurrentCode,
    sqliteWorkspace,
    lightTheme,
    onToggleTheme,
    width = 50,
    desktopSinglePane = false,
    desktopStackedPane = false,
    desktopPaneSize = 100,
    collaborativeCodeSeed,
    canInitializeCollaborativeCode = false,
  }) => {
    const selectedAnswer = currentAnswer ?? task?.answers?.[0] ?? null;
    const { before: visualCodeBefore, after: visualCodeAfter } = pasteTaskWrappers(task, selectedAnswer);

    return (
      <div
        className={`code-editor-section h-full min-w-0 p-4 md:pr-0 ${
          activeTab === "editor"
            ? "block"
            : desktopStackedPane
            ? "hidden md:block"
            : desktopSinglePane
            ? "hidden"
            : "hidden md:block"
        } ${desktopStackedPane ? "desktop-task-editor-pane" : ""}`}
        style={
          desktopStackedPane
            ? ({
                width: "100%",
                "--desktop-pane-size": `${desktopPaneSize}%`,
              } as React.CSSProperties)
            : desktopSinglePane || activeTab === "editor"
            ? { width: "100%" }
            : { flex: `0 0 ${width}%`, minWidth: 0 }
        }
      >
        <CodeEditor
          key={standalone && (language === Language.JAVA || language === Language.CPP) ? language : undefined}
          starterCursor={starterCursor}
          issue={issue} standalone={standalone} scope={scope}
          lightTheme={lightTheme}
          onToggleTheme={onToggleTheme}
          value={code}
          onChange={setCode}
          language={language}
          codeBefore={visualCodeBefore}
          codeAfter={visualCodeAfter}
          setCurrentCode={setCurrentCode}
          sqliteWorkspace={sqliteWorkspace}
          handleLanguageChange={handleLanguageChange}
          languageLocked={languageLocked}
          fileName={fileName}
          disabled={Boolean(webSocketData) && (
            Boolean(webSocketData?.isSessionReplaced) || !(
              Boolean(
                webSocketData?.roomPermissions.studentEditCodeEnabled ||
                  webSocketData?.completed
              ) || Boolean(webSocketData?.isTeacher)
            )
          )}
          readOnly={
            getTaskType(task) === "paste" && (task?.answers?.length || 0) > 1
              ? !selectedAnswer
              : false
          }
          sendSelection={webSocketData?.sendSelection}
          selections={webSocketData?.selections}
          onSendUpdate={webSocketData?.onSendUpdate}
          onYDocReady={webSocketData?.onYDocReady}
          allowLegacyCodeSeed={webSocketData?.isCodeQueueRestored}
          collaborativeCodeSeed={collaborativeCodeSeed}
          canInitializeCollaborativeCode={canInitializeCollaborativeCode}
          ensureCollaborativeWrappers={task?.has_public_example === true && task?.has_multiple_tests === false}
          isCollaborativeStateReady={Boolean(
            webSocketData?.isJoinedRoom &&
              typeof webSocketData?.joinedCode === "string"
          )}
          updatesFromProps={webSocketData?.updatesFromProps}
          joinedCode={webSocketData?.joinedCode}
          myTelegramId={webSocketData?.myTelegramId}
          isTeacher={webSocketData?.isTeacher}
          isWebSocket={Boolean(webSocketData)}
        />
      </div>
    );
  }
);

export default CodeEditorSection;
