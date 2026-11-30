import React, { useRef, useState } from "react";
import { Button } from "@heroui/react";
import "./Footer.css";
import type { EmbeddedTaskGradingMode, ExecutionAction } from "../../../hooks/useCodeExecution";
import { isDesktop } from "../../../utils/platform";

interface FooterProps {
  hideRetry?: boolean;
  hideBusyIndicator?: boolean;
  runModeSelector?: React.ReactNode;
  status: "idle" | "success" | "error";
  taskId: string | null;
  isRunning: boolean;
  executionAction?: ExecutionAction | null;
  checkProgress?: { completed: number; total: number } | null;
  blockedReason?: string;
  activeTab: "editor" | "output";
  language?: string;
  onRunCode: () => Promise<void>;
  onSubmitCheck: () => Promise<void>;
  setActiveTab: (tab: "editor" | "output") => void;
  setStatus: (status: "idle" | "success" | "error") => void;
  desktopTaskMode?: boolean;
  compactEmbedded?: boolean;
  submitOnly?: boolean;
  taskGradingMode?: EmbeddedTaskGradingMode;
  onPrimaryAction?: () => Promise<void>;
}

const Footer: React.FC<FooterProps> = ({
  hideRetry = false,
  hideBusyIndicator = false,
  runModeSelector,
  status,
  taskId,
  isRunning,
  executionAction,
  checkProgress,
  blockedReason,
  activeTab,
  language,
  onRunCode,
  onSubmitCheck,
  setActiveTab,
  setStatus,
  desktopTaskMode = false,
  compactEmbedded = false,
  submitOnly = false,
  taskGradingMode,
  onPrimaryAction,
}) => {
  const actionPendingRef = useRef(false);
  const [pendingAction, setPendingAction] = useState<ExecutionAction | null>(null);
  const busy = isRunning || pendingAction !== null;
  const isHtmlMode = language === "html";
  const isConfigurationSubmit = isHtmlMode || submitOnly;
  const isDirectGrading = taskGradingMode === "direct" && !isConfigurationSubmit;
  const isSubmitOnlyMode = isConfigurationSubmit || isDirectGrading;
  const hasTask = Boolean(taskId);
  const showSeparateActions = hasTask && taskGradingMode === "manual" && !isSubmitOnlyMode;
  const isSubmitAction = isSubmitOnlyMode || (status === "success" && hasTask);
  const action = isSubmitAction ? "submit" : "run";
  const busyAction = executionAction ?? pendingAction ?? action;

  const handleButtonClick = async (requestedAction = action) => {
    if (requestedAction !== action || isRunning || blockedReason || actionPendingRef.current) return;

    actionPendingRef.current = true;
    setPendingAction(action);
    try {
      if (onPrimaryAction) {
        await onPrimaryAction();
        return;
      }

      if (isSubmitOnlyMode && hasTask) {
        await onSubmitCheck();
        return;
      }

      if (status === "success" && taskId) {
        await onSubmitCheck();
      } else {
        await onRunCode();
      }
    } finally {
      actionPendingRef.current = false;
      setPendingAction(null);
    }
  };

  if (isSubmitOnlyMode && !hasTask) {
    return null;
  }

  return (
    <footer
      className={`ide-footer ${runModeSelector ? "ide-footer--modes" : ""} ${compactEmbedded ? "ide-footer--compact" : ""} bg-ide-secondary border-t border-ide-border flex-none ${
        !isDesktop() ? "pb-[env(safe-area-inset-bottom)]" : ""
      }`}
    >
      <div
        className={`container mx-auto px-4 py-3 md:py-4 flex items-center flex-col gap-3 ${
          desktopTaskMode ? "md:flex-row" : "lg:flex-row"
        }`}
      >
        <div className={`flex w-full items-center gap-3 ${showSeparateActions ? "flex-wrap" : ""} ${desktopTaskMode ? "md:w-auto" : "lg:w-auto"}`}>
        {runModeSelector}
        {showSeparateActions ? (
          <div className="ide-footer-task-actions" role="group" aria-label="Действия с решением">
            <Button
              onPress={() => handleButtonClick("run")}
              disabled={busy || Boolean(blockedReason) || isSubmitAction}
              aria-busy={busy && busyAction === "run"}
              aria-keyshortcuts={onPrimaryAction && !isSubmitAction ? "Control+Enter Meta+Enter" : undefined}
              color="success"
              className="ide-footer-primary text-white"
            >
              {busy && busyAction === "run" && !hideBusyIndicator && <span className="ide-output-spinner ide-footer-run-spinner shrink-0" aria-hidden="true" />}
              {blockedReason || (busy && busyAction === "run" ? "Выполняется" : "Запустить")}
            </Button>
            <Button
              onPress={() => handleButtonClick("submit")}
              disabled={busy || Boolean(blockedReason) || !isSubmitAction}
              aria-busy={busy && busyAction === "submit"}
              aria-keyshortcuts={onPrimaryAction && isSubmitAction ? "Control+Enter Meta+Enter" : undefined}
              color="secondary"
              className="ide-footer-primary ide-footer-submit"
            >
              {busy && busyAction === "submit" && !hideBusyIndicator && <span className="ide-output-spinner ide-footer-run-spinner shrink-0" aria-hidden="true" />}
              {busy && busyAction === "submit" ? "Отправляется" : "Отправить на проверку"}
            </Button>
          </div>
        ) : (
        <div className={runModeSelector ? "ide-footer-primary-frame" : "contents"}>
        <Button
          onPress={() => handleButtonClick()}
          disabled={busy || Boolean(blockedReason)}
          aria-busy={busy}
          aria-keyshortcuts={onPrimaryAction ? "Control+Enter Meta+Enter" : undefined}
          title={onPrimaryAction ? "Ctrl+Enter / ⌘+Enter" : undefined}
          color={isSubmitAction ? "secondary" : "success"}
          className={`ide-footer-primary w-full ${isSubmitAction ? "ide-footer-submit" : "text-white"} ${
            desktopTaskMode ? "md:w-auto" : "lg:w-auto"
          }`}
        >
            {busy && !hideBusyIndicator ? <span className="ide-output-spinner ide-footer-run-spinner shrink-0" aria-hidden="true" /> : <svg
              aria-hidden="true"
              className="ide-footer-run-icon w-4 h-4 shrink-0"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2"
                d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z"
              />
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2"
                d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
              />
            </svg>}
          {blockedReason || (busy
            ? busyAction === "submit" ? "Отправляется" : "Выполняется"
            : isDirectGrading
            ? "Отправить на проверку"
            : isConfigurationSubmit
            ? "Отправить решение"
            : status === "success" && taskId
            ? desktopTaskMode
              ? (
                <>
                  <span className="hidden md:inline">Отправить</span>
                  <span className="md:hidden">Отправить на проверку</span>
                </>
              )
              : "Отправить на проверку"
            : taskGradingMode === "automatic" ? "Запустить и проверить" : "Выполнить")}
        </Button>
        </div>
        )}
        {isRunning && checkProgress && (
          <span role="status" aria-live="polite" className="shrink-0 whitespace-nowrap text-sm text-default-600">
            Проверено {checkProgress.completed} из {checkProgress.total}
          </span>
        )}
        </div>
        {!hideRetry && !isSubmitOnlyMode && activeTab === "output" && (
          <div className="w-full md:hidden">
            <Button
              disabled={isRunning}
              onPress={() => {
                setActiveTab("editor");
                setStatus("idle");
              }}
              color={hasTask ? "danger" : "default"}
              className={hasTask ? "ide-footer-retry w-full text-white" : "w-full"}
            >
              <svg aria-hidden="true" className="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none"
                stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d={hasTask ? "M4 11a8 8 0 1 1 2 6M4 5v6h6" : "m10 5-7 7 7 7m-7-7h17"} />
              </svg>
              {hasTask ? "Попробовать снова" : "К редактору"}
            </Button>
          </div>
        )}
      </div>
    </footer>
  );
};

export default Footer;
