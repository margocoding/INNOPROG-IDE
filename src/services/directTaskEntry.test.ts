import axios from "axios";
import { api, clearPlatformAccessSession } from "./api";
import { isPlainDirectTask, prepareDirectTask } from "./directTaskEntry";

jest.mock("axios", () => ({ get: jest.fn(), create: jest.fn() }));

const query = "?task_id=10006&client_id=-42&lang=py&answer_id=original";
const redirect = jest.fn();
const refresh = jest.fn();
const originalFetch = global.fetch;
const originalSelf = window.self;
const initialFlag = process.env.REACT_APP_INNOPROG_ID;
const visit = (search: string) => {
  history.replaceState(null, "", "/" + search);
  return prepareDirectTask(redirect);
};

beforeEach(() => {
  clearPlatformAccessSession();
  process.env.REACT_APP_INNOPROG_ID = "1";
  global.fetch = refresh.mockReset();
  redirect.mockClear();
  sessionStorage.clear();
});
afterEach(() => {
  global.fetch = originalFetch;
  Object.defineProperty(window, "self", { configurable: true, value: originalSelf });
  history.replaceState(null, "", "/");
  if (initialFlag === undefined) delete process.env.REACT_APP_INNOPROG_ID;
  else process.env.REACT_APP_INNOPROG_ID = initialFlag;
});

it("leaves all routes unchanged by default", () => {
  delete process.env.REACT_APP_INNOPROG_ID;
  expect(visit(query)).toBeUndefined();
  expect(refresh).not.toHaveBeenCalled();
});

it.each(["", "?lang=py", "?roomId=abc", query + "&roomId=x", query + "#launch_code=one",
  query + "&telegramId=123", query + "&client_id=42", query + "&auth=secret", "?task_id=1"])(
  "preserves guest, special and non-direct links %s", search => {
    expect(visit(search)).toBeUndefined();
    expect(refresh).not.toHaveBeenCalled();
    expect(sessionStorage.length).toBe(0);
  });

it("leaves cabinet frames alone even without a launch code", () => {
  Object.defineProperty(window, "self", { configurable: true, value: {} });
  expect(visit(query)).toBeUndefined();
  expect(refresh).not.toHaveBeenCalled();
});

it("returns to the same task and uses the refreshed identity on its actual API request", async () => {
  refresh.mockResolvedValueOnce({ status: 401 }).mockResolvedValueOnce({
    ok: true, json: async () => ({ access_token: "fixture", client_id: -42 }),
  });
  expect(await visit(query)).toBe("redirect");
  expect(redirect).toHaveBeenCalledWith("https://id.innoprog.ru/login?to=ide");
  expect(await visit("?id-return=1")).toBe("ready");
  expect(location.search).toBe(query);
  expect(sessionStorage.length).toBe(0);
  (axios.get as jest.Mock).mockResolvedValue({ data: { id: 10006 } });
  await api.getTask("10006", "-42");
  expect(axios.get).toHaveBeenCalledWith("https://api.innoprog.ru/task/10006",
    expect.objectContaining({ headers: { Authorization: "Bearer fixture" } }));
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(refresh).toHaveBeenCalledWith("https://api.innoprog.ru/platform/session/refresh",
    expect.objectContaining({ method: "POST", credentials: "include" }));
  expect(await visit("?id-return=1")).toContain("ссылку");
  expect(redirect).toHaveBeenCalledTimes(1);
});

it("silently resumes an active session and refuses a different account", async () => {
  refresh.mockResolvedValueOnce({ ok: true, json: async () => ({ access_token: "fixture", client_id: -42 }) });
  expect(await visit(query)).toBe("ready");
  clearPlatformAccessSession();
  refresh.mockResolvedValueOnce({ ok: true, json: async () => ({ access_token: "fixture", client_id: 1 }) });
  expect(await visit(query)).toContain("другому аккаунту");
  expect(redirect).not.toHaveBeenCalled();
});

it("never loops on a missing session or treats outages as logout", async () => {
  refresh.mockResolvedValueOnce({ status: 503 }).mockRejectedValueOnce(new Error("offline"));
  expect(await visit(query)).toContain("проверить вход");
  expect(await visit(query)).toContain("проверить вход");
  refresh.mockResolvedValue({ status: 401 });
  expect(await visit(query)).toBe("redirect");
  expect(await visit("?id-return=1")).toContain("проверить вход");
  expect(redirect).toHaveBeenCalledTimes(1);
});

it.each([{ expires: 0, search: query }, { expires: Date.now() + 60_000, search: "//untrusted.example" }])(
  "rejects expired or modified returns", async saved => {
    sessionStorage.setItem("innoprog:ide:id-task", JSON.stringify(saved));
    expect(await visit("?id-return=1")).toContain("ссылку");
    expect(refresh).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
  });

it("limits plain prefetch to unambiguous direct task links", () => {
  for (const suffix of ["&roomId=room", "&task_id=42", "#launch_code=synthetic", "&telegramId=1"]) {
    history.replaceState(null, "", "/" + query + suffix);
    expect(isPlainDirectTask()).toBe(false);
  }
  history.replaceState(null, "", "/" + query);
  expect(isPlainDirectTask()).toBe(true);
});
