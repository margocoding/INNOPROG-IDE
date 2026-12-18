/** @jest-environment-options {"url":"https://ide.innoprog.ru/?roomId=test"} */
import { clearPlatformAccessSession, syncRoomProfile } from "./api";

const original = global.fetch;
const request = jest.fn();
beforeEach(() => {
  clearPlatformAccessSession();
  global.fetch = request.mockReset();
});
afterEach(() => {
  global.fetch = original;
  history.replaceState(null, "", "/");
});

it("associates a socket only via the same-origin HTTPS room endpoint", async () => {
  request.mockResolvedValueOnce({ ok: true, json: async () => ({ access_token: "fixture" }) })
    .mockResolvedValueOnce({ ok: true });
  await syncRoomProfile("test", "room-proof", "socket");
  expect(request).toHaveBeenNthCalledWith(1, "https://api.innoprog.ru/platform/session/refresh",
    expect.objectContaining({ credentials: "include" }));
  expect(request).toHaveBeenNthCalledWith(2, "/api/room/test/profile", expect.objectContaining({
    method: "POST", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
    headers: expect.objectContaining({ Authorization: "Bearer fixture", "X-Room-Token": "room-proof" }),
    body: JSON.stringify({ socketId: "socket" }),
  }));
  expect(localStorage.length + sessionStorage.length).toBe(0);
});

it("leaves anonymous and unavailable sessions as guests and ignores launch fragments", async () => {
  request.mockResolvedValueOnce({ status: 401 }).mockRejectedValueOnce(new Error("offline"));
  await syncRoomProfile("test", "room-proof", "socket");
  await syncRoomProfile("test", "room-proof", "socket");
  history.replaceState(null, "", "/#auth=test");
  await syncRoomProfile("test", "room-proof", "socket");
  expect(request).toHaveBeenCalledTimes(2);
  for (const [url] of request.mock.calls) expect(url).toMatch(/session\/refresh$/);
});

it("rechecks the cookie on focus, replaces the account and clears the socket on logout", async () => {
  for (const token of ["first", "second"]) {
    request.mockResolvedValueOnce({ ok: true, json: async () => ({ access_token: token }) })
      .mockResolvedValueOnce({ ok: true });
    await syncRoomProfile("test", "proof", "socket", true);
    expect(request.mock.calls.at(-1)[1].headers.Authorization).toBe("Bearer " + token);
  }
  request.mockResolvedValueOnce({ status: 401 }).mockResolvedValueOnce({ ok: true });
  await syncRoomProfile("test", "proof", "socket", true);
  const options = request.mock.calls.at(-1)[1];
  expect(options.headers.Authorization).toBeUndefined();
  expect(options.body).toBe(JSON.stringify({ socketId: "socket", clear: true }));
});

it("retries a failed logout on focus and stops after the server acknowledges it", async () => {
  const sync = () => syncRoomProfile("test", "proof", "retry", true);
  request.mockResolvedValueOnce({ ok: true, json: async () => ({ access_token: "first" }) })
    .mockResolvedValueOnce({ ok: true });
  await sync();
  for (const status of [503, 200]) {
    request.mockResolvedValueOnce({ status: 401 }).mockResolvedValueOnce({ status, ok: status === 200 });
    await sync();
    expect(request.mock.calls.at(-1)[1].body).toBe(JSON.stringify({ socketId: "retry", clear: true }));
  }
  request.mockResolvedValueOnce({ status: 401 });
  await sync();
  expect(request).toHaveBeenCalledTimes(7);
});

it("keeps a new profile when an earlier logout response arrives late", async () => {
  const sync = () => syncRoomProfile("test", "proof", "same", true);
  const login = async (token: string) => {
    request.mockResolvedValueOnce({ ok: true, json: async () => ({ access_token: token }) })
      .mockResolvedValueOnce({ ok: true });
    await sync();
  };
  await login("first");
  let acknowledge!: () => void;
  let started!: () => void;
  const pending = new Promise<void>(resolve => { started = resolve; });
  request.mockResolvedValueOnce({ status: 401 }).mockImplementationOnce(() => new Promise(resolve => {
    acknowledge = () => resolve({ ok: true });
    started();
  }));
  const logout = sync();
  await pending;
  await login("second");
  acknowledge();
  await logout;
  request.mockResolvedValueOnce({ status: 401 }).mockResolvedValueOnce({ ok: true });
  await sync();
  expect(request.mock.calls.at(-1)[1].body).toBe(JSON.stringify({ socketId: "same", clear: true }));
});

it("queues a fresh cookie check after a slow refresh and only associates the latest account", async () => {
  let finish!: () => void;
  request.mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve({ ok: true, json: async () => ({ access_token: "stale" }) });
  })).mockResolvedValueOnce({ ok: true, json: async () => ({ access_token: "current" }) })
    .mockResolvedValueOnce({ ok: true });
  const joined = syncRoomProfile("test", "proof", "slow");
  const focus = syncRoomProfile("test", "proof", "slow", true);
  const visible = syncRoomProfile("test", "proof", "slow", true);
  expect(request).toHaveBeenCalledTimes(1);
  finish();
  await Promise.all([joined, focus, visible]);
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    "https://api.innoprog.ru/platform/session/refresh",
    "https://api.innoprog.ru/platform/session/refresh",
    "/api/room/test/profile",
  ]);
  expect(request.mock.calls[2][1].headers.Authorization).toBe("Bearer current");
});

it("skips unavailable profiles on join and focus, clears a previous account, then accepts a new login", async () => {
  const sync = async (available: boolean | undefined, recheck = true, post = false) => {
    request.mockResolvedValueOnce({ ok: true, json: async () => ({
      access_token: "fixture", ide_room_profile_available: available,
    }) });
    if (post) request.mockResolvedValueOnce({ ok: true });
    await syncRoomProfile("test", "proof", "eligibility", recheck);
  };
  await sync(false, false);
  await sync(false);
  expect(request.mock.calls.map(([url]) => url)).toEqual(Array(2).fill("https://api.innoprog.ru/platform/session/refresh"));

  await sync(true, true, true);
  expect(request.mock.calls.at(-1)[1].headers.Authorization).toBe("Bearer fixture");
  await sync(false, true, true);
  const clear = request.mock.calls.at(-1)[1];
  expect(clear.headers.Authorization).toBeUndefined();
  expect(clear.body).toBe(JSON.stringify({ socketId: "eligibility", clear: true }));
  await sync(false);
  expect(request).toHaveBeenCalledTimes(7);

  // Older API releases omit the flag and still validate the bearer themselves.
  await sync(undefined, true, true);
  expect(request.mock.calls.at(-1)[1].headers.Authorization).toBe("Bearer fixture");
});
