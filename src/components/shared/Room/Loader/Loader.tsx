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
    <EditorSkeleton message={message} connecting />,
    document.body
  );

  return createPortal(
    <div className="room-loader-overlay">
      <div className="room-loader-card bg-ide-secondary border-ide-border text-ide-text-primary" role="alert">
        <span className="room-loader-error text-red-400" aria-hidden="true">!</span>
        <p className="text-base font-semibold">Ошибка подключения</p>
        <p className="mt-1 text-sm text-ide-text-secondary">{message}</p>
      </div>
    </div>,
    document.body
  );
}

export function EditorSkeleton({ message, connecting }: { message: string; connecting?: boolean }) {
  return (
    <div role="status" aria-label={message} className="ide-skeleton">
      <div aria-hidden="true"><i /><i /><i /></div>
      <section aria-hidden="true"><i /><i /><i /><i /><i /></section>
      <section aria-hidden="true"><i /><i /><i /><i /><i /></section>
      {connecting && <p><strong>Подключение</strong>{message}</p>}
    </div>
  );
}
