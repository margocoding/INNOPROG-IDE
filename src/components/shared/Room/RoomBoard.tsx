import React, { useEffect, useRef, useState } from "react";
import { FiChevronLeft, FiCode, FiEdit3 } from "react-icons/fi";
import type { useWebSocket } from "../../../hooks/useWebSocket";
import { LOCAL_PREVIEW } from "../../../utils/localPreview";
import { postPlatformActivityToParent } from "../../../utils/parentMessaging";
import "./RoomBoard.css";

const origin = LOCAL_PREVIEW && location.hostname === "127.0.0.1"
  ? "http://127.0.0.1:18768" : "https://board.innoprog.ru";

type Props = React.PropsWithChildren<{
  standalone: boolean;
  roomId: string | null;
  connection: ReturnType<typeof useWebSocket>;
}>;

export default function RoomBoard({ roomId, connection, children, standalone }: Props) {
  const { boardRoom, socket, telegramId, completed, isSessionReplaced } = connection;
  const enabled = standalone || (!!roomId && roomId === boardRoom && !completed && !isSessionReplaced);
  const [visited, setVisited] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const open = enabled && expanded;
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    if (!enabled) return;
    function syncTheme() {
      frame.current?.contentWindow?.postMessage({
        type: "ide-board-theme",
        dark: !document.documentElement.classList.contains("ide-loading-light"),
      }, origin);
    }
    function receive(event: MessageEvent) {
      const target = frame.current?.contentWindow;
      if (!target || event.source !== target || event.origin !== origin) return;
      if (event.data?.type === "ide-board-activity") {
        postPlatformActivityToParent();
        return;
      }
      if (event.data?.type !== "ide-board-request") return;
      syncTheme();
      const reply = (pass: unknown) => {
        if (target === frame.current?.contentWindow)
          target.postMessage({ type: "ide-board-pass", pass }, origin);
      };
      if (standalone) return reply({ local: true });
      if (!socket?.connected) return reply(null);
      socket.timeout(7000).emit("room-board", { roomId, telegramId },
        (error: Error | null, pass: unknown) => reply(error ? null : pass));
    }
    window.addEventListener("message", receive);
    const observer = new MutationObserver(syncTheme);
    observer.observe(document.documentElement, { attributeFilter: ["class"] });
    return () => {
      observer.disconnect();
      window.removeEventListener("message", receive);
    };
  }, [roomId, enabled, socket, telegramId, standalone]);

  // The room may finish loading the platform profile after the board joins.
  const me = connection.roomMembers?.find(member => member.telegramId === telegramId);
  useEffect(() => {
    if (enabled && !standalone)
      frame.current?.contentWindow?.postMessage({ type: "ide-board-profile" }, origin);
  }, [enabled, standalone, me?.username, me?.profile?.first_name,
      me?.profile?.last_name, me?.profile?.avatar_url]);

  useEffect(() => { setExpanded(false); setVisited(false); }, [roomId, enabled, standalone]);

  return <>
    <div className={enabled ? "room-code" : "contents"}
      ref={node => { node?.toggleAttribute("inert", open); }}>
      {children}
    </div>
    {enabled && <aside className="room-board" data-open={open}>
      <button type="button" className="room-board-toggle"
        aria-expanded={open} aria-controls="room-board-frame"
        title={open ? "Вернуться к коду" : "Открыть доску"}
        aria-label={open ? "Вернуться к коду" : "Открыть доску"}
        onClick={() => { setVisited(true); setExpanded(!open); }}>
        {open ? <FiCode size={18}/> : <FiEdit3 size={17}/>}
        <span>{open ? "К коду" : "Доска"}</span>
        <FiChevronLeft className="room-board-arrow" size={15}/>
      </button>
      {(!standalone || visited) && <iframe key={roomId || "local"} ref={frame} id="room-board-frame" title={standalone ? "Доска вкладки" : "Доска комнаты"}
        tabIndex={open ? 0 : -1} aria-hidden={!open}
        src={origin + "/ide"} referrerPolicy="no-referrer" />}
    </aside>}
  </>;
}
