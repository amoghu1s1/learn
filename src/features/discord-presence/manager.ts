/**
 * Discord Rich Presence manager: window registry + event-driven pushes.
 *
 * Lifecycle discipline: NOTHING connects at import or inside
 * createHonoApp() — the manager only connects when startDiscordPresence()
 * runs (the real server entry). Unit tests mount the routes against an
 * unstarted manager and stay isolated from any real Discord socket.
 *
 * Push policy: 250ms debounce on reports/events, 60s graph-stat cache
 * (invalidated on activity-changed/chats-changed), 5s global send throttle,
 * and JSON dedupe of identical activities.
 */
import { subscribe } from "../../core/events.ts";
import { FACTORY_SETTINGS, type DiscordPresenceSettings } from "../../core/settings.ts";
import { stores } from "../../server/stores.ts";
import { isTurnRunning } from "../../server/turn-liveness.ts";
import { getDb } from "../../store/sqlite/index.ts";
import { getGraph } from "../../core/graph.ts";
import { DiscordIpcClient, type DiscordActivity, type DiscordIpcStatus } from "./ipc.ts";
import {
	buildActivity,
	resolveDiscordSettings,
	type ResolvedDiscordSettings,
} from "./activity.ts";

export const WINDOW_STALE_MS = 150_000;
export const MAX_WINDOWS = 32;
export const DEBOUNCE_MS = 250;
export const GRAPH_CACHE_MS = 60_000;
export const SEND_THROTTLE_MS = 5_000;

export interface WindowReport {
	windowId: string;
	seq: number;
	path: string;
	focused: boolean;
	idle: boolean;
	settingsOpen: boolean;
	closing?: boolean;
}

export interface WindowEntry extends WindowReport {
	receivedAt: number;
}

/** ≤32 windows, monotonic per-window seq, last-focused wins, stale 150s. */
export class WindowRegistry {
	readonly #windows = new Map<string, WindowEntry>();
	readonly #now: () => number;
	readonly #staleMs: number;
	readonly #max: number;

	constructor(now: () => number = () => Date.now(), opts?: { staleMs?: number; max?: number }) {
		this.#now = now;
		this.#staleMs = opts?.staleMs ?? WINDOW_STALE_MS;
		this.#max = opts?.max ?? MAX_WINDOWS;
	}

	get size(): number {
		this.prune();
		return this.#windows.size;
	}

	/** Returns true when the report was applied. Stale seqs are ignored. */
	upsert(report: WindowReport): boolean {
		const existing = this.#windows.get(report.windowId);
		if (existing && report.seq <= existing.seq) return false;
		if (report.closing) {
			this.#windows.delete(report.windowId);
			return true;
		}
		if (!existing && this.#windows.size >= this.#max) {
			// Evict the oldest-received window to make room.
			let oldestId: string | undefined;
			let oldestAt = Infinity;
			for (const [id, w] of this.#windows) {
				if (w.receivedAt < oldestAt) { oldestAt = w.receivedAt; oldestId = id; }
			}
			if (oldestId) this.#windows.delete(oldestId);
		}
		this.#windows.set(report.windowId, { ...report, receivedAt: this.#now() });
		return true;
	}

	remove(windowId: string): void {
		this.#windows.delete(windowId);
	}

	prune(): void {
		const now = this.#now();
		for (const [id, w] of this.#windows) {
			if (now - w.receivedAt > this.#staleMs) this.#windows.delete(id);
		}
	}

	/** Last-focused (highest seq among focused) wins; else the freshest. */
	active(): WindowEntry | null {
		this.prune();
		let bestFocused: WindowEntry | null = null;
		let bestAny: WindowEntry | null = null;
		for (const w of this.#windows.values()) {
			if (!bestAny || w.receivedAt > bestAny.receivedAt) bestAny = w;
			if (w.focused && (!bestFocused || w.seq > bestFocused.seq
				|| (w.seq === bestFocused.seq && w.receivedAt >= bestFocused.receivedAt))) bestFocused = w;
		}
		return bestFocused ?? bestAny;
	}
}

/**
 * Count real, live chains: premises present and every member node alive.
 * This is the same law the graph snapshot applies, so presence stats
 * agree with the chain table / minimal home instead of counting
 * singletons and dangling chains.
 */
export function countLiveChains(
	nodes: ReadonlyArray<Pick<{ id: string }, "id">>,
	chains: ReadonlyArray<Pick<{ premises: string[]; conclusion: string }, "premises" | "conclusion">>,
): number {
	const live = new Set(nodes.map((n) => n.id));
	return chains.filter(
		(chain) =>
			chain.premises.length > 0 &&
			live.has(chain.conclusion) &&
			chain.premises.every((premise) => live.has(premise)),
	).length;
}

export interface DiscordPresenceStatus {
	status: DiscordIpcStatus;
	activity: DiscordActivity | null;
	lastError: string | null;
	connectedSince: number | null;
}

export interface DiscordPresenceDeps {
	socketPaths?: string[];
	readSettings?: () => DiscordPresenceSettings | undefined;
	now?: () => number;
	/** Reconnect cadence forwarded to the IPC client (tests inject short delays). */
	backoffMs?: readonly number[];
}

/** Min gap between report-driven connect kicks while disconnected. */
export const CONNECT_KICK_MIN_MS = 1_000;

const PUSH_EVENTS = new Set(["turn-started", "turn-settled", "chats-changed", "record-changed", "compaction-changed", "activity-changed"]);

export class DiscordPresenceManager {
	readonly registry: WindowRegistry;
	#client: DiscordIpcClient | null = null;
	#started = false;
	#unsubscribe: (() => void) | null = null;
	#debounceTimer: ReturnType<typeof setTimeout> | null = null;
	#throttleTimer: ReturnType<typeof setTimeout> | null = null;
	#lastSentJson: string | undefined;
	#lastSentAt = 0;
	#currentActivity: DiscordActivity | null = null;
	#graphCache: { at: number; ideas: number; connections: number } | null = null;
	#lastConnectKickAt = 0;
	readonly #deps: DiscordPresenceDeps;
	readonly #now: () => number;

	constructor(deps: DiscordPresenceDeps = {}) {
		this.#deps = deps;
		this.#now = deps.now ?? (() => Date.now());
		this.registry = new WindowRegistry(this.#now);
	}

	get started(): boolean {
		return this.#started;
	}

	#settings(): ResolvedDiscordSettings {
		const raw = this.#deps.readSettings
			? this.#deps.readSettings()
			: stores.settingsStore.readSettings()?.discord;
		return resolveDiscordSettings(raw, FACTORY_SETTINGS.discord);
	}

	#ensureClient(settings: ResolvedDiscordSettings): DiscordIpcClient {
		if (!this.#client || this.#client.applicationId !== settings.applicationId) {
			const old = this.#client;
			this.#client = new DiscordIpcClient({
				applicationId: settings.applicationId,
				socketPaths: this.#deps.socketPaths,
				backoffMs: this.#deps.backoffMs,
				// Flush the current activity the moment Discord becomes ready,
				// without waiting for the next report/event.
				onReady: () => {
					this.#lastSentJson = undefined;
					this.pushNow(true);
				},
			});
			if (old) void old.stop().catch(() => undefined);
			this.#lastConnectKickAt = this.#now();
			void this.#client.connect().catch(() => undefined);
		}
		return this.#client;
	}

	async start(): Promise<void> {
		if (this.#started) return;
		this.#started = true;
		this.#unsubscribe = subscribe((event) => {
			if (!PUSH_EVENTS.has(event.type)) return;
			if (event.type === "activity-changed" || event.type === "chats-changed") {
				this.#graphCache = null;
			}
			this.schedulePush();
		});
		const settings = this.#settings();
		if (settings.enabled) {
			this.#ensureClient(settings);
			this.schedulePush();
		}
	}

	async stop(): Promise<void> {
		this.#started = false;
		this.#unsubscribe?.();
		this.#unsubscribe = null;
		if (this.#debounceTimer) clearTimeout(this.#debounceTimer);
		this.#debounceTimer = null;
		if (this.#throttleTimer) clearTimeout(this.#throttleTimer);
		this.#throttleTimer = null;
		const client = this.#client;
		this.#client = null;
		this.#lastSentJson = undefined;
		this.#currentActivity = null;
		if (client) await client.stop().catch(() => undefined);
	}

	/** A discord settings write landed: disconnect if disabled, reconnect
	 *  if the application id changed, otherwise re-push immediately. */
	async applySettings(): Promise<void> {
		if (!this.#started) return;
		const settings = this.#settings();
		if (!settings.enabled) {
			const client = this.#client;
			this.#client = null;
			this.#lastSentJson = undefined;
			this.#currentActivity = null;
			if (client) await client.stop().catch(() => undefined);
			return;
		}
		if (!this.#client || this.#client.applicationId !== settings.applicationId) {
			this.#lastSentJson = undefined;
			this.#ensureClient(settings);
			this.pushNow(true);
			return;
		}
		this.pushNow(true);
	}

	report(report: WindowReport): boolean {
		const applied = this.registry.upsert(report);
		if (applied) {
			this.#kickConnectIfDisconnected();
			this.schedulePush();
		}
		return applied;
	}

	/** A live window report while disconnected kicks a connect attempt
	 *  right away (rate-limited) instead of waiting out the backoff —
	 *  this is what makes Discord opening later just work. */
	#kickConnectIfDisconnected(): void {
		const settings = this.#settings();
		if (!this.#started || !settings.enabled) return;
		const client = this.#client ?? this.#ensureClient(settings);
		if (client.status !== "disconnected") return;
		const now = this.#now();
		if (now - this.#lastConnectKickAt < CONNECT_KICK_MIN_MS) return;
		this.#lastConnectKickAt = now;
		void client.connect().catch(() => undefined);
	}

	schedulePush(): void {
		if (this.#debounceTimer) return;
		this.#debounceTimer = setTimeout(() => {
			this.#debounceTimer = null;
			this.pushNow(false);
		}, DEBOUNCE_MS);
		this.#debounceTimer.unref();
	}

	pushNow(force: boolean): void {
		const settings = this.#settings();
		if (!settings.enabled) {
			this.#currentActivity = null;
			return;
		}
		const active = this.registry.active();
		const activity = active ? this.#buildFor(active, settings) : null;
		// Away (no fresh window) clears Discord activity.
		this.#currentActivity = activity;
		const json = JSON.stringify(activity);
		if (json === this.#lastSentJson) return;
		const now = this.#now();
		if (!force && this.#lastSentAt > 0 && now - this.#lastSentAt < SEND_THROTTLE_MS) {
			if (!this.#throttleTimer) {
				const wait = SEND_THROTTLE_MS - (now - this.#lastSentAt);
				this.#throttleTimer = setTimeout(() => {
					this.#throttleTimer = null;
					this.pushNow(false);
				}, wait);
				this.#throttleTimer.unref();
			}
			return;
		}
		const client = this.#ensureClient(settings);
		client.setActivity(activity);
		this.#lastSentJson = json;
		this.#lastSentAt = now;
	}

	#graphStats(): { ideas: number; connections: number } {
		const now = this.#now();
		if (this.#graphCache && now - this.#graphCache.at < GRAPH_CACHE_MS) {
			return this.#graphCache;
		}
		try {
			const g = getGraph(stores.graphStore);
			this.#graphCache = { at: now, ideas: g.nodes.length, connections: countLiveChains(g.nodes, g.chains) };
		} catch {
			this.#graphCache = { at: now, ideas: 0, connections: 0 };
		}
		return this.#graphCache;
	}

	#pathInfo(pathId: string): { title: string | null; consolidated: number; total: number } | null {
		try {
			const db = getDb();
			const row = db.prepare("SELECT title FROM learning_paths WHERE id = ?").get(pathId) as { title?: string } | undefined;
			const counts = db.prepare(
				"SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN status = 'consolidated' THEN 1 ELSE 0 END), 0) AS consolidated FROM learning_path_nodes WHERE path_id = ?",
			).get(pathId) as { total?: number; consolidated?: number } | undefined;
			return {
				title: row?.title ?? null,
				consolidated: Number(counts?.consolidated ?? 0),
				total: Number(counts?.total ?? 0),
			};
		} catch {
			return null;
		}
	}

	#readingTitle(readingId: string): string | null {
		try {
			const row = getDb().prepare("SELECT title FROM readings WHERE id = ?").get(readingId) as { title?: string } | undefined;
			return row?.title ?? null;
		} catch {
			return null;
		}
	}

	#buildFor(win: WindowEntry, settings: ResolvedDiscordSettings): DiscordActivity | null {
		let chat: Parameters<typeof buildActivity>[0]["chat"] = null;
		let pathInfo: Parameters<typeof buildActivity>[0]["pathInfo"] = null;
		let readingTitle: string | null = null;

		const chatMatch = /^\/chat\/([^/]+)$/.exec(win.path);
		if (chatMatch && chatMatch[1] !== "new") {
			try {
				const summary = stores.chatStore.listChats().find((c) => c.id === chatMatch[1]);
				if (summary) {
					chat = {
						title: summary.title,
						kind: summary.kind,
						phase: summary.phase,
						messageCount: summary.messageCount,
						pendingProblem: summary.pendingProblem,
						turnRunning: isTurnRunning(summary.id),
					};
				}
			} catch { /* metadata is best-effort */ }
		}
		const pathMatch = /^\/paths\/([^/]+)$/.exec(win.path);
		if (pathMatch?.[1]) pathInfo = this.#pathInfo(pathMatch[1]);
		const readingMatch = /^\/readings\/([^/]+)$/.exec(win.path);
		if (readingMatch?.[1]) readingTitle = this.#readingTitle(readingMatch[1]);

		return buildActivity({
			path: win.path,
			focused: win.focused,
			idle: win.idle,
			settingsOpen: win.settingsOpen,
			chat,
			pathInfo,
			readingTitle,
			graphStats: this.#graphStats(),
			startedAt: this.#client?.connectedSince ?? win.receivedAt,
			settings,
		});
	}

	getStatus(): DiscordPresenceStatus {
		const settings = this.#settings();
		const status: DiscordIpcStatus = this.#client
			? this.#client.status
			: settings.enabled ? "disconnected" : "disabled";
		return {
			status,
			activity: this.#currentActivity,
			lastError: this.#client?.lastError ?? null,
			connectedSince: this.#client?.connectedSince ?? null,
		};
	}

	async reconnect(): Promise<DiscordIpcStatus> {
		const settings = this.#settings();
		if (!settings.enabled) return "disabled";
		const client = this.#ensureClient(settings);
		await client.forceReconnect().catch(() => undefined);
		this.#lastSentJson = undefined;
		this.pushNow(true);
		return this.#client?.status ?? "disconnected";
	}
}

// ─── Process singleton (created lazily; connecting is start()'s job) ─────────

let singleton: DiscordPresenceManager | null = null;

export function getDiscordPresenceManager(): DiscordPresenceManager {
	singleton ??= new DiscordPresenceManager();
	return singleton;
}

export async function startDiscordPresence(): Promise<void> {
	await getDiscordPresenceManager().start();
}

export async function stopDiscordPresence(): Promise<void> {
	if (!singleton) return;
	await singleton.stop();
}

export async function onDiscordSettingsUpdated(): Promise<void> {
	if (!singleton?.started) return;
	await singleton.applySettings();
}
