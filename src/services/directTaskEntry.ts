import { LOCAL_PREVIEW } from "../utils/localPreview";
import { openDirectTaskSession } from "./api";

const pendingKey = "innoprog:ide:id-task";
const login = "https://id.innoprog.ru/login?to=ide";
const allowed = new Set(["task_id", "client_id", "lang", "answer_id", "theme", "platform", "platforma"]);
const expired = "Не удалось восстановить ссылку. Откройте задание из личного кабинета.";
const unavailable = "Не удалось проверить вход. Обновите страницу или откройте задание из личного кабинета.";

// Preserve only a task query, never a URL, a fragment or a credential.
function directClient(search: string) {
  if (!search.startsWith("?") || search.length > 1024 || search.includes("#")) return;
  const params = new URLSearchParams(search);
  for (const key of params.keys()) {
    if (!allowed.has(key) || params.getAll(key).length !== 1) return;
  }
  const client = params.get("client_id") || "";
  if (/^[1-9]\d*$/.test(params.get("task_id") || "") && /^-?[1-9]\d*$/.test(client)) return client;
}

export function isPlainDirectTask() {
  return !LOCAL_PREVIEW && window.self === window.top && !window.Telegram?.WebApp?.initData &&
    location.pathname === "/" && !location.hash && Boolean(directClient(location.search));
}

// Guest, room and embedded entry must remain synchronous, even when ID is down.
export function prepareDirectTask(replace = (url: string) => location.replace(url)) {
  if (process.env.REACT_APP_INNOPROG_ID !== "1" || LOCAL_PREVIEW || window.self !== window.top ||
      window.Telegram?.WebApp?.initData || location.pathname !== "/" || location.hash) return;
  const returning = location.search === "?id-return=1";
  if (!returning && !directClient(location.search)) return;

  return (async () => {
    try {
      let search = location.search;
      if (returning) {
        const raw = sessionStorage.getItem(pendingKey);
        sessionStorage.removeItem(pendingKey);
        if (!raw) return expired;
        const saved = JSON.parse(raw);
        if (!Number.isFinite(saved?.expires) || saved.expires < Date.now() ||
            typeof saved.search !== "string" || !directClient(saved.search)) return expired;
        search = saved.search;
        history.replaceState(null, "", "/" + search);
      }
      const result = await openDirectTaskSession(directClient(search)!);
      if (result === "mismatch") return "Задание относится к другому аккаунту. Проверьте аккаунт в личном кабинете.";
      if (result === "ready") return "ready";
      if (returning) return unavailable;
      sessionStorage.setItem(pendingKey, JSON.stringify({ search, expires: Date.now() + 15 * 60_000 }));
      replace(login);
      return "redirect";
    } catch {
      return unavailable;
    }
  })();
}
