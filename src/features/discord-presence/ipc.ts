/**
 * Zero-dependency Discord Rich Presence IPC client (pure node:net).
 *
 * Wire protocol: 8-byte little-endian header (op uint32LE, len uint32LE)
 * followed by a UTF-8 JSON payload. Ops: HANDSHAKE=0, FRAME=1, CLOSE=2,
 * PING=3, PONG=4. Handshake {v:1, client_id}; success arrives as a FRAME
 * with cmd/evt "READY". A CLOSE frame with code 4000 means Discord rejected
 * the application id ("invalid-id") — we stop retrying until forced.
 *
 * All timers are unref'd so a pending reconnect/backoff never keeps the
 * process (or a test runner) alive.
 */
import { connect, type Socket } from "node:net";
import { existsSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

export const IPC_OP = { HANDSHAKE: 0, FRAME: 1, CLOSE: 2, PING: 3, PONG: 4 } as const;
export const MAX_FRAME_BYTES = 1024 * 1024;
export const READY_TIMEOUT_MS = 10_000;
export const INVALID_ID_CLOSE_CODE = 4000;
/** Snappy reconnect cadence: retry soon after boot/Discord launch, then
 *  settle at a 15s ceiling — never stop while the client is live. */
export const DISCORD_RECONNECT_BACKOFF_MS: readonly number[] = [3_000, 5_000, 10_000, 15_000];

export type DiscordIpcStatus = "disconnected" | "connecting" | "ready" | "invalid-id" | "disabled";

export interface DiscordActivity {
	details?: string;
	state?: string;
	// Discord IPC SET_ACTIVITY nests art under `assets` (spec:
	// activity.assets.large_image/large_text/small_image/small_text).
	// Flat top-level large_image etc. are ignored → "?" placeholder.
	assets?: {
		large_image?: string;
		large_text?: string;
		small_image?: string;
		small_text?: string;
	};
	timestamps?: { start?: number; end?: number };
	[key: string]: unknown;
}

const IPC_SUBDIRS = [
	"",
	"app/com.discordapp.Discord",
	"app/com.discordapp.DiscordPTB",
	"app/com.discordapp.DiscordCanary",
	"app/dev.vencord.Vesktop",
	".flatpak/com.discordapp.Discord/xdg-run",
	".flatpak/dev.vencord.Vesktop/xdg-run",
	"snap.discord",
];

/** Candidate socket paths. Windows: named pipes. Unix: discord-ipc-0..9 in
 *  each runtime/tmp base × known subdir (flatpak/snap/vesktop layouts). */
export function discordSocketPaths(env: NodeJS.ProcessEnv = process.env): string[] {
	if (process.platform === "win32") {
		return Array.from({ length: 10 }, (_, i) => `\\\\?\\pipe\\discord-ipc-${i}`);
	}
	const bases = [
		env.XDG_RUNTIME_DIR,
		env.TMPDIR,
		env.TMP,
		env.TEMP,
		"/tmp",
	].filter((v): v is string => Boolean(v));
	const seen = new Set<string>();
	const out: string[] = [];
	for (const base of [...new Set(bases)]) {
		for (const sub of IPC_SUBDIRS) {
			for (let i = 0; i < 10; i++) {
				const p = path.join(base, sub, `discord-ipc-${i}`);
				if (!seen.has(p)) {
					seen.add(p);
					out.push(p);
				}
			}
		}
	}
	return out;
}

function encodeFrame(op: number, payload: unknown): Buffer {
	const body = Buffer.from(JSON.stringify(payload), "utf8");
	const header = Buffer.alloc(8);
	header.writeUInt32LE(op, 0);
	header.writeUInt32LE(body.length, 4);
	return Buffer.concat([header, body]);
}

export interface DiscordIpcClientOptions {
	applicationId: string;
	/** Injected socket paths (unit tests). Defaults to discovery. */
	socketPaths?: string[];
	readyTimeoutMs?: number;
	/** Reconnect delay cadence (tests inject short delays). */
	backoffMs?: readonly number[];
	/** Called once the client reaches `ready` (manager flushes activity). */
	onReady?: () => void;
}

export class DiscordIpcClient {
	status: DiscordIpcStatus = "disconnected";
	lastError: string | null = null;
	connectedSince: number | null = null;

	readonly #applicationId: string;
	readonly #socketPaths: string[] | undefined;
	readonly #readyTimeoutMs: number;
	#socket: Socket | null = null;
	#buffer = Buffer.alloc(0);
	#stopped = true;
	#invalidId = false;
	readonly #backoffDelays: readonly number[];
	#backoffIndex = 0;
	readonly #onReady: (() => void) | undefined;
	#reconnectTimer: ReturnType<typeof setTimeout> | null = null;
	#readyResolve: (() => void) | null = null;
	#readyReject: ((err: Error) => void) | null = null;
	#readyTimer: ReturnType<typeof setTimeout> | null = null;
	#pendingConnect: Promise<void> | null = null;
	#currentActivity: DiscordActivity | null = null;

	constructor(opts: DiscordIpcClientOptions) {
		this.#applicationId = opts.applicationId;
		this.#socketPaths = opts.socketPaths;
		this.#readyTimeoutMs = opts.readyTimeoutMs ?? READY_TIMEOUT_MS;
		this.#backoffDelays = opts.backoffMs?.length ? opts.backoffMs : DISCORD_RECONNECT_BACKOFF_MS;
		this.#onReady = opts.onReady;
	}

	get applicationId(): string {
		return this.#applicationId;
	}

	/** Connect (or return the in-flight attempt). Resolves once READY. */
	connect(): Promise<void> {
		if (this.status === "ready") return Promise.resolve();
		if (this.#pendingConnect) return this.#pendingConnect;
		this.#stopped = false;
		this.#invalidId = false;
		this.#clearReconnect();
		this.#pendingConnect = this.#connectAll().finally(() => {
			this.#pendingConnect = null;
		});
		return this.#pendingConnect;
	}

	async #connectAll(): Promise<void> {
		const paths = this.#socketPaths ?? discordSocketPaths().filter((p) => existsSync(p));
		this.status = "connecting";
		let lastErr: Error | null = null;
		for (const p of paths) {
			if (this.#stopped) throw new Error("stopped");
			try {
				await this.#tryConnect(p);
				// READY
				this.status = "ready";
				this.lastError = null;
				this.connectedSince = Date.now();
				this.#backoffIndex = 0;
				if (this.#currentActivity) this.#pushActivity(this.#currentActivity);
				try { this.#onReady?.(); } catch { /* manager flush is best-effort */ }
				return;
			} catch (err) {
				lastErr = err instanceof Error ? err : new Error(String(err));
				if (this.#invalidId) {
					this.status = "invalid-id";
					this.lastError = lastErr.message;
					throw lastErr;
				}
				this.#teardownSocket();
			}
		}
		this.status = "disconnected";
		this.lastError = lastErr?.message ?? "Discord IPC socket not found";
		this.#scheduleReconnect();
		throw lastErr ?? new Error("Discord IPC socket not found");
	}

	#tryConnect(socketPath: string): Promise<void> {
		return new Promise<void>((resolve, reject) => {
			const socket = connect(socketPath);
			this.#socket = socket;
			this.#buffer = Buffer.alloc(0);
			let settled = false;
			const done = (fn: () => void) => {
				if (settled) return;
				settled = true;
				if (this.#readyTimer) clearTimeout(this.#readyTimer);
				this.#readyTimer = null;
				this.#readyResolve = null;
				this.#readyReject = null;
				fn();
			};
			this.#readyResolve = () => done(resolve);
			this.#readyReject = (e) => done(() => reject(e));

			this.#readyTimer = setTimeout(() => {
				socket.destroy();
				this.#readyReject?.(new Error("Discord IPC READY timeout"));
			}, this.#readyTimeoutMs);
			this.#readyTimer.unref();

			socket.once("connect", () => {
				try {
					socket.write(encodeFrame(IPC_OP.HANDSHAKE, { v: 1, client_id: this.#applicationId }));
				} catch (err) {
					this.#readyReject?.(err instanceof Error ? err : new Error(String(err)));
				}
			});
			socket.on("data", (chunk: Buffer) => this.#onData(chunk));
			socket.on("error", (err) => {
				this.lastError = err.message;
				if (this.#readyReject) this.#readyReject(err);
				else this.#onSocketGone();
			});
			socket.on("close", () => {
				if (this.#readyReject) this.#readyReject(new Error("Discord IPC socket closed"));
				else this.#onSocketGone();
			});
		});
	}

	#onData(chunk: Buffer): void {
		this.#buffer = Buffer.concat([this.#buffer, chunk]);
		for (;;) {
			if (this.#buffer.length < 8) return;
			const op = this.#buffer.readUInt32LE(0);
			const len = this.#buffer.readUInt32LE(4);
			if (len > MAX_FRAME_BYTES) {
				this.lastError = `Discord IPC frame too large (${len} bytes)`;
				this.#socket?.destroy();
				return;
			}
			if (this.#buffer.length < 8 + len) return;
			const body = this.#buffer.subarray(8, 8 + len);
			this.#buffer = this.#buffer.subarray(8 + len);
			this.#onFrame(op, body);
			if (!this.#socket) return;
		}
	}

	#onFrame(op: number, body: Buffer): void {
		if (op === IPC_OP.PING) {
			// Echo the exact payload back as PONG.
			const header = Buffer.alloc(8);
			header.writeUInt32LE(IPC_OP.PONG, 0);
			header.writeUInt32LE(body.length, 4);
			try {
				this.#socket?.write(Buffer.concat([header, body]));
			} catch { /* socket going away */ }
			return;
		}
		if (op === IPC_OP.CLOSE) {
			let code: unknown;
			let message = "Discord closed the IPC connection";
			try {
				const parsed = JSON.parse(body.toString("utf8")) as { code?: unknown; message?: string };
				code = parsed.code;
				if (parsed.message) message = parsed.message;
			} catch { /* keep default */ }
			if (code === INVALID_ID_CLOSE_CODE) {
				this.#invalidId = true;
				this.status = "invalid-id";
				this.lastError = message;
				this.#readyReject?.(new Error(message));
			} else {
				this.lastError = message;
				if (this.#readyReject) this.#readyReject(new Error(message));
			}
			this.#socket?.destroy();
			return;
		}
		if (op === IPC_OP.FRAME) {
			let parsed: { cmd?: unknown; evt?: unknown } | null = null;
			try {
				parsed = JSON.parse(body.toString("utf8"));
			} catch { /* ignore */ }
			if (parsed && (parsed.cmd === "READY" || parsed.evt === "READY")) {
				this.#readyResolve?.();
			}
		}
	}

	#onSocketGone(): void {
		if (this.#stopped) return;
		const wasReady = this.status === "ready";
		this.connectedSince = null;
		if (this.#invalidId) {
			this.status = "invalid-id";
			return;
		}
		this.status = "disconnected";
		if (wasReady) this.#scheduleReconnect();
	}

	#scheduleReconnect(): void {
		if (this.#stopped || this.#invalidId || this.#reconnectTimer) return;
		const delay = this.#backoffDelays[Math.min(this.#backoffIndex, this.#backoffDelays.length - 1)] ?? 15_000;
		this.#backoffIndex = Math.min(this.#backoffIndex + 1, this.#backoffDelays.length - 1);
		this.#reconnectTimer = setTimeout(() => {
			this.#reconnectTimer = null;
			if (this.#stopped || this.#invalidId) return;
			this.connect().catch(() => undefined);
		}, delay);
		this.#reconnectTimer.unref();
	}

	#clearReconnect(): void {
		if (this.#reconnectTimer) clearTimeout(this.#reconnectTimer);
		this.#reconnectTimer = null;
	}

	#teardownSocket(): void {
		const s = this.#socket;
		this.#socket = null;
		this.#buffer = Buffer.alloc(0);
		try { s?.destroy(); } catch { /* ignore */ }
	}

	#pushActivity(activity: DiscordActivity | null): boolean {
		const socket = this.#socket;
		if (!socket || this.status !== "ready") return false;
		try {
			socket.write(encodeFrame(IPC_OP.FRAME, {
				cmd: "SET_ACTIVITY",
				args: { pid: process.pid, activity },
				nonce: randomUUID(),
			}));
			return true;
		} catch (err) {
			this.lastError = err instanceof Error ? err.message : String(err);
			return false;
		}
	}

	/** Set (or clear, with null) the Rich Presence activity. */
	setActivity(activity: DiscordActivity | null): boolean {
		this.#currentActivity = activity;
		if (this.status !== "ready") return false;
		return this.#pushActivity(activity);
	}

	/** Drop the socket and reconnect immediately (backoff reset). */
	async forceReconnect(): Promise<void> {
		this.#clearReconnect();
		this.#backoffIndex = 0;
		this.#invalidId = false;
		this.#teardownSocket();
		this.connectedSince = null;
		this.status = "disconnected";
		this.#stopped = false;
		await this.#connectAll().catch(() => undefined);
	}

	/** Clean stop: clear activity on Discord, end the socket, destroy after 1s. */
	async stop(): Promise<void> {
		this.#stopped = true;
		this.#clearReconnect();
		if (this.#readyTimer) clearTimeout(this.#readyTimer);
		this.#readyTimer = null;
		this.#readyReject?.(new Error("stopped"));
		const socket = this.#socket;
		this.#socket = null;
		if (socket && this.status === "ready") {
			try {
				socket.write(encodeFrame(IPC_OP.FRAME, {
					cmd: "SET_ACTIVITY",
					args: { pid: process.pid, activity: null },
					nonce: randomUUID(),
				}));
			} catch { /* ignore */ }
			try { socket.end(); } catch { /* ignore */ }
			const t = setTimeout(() => { try { socket.destroy(); } catch { /* ignore */ } }, 1000);
			t.unref();
		} else {
			try { socket?.destroy(); } catch { /* ignore */ }
		}
		this.status = "disabled";
		this.connectedSince = null;
		this.#currentActivity = null;
	}
}
