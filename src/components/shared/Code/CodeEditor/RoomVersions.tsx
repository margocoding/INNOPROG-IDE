import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import type { Socket } from "socket.io-client";

type Room = {
  socket: Socket | null;
  roomId: string;
  telegramId: string;
  lessonRevision: number;
};

export const HistoryRoom = createContext<Room | null>(null);

type Entry = { id: string; createdAt: string; language: string; lines: number };
type Reply = { ok: boolean; versions?: Entry[]; more?: boolean; code?: string };
const timestamp = (entry: Entry) =>
  new Date(entry.createdAt).toLocaleString("ru-RU");

export function RoomVersions({
  onCompare,
}: {
  onCompare: (version: { code: string; time: string }) => void;
}) {
  const room = useContext(HistoryRoom)!;
  const [entries, setEntries] = useState<Entry[]>([]);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState(false);
  const request = useRef(0);

  const load = useCallback(
    async (
      query: { before?: string; id?: string },
      apply: (reply: Reply) => void,
    ) => {
      const current = ++request.current;
      setBusy(true);
      setFailed(false);
      try {
        const { socket, ...identity } = room;
        if (!socket?.connected) throw new Error();
        const reply: Reply = await socket
          .timeout(8000)
          .emitWithAck("code-versions", { ...identity, ...query });
        if (current !== request.current) return;
        if (!reply?.ok) throw new Error();
        apply(reply);
      } catch {
        if (current === request.current) setFailed(true);
      } finally {
        if (current === request.current) setBusy(false);
      }
    },
    [room],
  );

  const page = useCallback(
    (before?: string) =>
      load({ before }, (reply) => {
        if (!reply.versions) throw new Error();
        const rows = reply.versions;
        setEntries((prev) => (before ? [...prev, ...rows] : rows));
        setMore(!!reply.more);
      }),
    [load],
  );

  useEffect(() => {
    setEntries([]);
    setMore(false);
    void page();
    return () => {
      request.current++;
    };
  }, [page]);

  return (
    <>
      {entries.map((entry) => (
        <button
          key={entry.id}
          disabled={busy}
          type="button"
          onClick={() =>
            load({ id: entry.id }, (reply) => {
              if (typeof reply.code !== "string") throw new Error();
              onCompare({ code: reply.code, time: timestamp(entry) });
            })
          }
        >
          <span className="ide-version-date">
            {timestamp(entry)}
            <small>
              {entry.language.toUpperCase()} / строк {entry.lines}
            </small>
          </span>
          <span className="ide-version-action">Сравнить</span>
        </button>
      ))}
      {busy && <small role="status">Загружаем версии…</small>}
      {failed && (
        <button type="button" onClick={() => page()}>
          Не удалось загрузить. Повторить
        </button>
      )}
      {!busy && !failed && !entries.length && (
        <small>Пока нет сохранённых версий.</small>
      )}
      {more && !failed && (
        <button
          disabled={busy}
          type="button"
          onClick={() => page(entries[entries.length - 1].id)}
        >
          Показать ещё
        </button>
      )}
    </>
  );
}
