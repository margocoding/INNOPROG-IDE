import { createPortal } from "react-dom";
import "./Loader.css";

interface LoaderProps {
  message?: string;
  isError?: boolean;
}

export default function Loader({
  message = "Подключение к комнате…",
  isError = false,
}: LoaderProps) {
  const isErrorState =
    isError || message.includes("Ошибка") || message.includes("потеряно");

  if (!isErrorState) return createPortal(
    <EditorSkeleton message={message} />,
    document.body
  );

  return createPortal(
    <div className="room-loader-overlay">
      <div className="room-loader-card bg-ide-secondary border-ide-border text-ide-text-primary" role="alert">
        <span className="room-loader-error text-red-400" aria-hidden="true">!</span>
        <p className="text-base font-semibold">Ошибка подключения</p>
        <p className="mt-1 text-sm text-ide-text-secondary">{message === "Failed to fetch" || message === "Network Error"
          ? "Проверьте подключение к интернету и обновите страницу."
          : message}</p>
      </div>
    </div>,
    document.body
  );
}

export function EditorSkeleton({ message }: { message: string }) {
  return (
    <div role="status" aria-label={message} className="ide-skeleton">
      <div className="boot-header"></div>
      <div className="boot-description"><i /><i /><i /><i /><i /><i /></div>
      <div className="boot-editor">
        <div className="boot-tools"><i /><i /><i /><i /><i /><i /></div>
        <div className="boot-code"><i /><i /><i /><i /><i /><i /></div>
      </div>
      <div className="boot-output"><i /><i /></div>
      <div className="boot-actions"><i /><i /></div>
    </div>
  );
}
