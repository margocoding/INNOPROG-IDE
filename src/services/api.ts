import { LOCAL_PREVIEW } from '../utils/localPreview';
import { taskCheckProgressDecoder, TaskCheckProgress } from "./taskCheckProgress";
import axios from "axios";
import { currentRoomToken, currentRoomUser, saveRoomSession } from "../utils/roomSession";
import { isRoomTokenExpired } from "../utils/roomToken";
import {
	Task,
	CheckResult,
	CodeCheckRequest,
	RunCodeRequest,
	RunCodeResult,
	SubmitRequest,
	TaskAnswerCheckRequest,
	TaskAnswerCheckResult,
} from "../types/task";

const API_URL = (LOCAL_PREVIEW ? "/bot-api" : (process.env.REACT_APP_BOT_API_URL || "/bot-api")).replace(/\/$/, "");
const PLATFORM_API_URL = LOCAL_PREVIEW ? "/bot-api" : "https://api.innoprog.ru";
const API_REQUEST_TIMEOUT_MS = 15000;
// Runner budget includes queue/compilation (235s); API 240s, proxies 250s.
// Leave time for the server to return its structured timeout response.
const CODE_EXECUTION_TIMEOUT_MS = 260000;
const TASK_CHECK_TIMEOUT_MS = CODE_EXECUTION_TIMEOUT_MS;
const FASTAPI_PROJECT_CHECK_TASK_IDS = new Set([300273, 300282, 300315, 300357]);
const FASTAPI_PROJECT_CHECK_TIMEOUT_MS = 450000;
const BASE_API = axios.create({
	baseURL: API_URL,
	timeout: API_REQUEST_TIMEOUT_MS,
});

const LOCAL_TASK_PREVIEWS: Record<string, Task> = {
	"10006": {
		id: 10006,
		title: "Сумма чисел от a до b",
		description:
			"Напиши программу, которая выведет сумму чисел от a до b (включительно), числа введет пользователь с новой строки, a точно меньше чем b.",
		points: 6,
		task_type: "code",
		answers: [
			{
				id: 10006,
				code_before: "",
				code_after: "",
				input: "1\n16",
				output: "136",
				hint: "",
				timeout: 30,
			},
		],
	},
};

function getLocalTaskPreview(taskId: string): Task | null {
	const hostname = window.location.hostname;
	const isLocalhost = hostname === "localhost" || hostname === "127.0.0.1";
	const previewId = new URLSearchParams(window.location.search).get(
		"local_task_preview",
	);

	if (!isLocalhost || previewId !== taskId) {
		return null;
	}

	return LOCAL_TASK_PREVIEWS[previewId] || null;
}

let platformAccessToken = "";
let restoredFromCookie = false;
let roomProfileAvailable = true;
let lastProfile: { socketId: string } | undefined;
let profileCheck = 0;
let platformSessionPromise: Promise<string> | null = null;
let launchBrowserNonce = "";
let launchCodeFingerprint = "";
const LAUNCH_NONCE_STORAGE_KEY = "innoprog:ide:launch-nonce";

function fingerprintLaunchCode(launchCode: string): string {
	let hash = 2166136261;
	for (const character of launchCode) {
		hash ^= character.charCodeAt(0);
		hash = Math.imul(hash, 16777619);
	}
	return (hash >>> 0).toString(36);
}

function getLaunchBrowserNonce(launchCode: string): string {
	const fingerprint = fingerprintLaunchCode(launchCode);
	if (launchBrowserNonce && launchCodeFingerprint === fingerprint) {
		return launchBrowserNonce;
	}
	try {
		const stored = JSON.parse(sessionStorage.getItem(LAUNCH_NONCE_STORAGE_KEY) || "{}");
		if (stored.fingerprint === fingerprint && typeof stored.nonce === "string" && stored.nonce) {
			launchBrowserNonce = stored.nonce;
			launchCodeFingerprint = fingerprint;
			return launchBrowserNonce;
		}
	} catch {
		sessionStorage.removeItem(LAUNCH_NONCE_STORAGE_KEY);
	}
	if (!launchBrowserNonce || launchCodeFingerprint !== fingerprint) {
		launchBrowserNonce = globalThis.crypto?.randomUUID?.()
			|| `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
		launchCodeFingerprint = fingerprint;
		try {
			sessionStorage.setItem(
				LAUNCH_NONCE_STORAGE_KEY,
				JSON.stringify({ fingerprint, nonce: launchBrowserNonce }),
			);
		} catch {
			// Same-page retries remain safe when storage is unavailable.
		}
	}
	return launchBrowserNonce;
}

export function clearPlatformAccessSession(): void {
	platformAccessToken = "";
	platformSessionPromise = null;
}

async function restorePlatformSession(bootstrapTimeoutMs = API_REQUEST_TIMEOUT_MS, recheck = false): Promise<string> {
	if (platformAccessToken && !recheck) return platformAccessToken;
	// A focus event may follow an account change while an older refresh is
	// still in flight. Wait for it, then share only a newly started refresh.
	if (recheck && platformSessionPromise) await platformSessionPromise.catch(() => "");
	if (platformSessionPromise) return platformSessionPromise;
	platformSessionPromise = (async () => {
		const fragment = new URLSearchParams(window.location.hash.replace(/^#/, ""));
		const launchCode = String(fragment.get("launch_code") || "").trim();
		const incoming = String(fragment.get("platform_auth") || fragment.get("auth") || "").trim();
		const clearIncomingCredential = () => {
			fragment.delete("launch_code");
			fragment.delete("target_service");
			fragment.delete("platform_auth");
			fragment.delete("auth");
			const suffix = fragment.toString();
			window.history.replaceState(
				null,
				"",
				`${window.location.pathname}${window.location.search}${suffix ? `#${suffix}` : ""}`,
			);
		};
		const endpoint = launchCode
			? "/platform/session/launch/exchange"
			: (incoming ? "/platform/session/magic-link/exchange" : "/platform/session/refresh");
		const response = await fetchWithTimeout(
			`${PLATFORM_API_URL}${endpoint}`,
			{
				method: "POST",
				credentials: "include",
				headers: { "Content-Type": "application/json" },
				body: launchCode
					? JSON.stringify({
						launch_code: launchCode,
						target_service: "ide",
						browser_nonce: getLaunchBrowserNonce(launchCode),
					})
					: (incoming ? JSON.stringify({ auth: incoming }) : undefined),
			},
			bootstrapTimeoutMs,
		);
		if (!response.ok) {
			if (recheck && response.status === 401) platformAccessToken = "";
			return "";
		}
		const payload = await response.json();
		platformAccessToken = String(payload?.access_token || "").trim();
		restoredFromCookie = !launchCode && !incoming;
		roomProfileAvailable = payload?.ide_room_profile_available !== false;
		if (platformAccessToken && (launchCode || incoming)) {
			clearIncomingCredential();
		}
		return platformAccessToken;
	})().finally(() => {
		platformSessionPromise = null;
	});
	return platformSessionPromise;
}

// Run before mounting a protected standalone task. Only a missing primary
// session may trigger login. Access to the requested task remains API-owned.
export async function openDirectTaskSession(clientId: string): Promise<"ready" | "login" | "mismatch"> {
	const response = await fetchWithTimeout(`${PLATFORM_API_URL}/platform/session/refresh`, {
		method: "POST",
		credentials: "include",
		headers: { "Content-Type": "application/json" },
	});
	if (response.status === 401) return "login";
	if (!response.ok) throw new Error("Session unavailable");
	const payload = await response.json();
	if (String(payload?.client_id) !== clientId) return "mismatch";
	if (typeof payload?.access_token !== "string" || !payload.access_token.trim()) {
		throw new Error("Session unavailable");
	}
	platformAccessToken = payload.access_token.trim();
	restoredFromCookie = true;
	roomProfileAvailable = payload.ide_room_profile_available !== false;
	return "ready";
}

// The room service binds the verified platform profile to this live socket.
// Never send platform credentials over Socket.IO or to a configurable WS host.
export async function syncRoomProfile(
	roomId: string, roomToken: string, socketId: string, recheck = false,
) {
	if (LOCAL_PREVIEW || location.origin !== "https://ide.innoprog.ru" ||
		roomId === "." || roomId === ".." ||
		window.self !== window.top || window.Telegram?.WebApp?.initData) return;
	const fragment = new URLSearchParams(location.hash.slice(1));
	if (["launch_code", "platform_auth", "auth"].some(key => fragment.has(key))) return;
	try {
		const check = ++profileCheck;
		const access = await restorePlatformSession(2000, recheck);
		if (check !== profileCheck) return;
		if (access && !restoredFromCookie) return;
		// A valid session may lack a confirmed profile. Keep task access and
		// clear any profile previously attached to this socket, as on logout.
		const token = roomProfileAvailable ? access : "";
		if (!token && (!recheck || lastProfile?.socketId !== socketId)) return;
		// A new sign-in on the same socket supersedes a pending logout.
		if (token) lastProfile = { socketId };
		const profile = lastProfile;
		const headers: Record<string, string> = { "X-Room-Token": roomToken, "Content-Type": "application/json" };
		if (token) headers.Authorization = `Bearer ${token}`;
		const response = await fetchWithTimeout(`/api/room/${encodeURIComponent(roomId)}/profile`, {
			method: "POST", headers,
			body: JSON.stringify(token ? { socketId } : { socketId, clear: true }),
			credentials: "omit", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer",
		}, 5000);
		if (profile !== lastProfile) return;
		if (!token && response.ok) lastProfile = undefined;
		if (response.status === 401 && token === platformAccessToken) platformAccessToken = "";
	} catch {
		// Profile availability must never gate room entry.
	}
}

export async function recordStandaloneIdeVisit(): Promise<void> {
    const headers = await protectedTaskHeaders(2000);
    if (!headers.Authorization && !headers["X-Telegram-Init-Data"]) return;
    const response = await fetchWithTimeout(`${PLATFORM_API_URL}/platform/activity/visit`, {
        method: "POST", headers, keepalive: true,
    }, 2000);
    if (response.status === 401 && headers.Authorization === `Bearer ${platformAccessToken}`) {
        platformAccessToken = "";
    }
}

async function protectedTaskHeaders(bootstrapTimeoutMs = API_REQUEST_TIMEOUT_MS): Promise<Record<string, string>> {
	if (LOCAL_PREVIEW) return {};
	const headers: Record<string, string> = {};
	const platformToken = platformAccessToken || await restorePlatformSession(bootstrapTimeoutMs);
	const telegramInitData = String(window.Telegram?.WebApp?.initData || "").trim();
	if (platformToken) {
		headers.Authorization = `Bearer ${platformToken}`;
	} else if (telegramInitData) {
		headers["X-Telegram-Init-Data"] = telegramInitData;
	}
	return headers;
}

async function executionHeaders(): Promise<Record<string, string>> {
	const roomId = new URLSearchParams(window.location.search).get("roomId");
	if (LOCAL_PREVIEW && (!roomId || process.env.IDE_LOCAL_ROOM_PREVIEW !== "1")) return {};
	if (roomId) {
		let token = currentRoomToken(roomId);
		if (token && isRoomTokenExpired(token)) {
			const user = currentRoomUser(roomId);
			const response = await fetchWithTimeout(`/api/room/${encodeURIComponent(roomId)}/token`, {
				method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
				body: JSON.stringify(user && /^i\d+$/.test(user) ? { telegramId: user } : {}),
			});
			if (!response.ok) throw new Error("Не удалось обновить доступ к комнате");
			const session = await response.json();
			if (!session.roomToken || session.telegramId !== user) throw new Error("Переподключитесь к комнате перед запуском кода");
			saveRoomSession(roomId, session.telegramId, session.roomToken);
			token = session.roomToken;
		}
		// A room never silently falls back to the restricted anonymous mode.
		if (!token) throw new Error("Дождитесь подключения к комнате перед запуском кода");
		return { "X-Room-ID": roomId, "X-Room-Token": token };
	}
	const fragment = new URLSearchParams(window.location.hash.replace(/^#/, ""));
	const params = new URLSearchParams(window.location.search);
	const explicitCredential = ["launch_code", "platform_auth", "auth"].some((key) => Boolean(fragment.get(key)));
	const educationalContext = Boolean(platformAccessToken || explicitCredential || params.get("task_id") || params.get("taskId") || params.get("client_id"));
	const telegram = String(window.Telegram?.WebApp?.initData || "").trim();
	if (telegram && !platformAccessToken && !explicitCredential) return { "X-Telegram-Init-Data": telegram };
	let headers: Record<string, string>;
	try {
		headers = await protectedTaskHeaders(educationalContext ? API_REQUEST_TIMEOUT_MS : 2000);
	} catch (error) {
		// An optional cookie lookup must not make the public offline IDE depend
		// on another origin. Known educational identities never downgrade.
		if (educationalContext) throw error;
		return {};
	}
	if (educationalContext && !headers.Authorization && !headers["X-Telegram-Init-Data"]) {
		throw new Error("Не удалось восстановить учебную сессию");
	}
	if (headers.Authorization) {
		headers["X-Platform-Auth"] = headers.Authorization.slice(7);
	}
	return headers;
}

async function withExecutionRetry<T>(request: (headers: Record<string, string>) => Promise<T>): Promise<T> {
	const headers = await executionHeaders();
	try {
		return await request(headers);
	} catch (error) {
		if (!isUnauthorizedResponse(error) || new URLSearchParams(window.location.search).get("roomId")) throw error;
		invalidateRejectedToken(headers);
		const refreshed = await executionHeaders();
		if (!refreshed["X-Platform-Auth"] && !refreshed["X-Telegram-Init-Data"]) throw error;
		return request(refreshed);
	}
}

function isUnauthorizedResponse(value: any): boolean {
	return Number(value?.status ?? value?.response?.status) === 401;
}

function invalidateRejectedToken(headers: Record<string, string>): void {
	if (headers.Authorization === `Bearer ${platformAccessToken}`) {
		platformAccessToken = "";
	}
}

async function withProtectedTaskRetry<T>(
	request: (headers: Record<string, string>) => Promise<T>,
): Promise<T> {
	const headers = await protectedTaskHeaders();
	let failure: unknown;
	try {
		const response = await request(headers);
		if (!isUnauthorizedResponse(response)) return response;
		failure = response;
	} catch (error) {
		if (!isUnauthorizedResponse(error)) throw error;
		failure = error;
	}

	invalidateRejectedToken(headers);
	const refreshed = await protectedTaskHeaders();
	if (!refreshed.Authorization && !refreshed["X-Telegram-Init-Data"]) throw failure;
	return request(refreshed);
}

async function fetchWithTimeout(url: string, options: RequestInit = {}, timeoutMs = API_REQUEST_TIMEOUT_MS) {
	const controller = new AbortController();
	const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);

	try {
		return await fetch(url, {
			...options,
			signal: options.signal || controller.signal,
		});
	} finally {
		window.clearTimeout(timeoutId);
	}
}

export const api = {
	async getTask(taskId: string, clientId: string, teacherTests = false): Promise<Task> {
		const localPreview = getLocalTaskPreview(taskId);
		if (localPreview) {
			return localPreview;
		}

		const params = { client_id: clientId, ...(teacherTests ? { teacher_tests: "1" } : {}) };
		const response = await withProtectedTaskRetry(headers =>
			axios.get<Task>(`${PLATFORM_API_URL}/task/${taskId}`, {
				timeout: API_REQUEST_TIMEOUT_MS,
				params,
				headers,
				withCredentials: true,
			}),
		);
		return response.data;
	},

	async checkCode(
		data: CodeCheckRequest,
		language: string
	): Promise<CheckResult> {
		const response = await withExecutionRetry((headers) => BASE_API.post(
			`/check/${language}`,
			data,
			{
				timeout: CODE_EXECUTION_TIMEOUT_MS,
				headers: {
					...headers,
					"Content-Type": "application/json",
				},
			}
		));
		return response.data;
	},

  async consoleTicket(): Promise<{ ticket: string; protocol: number; seconds: number }> {
    const response = await withExecutionRetry(headers => BASE_API.post('/code/console/v1/ticket', {}, {
      headers, withCredentials: true,
    }));
    return response.data;
  },

  consoleSocketUrl(): string {
    const url = new URL(`${API_URL}/code/console/v1/ws`, window.location.origin);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    return url.toString();
  },

	async runCode(
		data: RunCodeRequest,
		language: string,
		signal?: AbortSignal,
	): Promise<RunCodeResult> {
		const runLanguage = language === "sql" ? "sqlite" : language;
		const response = await withExecutionRetry((headers) => BASE_API.post(
			`/code/run/${runLanguage}`,
			data,
			{
				timeout: CODE_EXECUTION_TIMEOUT_MS,
				signal,
				headers: {
					...headers,
					"Content-Type": "application/json",
				},
			}
		));
		return response.data;
	},

	async submitCode(data: SubmitRequest) {
		const response = await withProtectedTaskRetry((headers) =>
			BASE_API.post(`/answer/code`, data, {
				headers: {
					"Content-Type": "application/json",
					...headers,
				},
				withCredentials: true,
			}),
		);
		return response.data;
	},

	async checkTaskAnswer(
		taskId: number,
		data: TaskAnswerCheckRequest,
		onProgress?: (progress: TaskCheckProgress) => void
	): Promise<TaskAnswerCheckResult> {
		let decoder = onProgress ? taskCheckProgressDecoder(onProgress) : undefined;
		const response = await withProtectedTaskRetry((headers) => {
			decoder = onProgress ? taskCheckProgressDecoder(onProgress) : undefined;
			return BASE_API.post(
				`/task/${taskId}/check-answer${onProgress ? '?progress=1' : ''}`,
				data,
				{
					timeout: FASTAPI_PROJECT_CHECK_TASK_IDS.has(taskId)
						? FASTAPI_PROJECT_CHECK_TIMEOUT_MS
						: TASK_CHECK_TIMEOUT_MS,
					...(decoder ? {
						responseType: 'text' as const,
						onDownloadProgress: (event: any) => {
							const text = event.event?.target?.responseText;
							if (typeof text === 'string') decoder?.consume(text);
						},
					} : {}),
					withCredentials: true,
					headers: {
					"Content-Type": "application/json",
					...headers,
				},
				validateStatus: (status) => status < 500,
				},
			);
		});

		if (decoder) return decoder.finish(response.data, response.status);
		return {
			...response.data,
			status: response.status,
		};
	},

	async getSubmitCode(answer_id: string, user_id: number, task_id: number) {
		const params = new URLSearchParams({
			answer_id,
			user_id: String(user_id),
			task_id: String(task_id),
		});
		const response = await withProtectedTaskRetry(async (headers) => {
			const read = () => fetchWithTimeout(`${API_URL}/answer/code?${params.toString()}`, {
				headers, credentials: "include",
			});
			// This GET is safe to repeat. Do not retry writes, invalid payloads,
			// or permission failures, and never substitute an empty saved answer.
			let result: Response;
			try {
				result = await read();
			} catch (error) {
				if (!(error instanceof TypeError) && (error as Error)?.name !== "AbortError") throw error;
				return read();
			}
			return result.status >= 500 ? read() : result;
		});
		if (!response.ok) {
			throw new Error(`Failed to load submitted code: ${response.status}`);
		}
		const data = await response.json();
		if (
			!data ||
			typeof data !== "object" ||
			(data.status && data.status !== "success") ||
			typeof data.code !== "string"
		) {
			throw new Error("Invalid submitted-code response");
		}
		return data;
	},
};
