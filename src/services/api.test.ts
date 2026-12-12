import axios from "axios";
import { api, clearPlatformAccessSession } from "./api";
import { saveRoomSession, clearRoomSessionToken } from "../utils/roomSession";

jest.mock("axios", () => {
  const post = jest.fn();
  return {
    __esModule: true,
    default: {
      get: jest.fn(),
      create: jest.fn(() => ({ post })),
      __post: post,
    },
  };
});

const mockedAxios = axios as jest.Mocked<typeof axios> & { __post: jest.Mock };

describe("IDE API", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    clearPlatformAccessSession();
    sessionStorage.clear();
    window.history.replaceState({}, "", "/");
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ access_token: "short-access-token" }),
    } as any);
  });

  it("preserves anonymous run and check without asking for login", async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 401 });
    mockedAxios.__post.mockResolvedValue({ data: { result: true } });
    await api.runCode({ program: "print(1)" } as any, "py");
    await api.checkCode({ program: "print(1)" } as any, "py");
    expect(mockedAxios.__post).toHaveBeenCalledTimes(2);
    for (const call of mockedAxios.__post.mock.calls) {
      expect(call[2].headers).toEqual({ "Content-Type": "application/json" });
    }
  });

  it("keeps anonymous execution working when optional cross-origin session refresh fails", async () => {
    global.fetch = jest.fn().mockRejectedValue(new TypeError("network unavailable"));
    mockedAxios.__post.mockResolvedValue({ data: { result: true } });
    await expect(api.runCode({ program: "print(1)" } as any, "py")).resolves.toEqual({ result: true });
    expect(mockedAxios.__post.mock.calls[0][2].headers).toEqual({ "Content-Type": "application/json" });
  });

  it("bounds optional session bootstrap so it cannot stall the anonymous IDE", async () => {
    jest.useFakeTimers();
    try {
      global.fetch = jest.fn().mockImplementation((_url, options) => new Promise((_resolve, reject) => {
        options.signal.addEventListener("abort", () => reject(new Error("aborted")));
      }));
      mockedAxios.__post.mockResolvedValue({ data: { result: true } });
      const result = api.runCode({} as any, "py");
      await jest.advanceTimersByTimeAsync(2000);
      await expect(result).resolves.toEqual({ result: true });
      expect(mockedAxios.__post).toHaveBeenCalledTimes(1);
    } finally { jest.useRealTimers(); }
  });

  it("never treats a failed explicit task or launch authentication as anonymous", async () => {
    global.fetch = jest.fn().mockRejectedValue(new TypeError("network unavailable"));
    window.history.replaceState({}, "", "/?task_id=10001");
    await expect(api.runCode({} as any, "py")).rejects.toThrow("network unavailable");
    window.history.replaceState({}, "", "/#launch_code=explicit-code");
    await expect(api.runCode({} as any, "py")).rejects.toThrow("network unavailable");
    expect(mockedAxios.__post).not.toHaveBeenCalled();
  });

  it("passes verified platform transport credentials for educational execution", async () => {
    mockedAxios.__post.mockResolvedValue({ data: { result: true } });
    await api.runCode({} as any, "py");
    expect(mockedAxios.__post.mock.calls[0][2].headers["X-Platform-Auth"]).toBe("short-access-token");
  });

  it("uses the latest guest room token without platform login", async () => {
    window.history.replaceState({}, "", "/?roomId=execution-room");
    saveRoomSession("execution-room", "i123", "first-token");
    saveRoomSession("execution-room", "i123", "refreshed-token");
    mockedAxios.__post.mockResolvedValue({ data: { result: true } });
    await api.runCode({} as any, "py");
    expect(global.fetch).not.toHaveBeenCalled();
    expect(mockedAxios.__post.mock.calls[0][2].headers).toMatchObject({ "X-Room-ID": "execution-room", "X-Room-Token": "refreshed-token" });
    clearRoomSessionToken("execution-room");
  });

  it("does not downgrade a room with missing credentials to anonymous execution", async () => {
    window.history.replaceState({}, "", "/?roomId=missing-room");
    await expect(api.runCode({} as any, "py")).rejects.toThrow("подключения к комнате");
    expect(mockedAxios.__post).not.toHaveBeenCalled();
  });

  it("refreshes expired platform credentials without replaying a job after non-auth failures", async () => {
    mockedAxios.__post.mockRejectedValueOnce({ response: { status: 401 } }).mockResolvedValueOnce({ data: { result: true } });
    global.fetch = jest.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ access_token: "expired" }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ access_token: "fresh" }) });
    await api.runCode({} as any, "py");
    expect(mockedAxios.__post.mock.calls[1][2].headers["X-Platform-Auth"]).toBe("fresh");
    mockedAxios.__post.mockRejectedValueOnce({ response: { status: 503 } });
    await expect(api.runCode({} as any, "py")).rejects.toMatchObject({ response: { status: 503 } });
    expect(mockedAxios.__post).toHaveBeenCalledTimes(3);
  });

  it("keeps the session renewed by the task when execution returns a late 401", async () => {
    global.fetch = jest.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ access_token: "expired" }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ access_token: "fresh" }) });
    mockedAxios.get.mockRejectedValueOnce({ response: { status: 401 } })
      .mockResolvedValueOnce({ data: { id: 7 } });
    mockedAxios.__post.mockImplementationOnce(async () => {
      await api.getTask("7", "42");
      throw { response: { status: 401 } };
    }).mockResolvedValueOnce({ data: { result: true } });

    await api.runCode({} as any, "py");
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(mockedAxios.__post.mock.calls[1][2].headers["X-Platform-Auth"]).toBe("fresh");
  });

  it("does not silently downgrade an expired educational session when refresh fails", async () => {
    mockedAxios.__post.mockRejectedValueOnce({ response: { status: 401 } });
    global.fetch = jest.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ access_token: "expired" }) })
      .mockResolvedValueOnce({ ok: false, status: 401 });
    await expect(api.runCode({} as any, "py")).rejects.toMatchObject({ response: { status: 401 } });
    expect(mockedAxios.__post).toHaveBeenCalledTimes(1);
  });

  it("refreshes an expired guest room capability while keeping its identity", async () => {
    window.history.replaceState({}, "", "/?roomId=expired-room");
    saveRoomSession("expired-room", "i123", `v1.${btoa(JSON.stringify({ exp: 1 }))}.signature`);
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ telegramId: "i123", roomToken: "new-room-token" }) });
    mockedAxios.__post.mockResolvedValue({ data: { result: true } });
    await api.runCode({} as any, "py");
    expect(global.fetch).toHaveBeenCalledWith("/api/room/expired-room/token", expect.objectContaining({ credentials: "include", body: JSON.stringify({ telegramId: "i123" }) }));
    expect(mockedAxios.__post.mock.calls[0][2].headers["X-Room-Token"]).toBe("new-room-token");
    clearRoomSessionToken("expired-room");
  });

  it("loads tasks", async () => {
    mockedAxios.get.mockResolvedValue({ data: { id: 1 } });
    window.location.hash = "launch_code=one-time-code&target_service=ide";
    await expect(api.getTask("1", "42")).resolves.toEqual({ id: 1 });
    expect(mockedAxios.get).toHaveBeenCalledWith(
      "https://api.innoprog.ru/task/1",
      expect.objectContaining({
        params: { client_id: "42" },
        timeout: 15000,
        headers: { Authorization: "Bearer short-access-token" },
      }),
    );
  });

  it("shares one session renewal when parallel task and saved-code reads get a 401", async () => {
    let refreshes = 0;
    global.fetch = jest.fn(async (url, options) => {
      if (String(url).endsWith("/platform/session/refresh")) {
        const token = ++refreshes === 1 ? "expired" : "renewed";
        return { ok: true, json: async () => ({ access_token: token }) };
      }
      if ((options?.headers as Record<string, string>).Authorization === "Bearer expired") {
        return { ok: false, status: 401 };
      }
      return { ok: true, json: async () => ({ code: "saved" }) };
    }) as jest.Mock;
    mockedAxios.get
      .mockRejectedValueOnce({ response: { status: 401 } })
      .mockResolvedValueOnce({ data: { id: 7 } });

    await expect(Promise.all([api.getTask("7", "42"), api.getSubmitCode("a", 42, 7)]))
      .resolves.toEqual([{ id: 7 }, { code: "saved" }]);
    expect(refreshes).toBe(2);
    expect(mockedAxios.get.mock.calls[1][1]?.headers?.Authorization).toBe("Bearer renewed");
  });

  it("loads the explicit localhost task preview without production auth", async () => {
    window.history.replaceState(
      {},
      "",
      "/?task_id=10006&local_task_preview=10006",
    );

    await expect(api.getTask("10006", "42")).resolves.toMatchObject({
      id: 10006,
      title: "Сумма чисел от a до b",
      answers: [
        expect.objectContaining({
          input: "1\n16",
          output: "136",
        }),
      ],
    });
    expect(global.fetch).not.toHaveBeenCalled();
    expect(mockedAxios.get).not.toHaveBeenCalled();
  });

  it("silently refreshes the cookie session and retries a task after access-token expiry", async () => {
    mockedAxios.get
      .mockRejectedValueOnce({ response: { status: 401 } })
      .mockResolvedValueOnce({ data: { id: 1, title: "Recovered task" } });
    global.fetch = jest.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ access_token: "launch-access-token" }),
      } as any)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ access_token: "refreshed-access-token" }),
      } as any);
    window.location.hash = "launch_code=one-time-code&target_service=ide";

    await expect(api.getTask("1", "42")).resolves.toEqual({
      id: 1,
      title: "Recovered task",
    });

    expect(global.fetch).toHaveBeenNthCalledWith(
      1,
      "https://api.innoprog.ru/platform/session/launch/exchange",
      expect.objectContaining({
        method: "POST",
        credentials: "include",
        body: expect.any(String),
      }),
    );
    expect(JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body)).toEqual({
      launch_code: "one-time-code",
      target_service: "ide",
      browser_nonce: expect.any(String),
    });
    expect(global.fetch).toHaveBeenNthCalledWith(
      2,
      "https://api.innoprog.ru/platform/session/refresh",
      expect.objectContaining({
        method: "POST",
        credentials: "include",
      }),
    );
    expect(mockedAxios.get).toHaveBeenNthCalledWith(
      1,
      "https://api.innoprog.ru/task/1",
      expect.objectContaining({
        headers: { Authorization: "Bearer launch-access-token" },
      }),
    );
    expect(mockedAxios.get).toHaveBeenNthCalledWith(
      2,
      "https://api.innoprog.ru/task/1",
      expect.objectContaining({
        headers: { Authorization: "Bearer refreshed-access-token" },
      }),
    );
    expect(window.location.hash).toBe("");
  });

  it("retains a launch code and browser nonce when exchange transport fails", async () => {
    window.location.hash = "launch_code=retryable-code&target_service=ide";
    global.fetch = jest.fn().mockRejectedValueOnce(new TypeError("Load failed"));

    await expect(api.getTask("1", "42")).rejects.toThrow("Load failed");

    expect(window.location.hash).toContain("launch_code=retryable-code");
    const stored = JSON.parse(
      sessionStorage.getItem("innoprog:ide:launch-nonce") || "{}",
    );
    expect(stored).toEqual({
      fingerprint: expect.any(String),
      nonce: expect.any(String),
    });
  });

  it("does not retry non-authentication task failures", async () => {
    const failure = { response: { status: 500 } };
    mockedAxios.get.mockRejectedValueOnce(failure);

    await expect(api.getTask("1", "42")).rejects.toBe(failure);
    expect(mockedAxios.get).toHaveBeenCalledTimes(1);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it("checks, runs and submits code through the configured client", async () => {
    const post = (axios as any).__post as jest.Mock;
    post
      .mockResolvedValueOnce({ data: { result: true } })
      .mockResolvedValueOnce({ data: { output: "ok" } })
      .mockResolvedValueOnce({ data: { saved: true } })
      .mockResolvedValueOnce({ data: { result: false }, status: 422 });
    await expect(api.checkCode({} as any, "py")).resolves.toEqual({ result: true });
    await expect(api.runCode({} as any, "sql")).resolves.toEqual({ output: "ok" });
    expect(post.mock.calls[1][0]).toBe("/code/run/sqlite");
    await expect(api.submitCode({} as any)).resolves.toEqual({ saved: true });
    expect(post.mock.calls[2][2]).toEqual(expect.objectContaining({
      withCredentials: true,
      headers: expect.objectContaining({
        Authorization: "Bearer short-access-token",
      }),
    }));
    await expect(api.checkTaskAnswer(3, {} as any)).resolves.toEqual({
      result: false, status: 422,
    });
		expect(post.mock.calls[3][2].headers).toEqual(expect.objectContaining({
			Authorization: "Bearer short-access-token",
		}));
		expect(post.mock.calls[3][2].withCredentials).toBe(true);
		expect(post.mock.calls[0][2].timeout).toBe(260000);
		expect(post.mock.calls[1][2].timeout).toBe(260000);
		expect(post.mock.calls[3][2].timeout).toBe(260000);
	});

  it("loads submitted code with URL encoded parameters", async () => {
    const json = jest.fn().mockResolvedValue({
      status: "success",
      code: "print(1)",
      has_saved_code: true,
    });
    global.fetch = jest.fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: jest.fn().mockResolvedValue({ access_token: "short-access-token" }),
      } as any)
      .mockResolvedValueOnce({ ok: true, status: 200, json } as any);
    await expect(api.getSubmitCode("a b", 2, 3)).resolves.toEqual({
      status: "success",
      code: "print(1)",
      has_saved_code: true,
    });
    expect(global.fetch).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining("answer_id=a+b&user_id=2&task_id=3"),
      expect.objectContaining({
        signal: expect.any(AbortSignal),
        credentials: "include",
        headers: expect.objectContaining({
          Authorization: "Bearer short-access-token",
        }),
      }),
    );
  });

  it("refreshes once and retries submitted-code writes after 401", async () => {
    const post = (axios as any).__post as jest.Mock;
    post
      .mockRejectedValueOnce({ response: { status: 401 } })
      .mockResolvedValueOnce({ data: { saved: true } });
    global.fetch = jest.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: jest.fn().mockResolvedValue({ access_token: "expired-access-token" }),
      } as any)
      .mockResolvedValueOnce({
        ok: true,
        json: jest.fn().mockResolvedValue({ access_token: "fresh-access-token" }),
      } as any);

    await expect(api.submitCode({} as any)).resolves.toEqual({ saved: true });

    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[0][2].headers.Authorization).toBe("Bearer expired-access-token");
    expect(post.mock.calls[1][2].headers.Authorization).toBe("Bearer fresh-access-token");
  });

  it("refreshes once and retries submitted-code reads after 401", async () => {
    const successJson = jest.fn().mockResolvedValue({
      status: "success",
      code: "print(1)",
    });
    global.fetch = jest.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: jest.fn().mockResolvedValue({ access_token: "expired-access-token" }),
      } as any)
      .mockResolvedValueOnce({ ok: false, status: 401 } as any)
      .mockResolvedValueOnce({
        ok: true,
        json: jest.fn().mockResolvedValue({ access_token: "fresh-access-token" }),
      } as any)
      .mockResolvedValueOnce({ ok: true, status: 200, json: successJson } as any);

    await expect(api.getSubmitCode("answer", 2, 3)).resolves.toEqual({
      status: "success",
      code: "print(1)",
    });

    expect((global.fetch as jest.Mock).mock.calls[1][1].headers.Authorization)
      .toBe("Bearer expired-access-token");
    expect((global.fetch as jest.Mock).mock.calls[3][1].headers.Authorization)
      .toBe("Bearer fresh-access-token");
  });

  it.each(["network", "server"])("recovers a transient %s failure while restoring code", async (kind) => {
    const fetchMock = jest.fn().mockResolvedValueOnce({
      ok: true, json: async () => ({ access_token: "token" }),
    });
    if (kind === "network") fetchMock.mockRejectedValueOnce(new TypeError("Load failed"));
    else fetchMock.mockResolvedValueOnce({ ok: false, status: 503 });
    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ code: "saved" }) });
    global.fetch = fetchMock;
    await expect(api.getSubmitCode("a", 2, 10030)).resolves.toEqual({ code: "saved" });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("rejects non-success submitted-code responses", async () => {
    global.fetch = jest.fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: jest.fn().mockResolvedValue({ access_token: "short-access-token" }),
      } as any)
      .mockResolvedValue({
        ok: false,
        status: 500,
        json: jest.fn().mockResolvedValue({ status: "error" }),
      } as any);
    await expect(api.getSubmitCode("a", 2, 3)).rejects.toThrow(
      "Failed to load submitted code: 500",
    );

    clearPlatformAccessSession();
    global.fetch = jest.fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: jest.fn().mockResolvedValue({ access_token: "short-access-token" }),
      } as any)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: jest.fn().mockResolvedValue({ status: "error", message: "failed" }),
      } as any);
    await expect(api.getSubmitCode("a", 2, 3)).rejects.toThrow(
      "Invalid submitted-code response",
    );
  });
});

it('streams task progress while preserving the verdict and completion proof', async () => {
  const progress = jest.fn();
  const start = '{"type":"progress","completed":8,"total":26}\n';
  const final = '{"type":"result","status":200,"data":{"result":true,"message":"Верно","completion_token":"proof"}}\n';
  mockedAxios.__post.mockImplementation(async (url, _data, options) => {
    expect(url).toBe('/task/10019/check-answer?progress=1');
    expect(options.responseType).toBe('text');
    options.onDownloadProgress({ event: { target: { responseText: start } } });
    expect(progress).toHaveBeenCalledWith({ completed: 8, total: 26 });
    return { status: 200, data: start + final };
  });
  const result = await api.checkTaskAnswer(10019, { client_id: '1', answer_id: '1', program: 'print(1)' }, progress);
  expect(result.completion_token).toBe('proof');
});

it('keeps the request open for an extended FastAPI project check', async () => {
  mockedAxios.__post.mockResolvedValueOnce({ status: 200, data: { result: true } });
  await api.checkTaskAnswer(300282, { client_id: '1', answer_id: '1', program: 'project URL' });
  expect(mockedAxios.__post).toHaveBeenLastCalledWith(
    '/task/300282/check-answer',
    expect.anything(),
    expect.objectContaining({ timeout: 450000 }),
  );
});
