/**
 * Discord Rich Presence backend tests: IPC wire protocol against a mock
 * Unix-socket Discord, the pure activity builder for every Learn route,
 * the window registry, and discord settings-body validation.
 * No timers are left ref'd — every client timer is unref'd by design.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createServer, type Server, type Socket } from "node:net";
import { unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";

import {
	DiscordIpcClient,
	IPC_OP,
	type DiscordActivity,
} from "../src/features/discord-presence/ipc.ts";
import {
	buildActivity,
	cleanPresenceTitle,
	fitText,
	type ResolvedDiscordSettings,
} from "../src/features/discord-presence/activity.ts";
import { WindowRegistry, DiscordPresenceManager, countLiveChains } from "../src/features/discord-presence/manager.ts";
import { graphSessionIndex } from "../src/core/graph.ts";
import { createDiscordPresenceRoutes } from "../src/features/discord-presence/routes.ts";
import { parseDiscordSettingsBody } from "../src/server/settings-body.ts";

function encode(op: number, payload: unknown): Buffer {
	const body = Buffer.from(JSON.stringify(payload), "utf8");
	const header = Buffer.alloc(8);
	header.writeUInt32LE(op, 0);
	header.writeUInt32LE(body.length, 4);
	return Buffer.concat([header, body]);
}

interface ReceivedFrame { op: number; payload: Record<string, unknown> }

/** A minimal mock Discord IPC server on a real Unix socket. */
class MockDiscord {
	readonly socketPath: string;
	readonly frames: ReceivedFrame[] = [];
	#server: Server;
	#socket: Socket | null = null;
	#buffer = Buffer.alloc(0);
	#waiters: Array<{ pred: (f: ReceivedFrame) => boolean; resolve: (f: ReceivedFrame) => void }> = [];

	constructor() {
		this.socketPath = path.join(tmpdir(), `lh-discord-test-${process.pid}-${randomUUID().slice(0, 8)}.sock`);
		this.#server = createServer((socket) => {
			this.#socket = socket;
			socket.on("data", (chunk: Buffer) => this.#onData(chunk));
		});
	}

	async listen(): Promise<void> {
		await new Promise<void>((resolve) => this.#server.listen(this.socketPath, resolve));
	}

	#onData(chunk: Buffer): void {
		this.#buffer = Buffer.concat([this.#buffer, chunk]);
		for (;;) {
			if (this.#buffer.length < 8) return;
			const op = this.#buffer.readUInt32LE(0);
			const len = this.#buffer.readUInt32LE(4);
			if (this.#buffer.length < 8 + len) return;
			const body = this.#buffer.subarray(8, 8 + len);
			this.#buffer = this.#buffer.subarray(8 + len);
			let payload: Record<string, unknown> = {};
			try { payload = JSON.parse(body.toString("utf8")); } catch { /* raw */ }
			const frame: ReceivedFrame = { op, payload };
			this.frames.push(frame);
			this.#waiters = this.#waiters.filter((w) => {
				if (w.pred(frame)) { w.resolve(frame); return false; }
				return true;
			});
			if (op === IPC_OP.HANDSHAKE) {
				this.#socket?.write(encode(IPC_OP.FRAME, { cmd: "READY", evt: "READY", data: { user: { id: "1" } } }));
			}
		}
	}

	send(op: number, payload: unknown): void {
		this.#socket?.write(encode(op, payload));
	}

	waitFor(pred: (f: ReceivedFrame) => boolean): Promise<ReceivedFrame> {
		const hit = this.frames.find(pred);
		if (hit) return Promise.resolve(hit);
		return new Promise((resolve) => this.#waiters.push({ pred, resolve }));
	}

	async close(): Promise<void> {
		try { this.#socket?.destroy(); } catch { /* ignore */ }
		await new Promise<void>((resolve) => this.#server.close(() => resolve()));
		try { unlinkSync(this.socketPath); } catch { /* already gone */ }
	}
}

const baseSettings: ResolvedDiscordSettings = {
	enabled: true,
	applicationId: "1588382183138005135",
	showTitle: true,
	showPhase: true,
	showStats: true,
	showTime: true,
};

describe("DiscordIpcClient (mock socket server)", () => {
	it("handshake → READY → SET_ACTIVITY → PING/PONG → close 4000 → invalid-id", async () => {
		const mock = new MockDiscord();
		await mock.listen();
		const client = new DiscordIpcClient({ applicationId: "1588382183138005135", socketPaths: [mock.socketPath] });
		try {
			await client.connect();
			assert.equal(client.status, "ready");
			assert.ok(client.connectedSince);

			const handshake = mock.frames.find((f) => f.op === IPC_OP.HANDSHAKE);
			assert.deepEqual(handshake?.payload, { v: 1, client_id: "1588382183138005135" });

			const activity: DiscordActivity = { details: "Learning: Algebra", assets: { large_image: "logo", large_text: "Learn" } };
			assert.equal(client.setActivity(activity), true);
			const setFrame = await mock.waitFor((f) => f.op === IPC_OP.FRAME && f.payload.cmd === "SET_ACTIVITY");
			const args = setFrame.payload.args as { pid: number; activity: DiscordActivity };
			assert.equal(args.pid, process.pid);
			assert.deepEqual(args.activity, activity);
			assert.equal(typeof setFrame.payload.nonce, "string");

			// PING → PONG echo
			const pingPayload = { nonce: "ping-1" };
			mock.send(IPC_OP.PING, pingPayload);
			const pong = await mock.waitFor((f) => f.op === IPC_OP.PONG);
			assert.deepEqual(pong.payload, pingPayload);

			// Close code 4000 → invalid-id
			mock.send(IPC_OP.CLOSE, { code: 4000, message: "Invalid Client ID" });
			await new Promise((r) => setTimeout(r, 50));
			assert.equal(client.status, "invalid-id");
			assert.match(client.lastError ?? "", /Invalid Client ID/);
		} finally {
			await client.stop().catch(() => undefined);
			await mock.close();
		}
	});

	it("clean stop sends SET_ACTIVITY with activity: null", async () => {
		const mock = new MockDiscord();
		await mock.listen();
		const client = new DiscordIpcClient({ applicationId: "1588382183138005135", socketPaths: [mock.socketPath] });
		try {
			await client.connect();
			client.setActivity({ details: "Exploring knowledge graph" });
			await mock.waitFor((f) => f.op === IPC_OP.FRAME && f.payload.cmd === "SET_ACTIVITY");
			const before = mock.frames.length;
			await client.stop();
			assert.equal(client.status, "disabled");
			const nullFrame = await mock.waitFor(
				(f) => mock.frames.indexOf(f) >= before && f.op === IPC_OP.FRAME && f.payload.cmd === "SET_ACTIVITY",
			).catch(() => null);
			// Frames are recorded in order; the null-clear is the last SET_ACTIVITY.
			const clears = mock.frames.filter(
				(f) => f.op === IPC_OP.FRAME && f.payload.cmd === "SET_ACTIVITY"
					&& (f.payload.args as { activity?: unknown })?.activity === null,
			);
			assert.ok(nullFrame || clears.length > 0, "stop() sent activity: null");
			assert.ok(clears.length >= 1);
		} finally {
			await client.stop().catch(() => undefined);
			await mock.close();
		}
	});
});

describe("fitText", () => {
	it("collapses whitespace and drops sub-2-unit results", () => {
		assert.equal(fitText("  hello \n\t world  "), "hello world");
		assert.equal(fitText("x"), "");
		assert.equal(fitText(""), "");
		assert.equal(fitText(null), "");
	});

	it("truncates grapheme-safely within 128 UTF-16 units", () => {
		const long = "🧑‍🏫".repeat(100) + " tail";
		const fitted = fitText(long);
		assert.ok(fitted.length <= 128);
		assert.ok(fitted.endsWith("…"));
		assert.ok(fitted.isWellFormed(), "no lone surrogates / split clusters");
	});
});

describe("cleanPresenceTitle", () => {
	it("strips duplicate prefixes repeatably, case-insensitively", () => {
		assert.equal(cleanPresenceTitle("Practice: How a C Program Compiles and Runs"), "How a C Program Compiles and Runs");
		assert.equal(cleanPresenceTitle("practicing:  Practice:   Fractions"), "Fractions");
		assert.equal(cleanPresenceTitle("Teach: Teaching: Algebra Basics"), "Algebra Basics");
		assert.equal(cleanPresenceTitle("Learning Path: Calculus Path"), "Calculus Path");
		assert.equal(cleanPresenceTitle("  Reading:\n Fourier   Notes "), "Fourier Notes");
		assert.equal(cleanPresenceTitle("Architect: System Design"), "System Design");
		assert.equal(cleanPresenceTitle("Practice:"), "");
		assert.equal(cleanPresenceTitle(""), "");
	});

	it("shortens long subtitles and trailing parentheticals past 36 chars", () => {
		assert.equal(cleanPresenceTitle("Modern C: Programming Fundamentals & Memory Management"), "Modern C");
		assert.equal(
			cleanPresenceTitle("Declarations vs. Definitions vs. Statements (and Object, Type, Value, Identifier)"),
			"Declarations vs. Definitions vs. Statements",
		);
		assert.equal(cleanPresenceTitle("Teach: Declarations vs. Definitions vs. Statements (and Object, Type, Value, Identifier)"), "Declarations vs. Definitions vs. Statements");
		assert.equal(cleanPresenceTitle("Pointers in Depth — A Long Subtitle Goes On And On"), "Pointers in Depth");
		// Short titles keep their parenthetical / subtitle.
		assert.equal(cleanPresenceTitle("Algebra (Basics)"), "Algebra (Basics)");
		assert.equal(cleanPresenceTitle("Modern C: Basics"), "Modern C: Basics");
	});
});

describe("buildActivity", () => {
	it("teach chat: title, phase, message count", () => {
		const a = buildActivity({
			path: "/chat/abc", settings: baseSettings,
			chat: { title: "Algebra Basics", kind: "teach", phase: "probe", messageCount: 12 },
		});
		assert.equal(a?.details, "Algebra Basics");
		assert.equal(a?.state, "Lesson · Probing · 12 messages");
		assert.equal(a?.assets?.large_image, "logo");
		assert.equal(a?.assets?.large_text, "Learn");
		assert.equal(a?.assets?.small_image, "teach");
		assert.equal(a?.assets?.small_text, "Lesson");
		assert.equal(a?.buttons, undefined);
	});

	it("teach chat privatizes the title when showTitle is false", () => {
		const a = buildActivity({
			path: "/chat/abc", settings: { ...baseSettings, showTitle: false },
			chat: { title: "Secret Lesson", kind: "teach", phase: "teach", messageCount: 3 },
		});
		assert.equal(a?.details, "Private lesson");
		assert.equal(a?.state, "Lesson · Mid-lesson · 3 messages");
	});

	it("teach chat honors showPhase/showStats toggles", () => {
		const a = buildActivity({
			path: "/chat/abc", settings: { ...baseSettings, showPhase: false, showStats: false },
			chat: { title: "Algebra", kind: "teach", phase: "plan", messageCount: 9 },
		});
		assert.equal(a?.state, undefined);
	});

	it("clean details + mode state: duplicate prefixes and private fallbacks", () => {
		const dup = buildActivity({
			path: "/chat/p1", settings: baseSettings,
			chat: { title: "Practice: How a C Program Compiles and Runs", kind: "practice", pendingProblem: true },
		});
		assert.equal(dup?.details, "How a C Program Compiles and Runs");
		assert.equal(dup?.state, "Practice · Solving a problem");

		const teachDup = buildActivity({
			path: "/chat/abc", settings: baseSettings,
			chat: { title: "Teach: Declarations vs. Definitions vs. Statements (and Object, Type, Value, Identifier)", kind: "teach", phase: "teach" },
		});
		assert.equal(teachDup?.details, "Declarations vs. Definitions vs. Statements");
		assert.equal(teachDup?.state, "Lesson · Mid-lesson");

		const hidden = { ...baseSettings, showTitle: false };
		assert.equal(buildActivity({ path: "/chat/p1", settings: hidden, chat: { title: "X", kind: "practice" } })?.details, "Private practice");
		assert.equal(buildActivity({ path: "/paths/p1", settings: hidden, pathInfo: { title: "X", consolidated: 2, total: 42 } })?.details, "Private path");
		assert.equal(buildActivity({ path: "/paths/p1", settings: hidden, pathInfo: { title: "X", consolidated: 2, total: 42 } })?.state, "Learning Path · 2/42 nodes");
		assert.equal(buildActivity({ path: "/readings/r1", settings: hidden, readingTitle: "X" })?.details, "Private reading");
		assert.equal(buildActivity({ path: "/readings/r1", settings: hidden, readingTitle: "X" })?.state, "Reading");
		assert.equal(buildActivity({ path: "/chat/abc", settings: baseSettings, chat: { title: "", kind: "teach" } })?.details, "Private lesson");
		// showPhase off drops the mode label from state.
		assert.equal(buildActivity({ path: "/readings/r1", settings: { ...baseSettings, showPhase: false }, readingTitle: "Fourier Notes" })?.state, undefined);
		assert.equal(buildActivity({ path: "/paths/p1", settings: { ...baseSettings, showPhase: false }, pathInfo: { title: "Calculus Path", consolidated: 3, total: 10 } })?.state, "3/10 nodes");
	});

	it("practice chat: pending problem and mid-practice states", () => {
		const solving = buildActivity({
			path: "/chat/p1", settings: baseSettings,
			chat: { title: "Fractions", kind: "practice", pendingProblem: true, messageCount: 4 },
		});
		assert.equal(solving?.details, "Fractions");
		assert.equal(solving?.state, "Practice · Solving a problem");
		assert.equal(solving?.assets?.small_image, "practice");
		assert.equal(solving?.assets?.small_text, "Practice");

		const mid = buildActivity({
			path: "/chat/p1", settings: baseSettings,
			chat: { title: "Fractions", kind: "practice", messageCount: 7 },
		});
		assert.equal(mid?.state, "Practice · Mid-practice · 7 messages");
	});

	it("learning paths: detail, list, and node counts", () => {
		const detail = buildActivity({
			path: "/paths/path1", settings: baseSettings,
			pathInfo: { title: "Calculus Path", consolidated: 3, total: 10 },
		});
		assert.equal(detail?.details, "Calculus Path");
		assert.equal(detail?.state, "Learning Path · 3/10 nodes");
		assert.equal(detail?.assets?.small_text, "Learning Path");

		const list = buildActivity({ path: "/paths", settings: baseSettings });
		assert.equal(list?.details, "Designing a learning path");
		assert.equal(list?.assets?.small_text, "Learning Paths");
	});

	it("readings: detail and list", () => {
		const detail = buildActivity({ path: "/readings/r1", settings: baseSettings, readingTitle: "Fourier Notes" });
		assert.equal(detail?.details, "Fourier Notes");
		assert.equal(detail?.state, "Reading");
		assert.equal(detail?.assets?.small_text, "Reading");

		const list = buildActivity({ path: "/readings", settings: baseSettings });
		assert.equal(list?.details, "Browsing readings");
		assert.equal(list?.assets?.small_text, "Readings");
	});

	it("mistakes, home stats, new session, settings, idle, away", () => {
		assert.equal(buildActivity({ path: "/mistakes", settings: baseSettings })?.details, "Reviewing mistakes");
		assert.equal(buildActivity({ path: "/mistakes", settings: baseSettings })?.assets?.small_text, "Mistakes");

		const home = buildActivity({ path: "/", settings: baseSettings, graphStats: { ideas: 42, connections: 17 } });
		assert.equal(home?.details, "Exploring knowledge graph");
		assert.equal(home?.state, "42 ideas · 17 connections");
		assert.equal(home?.assets?.small_text, "Knowledge Graph");

		const homeNoStats = buildActivity({
			path: "/", settings: { ...baseSettings, showStats: false },
			graphStats: { ideas: 42, connections: 17 },
		});
		assert.equal(homeNoStats?.state, undefined);

		assert.equal(buildActivity({ path: "/chat/new", settings: baseSettings })?.details, "Starting a new session");
		assert.equal(buildActivity({ path: "/chat/new", settings: baseSettings })?.assets?.small_text, "New Session");

		const settings = buildActivity({ path: "/chat/abc", settings: baseSettings, settingsOpen: true });
		assert.equal(settings?.details, "Tweaking settings");
		assert.equal(settings?.assets?.small_text, "Settings");
		// Regression: Discord ignores flat top-level large_image/small_image
		// (shows "?" placeholder); assets must nest under `assets`.
		assert.deepEqual(settings?.assets, {
			large_image: "logo", large_text: "Learn", small_image: "graph", small_text: "Settings",
		});
		assert.equal((settings as unknown as Record<string, unknown>).large_image, undefined);
		assert.equal((settings as unknown as Record<string, unknown>).small_image, undefined);

		const idle = buildActivity({ path: "/", settings: baseSettings, idle: true });
		assert.equal(idle?.details, "Taking a break");
		assert.equal(idle?.assets?.small_image, "idle");

		assert.equal(buildActivity({ path: "/", settings: baseSettings, away: true }), null);
	});

	it("showTime adds timestamps.start; off omits them", () => {
		const start = 1_700_000_000_000;
		const withTime = buildActivity({ path: "/", settings: baseSettings, startedAt: start });
		assert.deepEqual(withTime?.timestamps, { start });
		const without = buildActivity({ path: "/", settings: { ...baseSettings, showTime: false }, startedAt: start });
		assert.equal(without?.timestamps, undefined);
	});
});

describe("WindowRegistry", () => {
	it("last-focused wins and stale seqs are ignored", () => {
		let now = 1_000_000;
		const reg = new WindowRegistry(() => now);
		reg.upsert({ windowId: "a", seq: 1, path: "/", focused: true, idle: false, settingsOpen: false });
		reg.upsert({ windowId: "b", seq: 1, path: "/paths", focused: true, idle: false, settingsOpen: false });
		assert.equal(reg.active()?.windowId, "b");
		// Older seq for b is ignored; a newer seq for a makes a win.
		assert.equal(reg.upsert({ windowId: "b", seq: 1, path: "/readings", focused: true, idle: false, settingsOpen: false }), false);
		assert.equal(reg.active()?.path, "/paths");
		reg.upsert({ windowId: "a", seq: 2, path: "/mistakes", focused: true, idle: false, settingsOpen: false });
		assert.equal(reg.active()?.windowId, "a");
		now += 1;
	});

	it("staleness: windows go away after 150s without a fresh report", () => {
		let now = 5_000_000;
		const reg = new WindowRegistry(() => now);
		reg.upsert({ windowId: "a", seq: 1, path: "/", focused: true, idle: false, settingsOpen: false });
		now += 149_000;
		assert.equal(reg.active()?.windowId, "a");
		now += 2_000;
		assert.equal(reg.active(), null);
	});

	it("closing removes the window cleanly", () => {
		const reg = new WindowRegistry(() => 1_000);
		reg.upsert({ windowId: "a", seq: 1, path: "/", focused: true, idle: false, settingsOpen: false });
		reg.upsert({ windowId: "b", seq: 1, path: "/paths", focused: false, idle: false, settingsOpen: false });
		reg.upsert({ windowId: "a", seq: 2, path: "/", focused: true, idle: false, settingsOpen: false, closing: true });
		assert.equal(reg.size, 1);
		assert.equal(reg.active()?.windowId, "b");
	});

	it("caps at 32 windows, evicting the oldest", () => {
		let t = 0;
		const reg = new WindowRegistry(() => ++t);
		for (let i = 0; i < 40; i++) {
			reg.upsert({ windowId: `w${i}`, seq: 1, path: "/", focused: false, idle: false, settingsOpen: false });
		}
		assert.equal(reg.size, 32);
	});
});

describe("live chain counts + deleted birth-chats", () => {
	it("countLiveChains counts only real chains with every member alive", () => {
		const nodes = [{ id: "a" }, { id: "b" }, { id: "c" }];
		const chains = [
			{ premises: ["a"], conclusion: "b" }, // real + live
			{ premises: ["a", "c"], conclusion: "b" }, // real + live
			{ premises: [], conclusion: "c" }, // singleton — not a chain
			{ premises: ["missing"], conclusion: "b" }, // dangling premise
			{ premises: ["a"], conclusion: "missing" }, // dangling conclusion
		];
		assert.equal(countLiveChains(nodes, chains), 2);
		assert.equal(countLiveChains([], chains), 0);
	});

	it("graphSessionIndex never falls through to a raw-id file entry for a deleted birth-chat", () => {
		const node = (id: string, chatId: string) => ({
			id,
			name: id,
			statement: id,
			aliases: [],
			createdAt: "2026-12-30T00:00:00.000Z",
			provenance: [{ chatId, messageId: "m1" }],
		});
		const deps = {
			chatStore: {
				listChats: () => [
					{ id: "chat_alive", title: "Alive Chat", createdAt: "2026-12-30T00:00:00.000Z", updatedAt: "2026-12-30T00:00:00.000Z" },
				],
			},
			graphStore: {
				readNodes: () => [node("n_alive", "chat_alive"), node("n_gone", "chat_deleted"), node("n_file", "src_notes")],
				readChains: () => [],
				readSources: () => [{ id: "src_notes", filePath: "/notes/imported.md", importedAt: "2026-12-30T00:00:00.000Z" }],
			},
		} as unknown as Parameters<typeof graphSessionIndex>[0];

		const entries = graphSessionIndex(deps);
		assert.deepEqual(entries.map((e) => e.id).sort(), ["chat_alive", "src_notes"]);
		assert.equal(entries.some((e) => e.id === "chat_deleted"), false);
		assert.equal(entries.find((e) => e.id === "src_notes")?.kind, "file");
		assert.equal(entries.find((e) => e.id === "chat_alive")?.kind, "chat");
	});
});

describe("parseDiscordSettingsBody", () => {
	it("accepts valid 17–20 digit application ids and booleans", () => {
		assert.deepEqual(parseDiscordSettingsBody({ enabled: false }), { ok: true, settings: { enabled: false } });
		assert.ok(parseDiscordSettingsBody({ applicationId: "12345678901234567" }).ok); // 17
		assert.ok(parseDiscordSettingsBody({ applicationId: "12345678901234567890" }).ok); // 20
		assert.deepEqual(
			parseDiscordSettingsBody({ enabled: true, applicationId: "1588382183138005135", showTitle: false, showPhase: true, showStats: false, showTime: true }),
			{ ok: true, settings: { enabled: true, applicationId: "1588382183138005135", showTitle: false, showPhase: true, showStats: false, showTime: true } },
		);
		assert.deepEqual(parseDiscordSettingsBody({}), { ok: true, settings: {} });
	});

	it("rejects invalid application ids and non-boolean toggles", () => {
		for (const id of ["1234567890123456", "123456789012345678901", "abc", "12345abc901234567890", "", 1588382183138005135, null]) {
			assert.equal(parseDiscordSettingsBody({ applicationId: id }).ok, false, String(id));
		}
		for (const key of ["enabled", "showTitle", "showPhase", "showStats", "showTime"]) {
			assert.equal(parseDiscordSettingsBody({ [key]: "yes" }).ok, false, key);
		}
		assert.equal(parseDiscordSettingsBody("nope").ok, false);
	});
});

describe("discord-presence routes (unstarted manager stays isolated)", () => {
	it("GET /status is no-store; POST /report validates and accepts", async () => {
		const manager = new DiscordPresenceManager({
			readSettings: () => ({ enabled: false }),
		});
		const app = createDiscordPresenceRoutes(manager);

		const status = await app.request("/status");
		assert.equal(status.status, 200);
		assert.equal(status.headers.get("cache-control"), "no-store");
		const body = await status.json() as { status: string; activity: unknown; lastError: unknown; connectedSince: unknown };
		assert.equal(body.status, "disabled");
		assert.equal(body.activity, null);

		const bad = await app.request("/report", {
			method: "POST", headers: { "content-type": "application/json" },
			body: JSON.stringify({ windowId: "w1" }),
		});
		assert.equal(bad.status, 400);

		for (const seq of [-1, 1.5, "1"]) {
			const badSeq = await app.request("/report", {
				method: "POST", headers: { "content-type": "application/json" },
				body: JSON.stringify({ windowId: "w1", seq, path: "/", focused: true, idle: false, settingsOpen: false }),
			});
			assert.equal(badSeq.status, 400, `seq=${String(seq)}`);
		}
		const zeroSeq = await app.request("/report", {
			method: "POST", headers: { "content-type": "application/json" },
			body: JSON.stringify({ windowId: "w1", seq: 0, path: "/", focused: true, idle: false, settingsOpen: false }),
		});
		assert.equal(zeroSeq.status, 200, "seq=0 is valid");

		const ok = await app.request("/report", {
			method: "POST", headers: { "content-type": "application/json" },
			body: JSON.stringify({ windowId: "w1", seq: 1, path: "/", focused: true, idle: false, settingsOpen: false }),
		});
		assert.equal(ok.status, 200);
		assert.deepEqual(await ok.json(), { ok: true });
		assert.equal(manager.registry.active()?.windowId, "w1");
		await manager.stop();
	});
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitForStatus(
	manager: DiscordPresenceManager,
	want: string,
	timeoutMs = 5_000,
): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (manager.getStatus().status === want) return;
		await sleep(25);
	}
	assert.fail(`status never became ${want} (last: ${manager.getStatus().status}, err: ${manager.getStatus().lastError})`);
}

function enabledManager(socketPath: string, backoffMs: readonly number[]): DiscordPresenceManager {
	return new DiscordPresenceManager({
		socketPaths: [socketPath],
		backoffMs,
		readSettings: () => ({ enabled: true, applicationId: "1588382183138005135" }),
	});
}

const homeReport = (seq: number) => ({
	windowId: "w-tab", seq, path: "/", focused: true, idle: false, settingsOpen: false,
});

describe("auto-connect / auto-reconnect (no manual reconnect)", () => {
	it("IPC: retries on its own when Discord appears later and flushes the stored activity on READY", async () => {
		const mock = new MockDiscord();
		const client = new DiscordIpcClient({
			applicationId: "1588382183138005135",
			socketPaths: [mock.socketPath],
			backoffMs: [50, 50],
		});
		try {
			// Discord not listening yet: first attempt fails, retry is scheduled.
			await client.connect().catch(() => undefined);
			assert.equal(client.status, "disconnected");
			client.setActivity({ details: "Exploring knowledge graph" });

			await mock.listen();
			// No further connect() call — the scheduled retry must find Discord.
			const frame = await mock.waitFor(
				(f) => f.op === IPC_OP.FRAME && f.payload.cmd === "SET_ACTIVITY",
			);
			const args = frame.payload.args as { activity?: DiscordActivity };
			assert.equal(args.activity?.details, "Exploring knowledge graph");
			assert.equal(client.status, "ready");
		} finally {
			await client.stop().catch(() => undefined);
			await mock.close().catch(() => undefined);
		}
	});

	it("manager: start() connects on its own and pushes current activity as soon as READY lands", async () => {
		const mock = new MockDiscord();
		await mock.listen();
		const manager = enabledManager(mock.socketPath, [50, 50]);
		try {
			manager.report(homeReport(1));
			await manager.start(); // no reconnect() call anywhere below
			await waitForStatus(manager, "ready");
			const frame = await mock.waitFor(
				(f) => f.op === IPC_OP.FRAME && f.payload.cmd === "SET_ACTIVITY"
					&& (f.payload.args as { activity?: { details?: string } })?.activity?.details === "Exploring knowledge graph",
			);
			assert.ok(frame, "activity flushed on ready without manual reconnect");
		} finally {
			await manager.stop().catch(() => undefined);
			await mock.close().catch(() => undefined);
		}
	});

	it("manager: when Discord appears later, backoff retry connects without reconnect()", async () => {
		const mock = new MockDiscord();
		const manager = enabledManager(mock.socketPath, [50, 50]);
		try {
			manager.report(homeReport(1));
			await manager.start();
			await sleep(120); // a couple of failed attempts + scheduled retries
			assert.notEqual(manager.getStatus().status, "ready");
			await mock.listen();
			await waitForStatus(manager, "ready");
			await mock.waitFor(
				(f) => f.op === IPC_OP.FRAME && f.payload.cmd === "SET_ACTIVITY"
					&& (f.payload.args as { activity?: { details?: string } })?.activity?.details === "Exploring knowledge graph",
			);
		} finally {
			await manager.stop().catch(() => undefined);
			await mock.close().catch(() => undefined);
		}
	});

	it("manager: a POST /report while disconnected kicks an immediate (rate-limited) connect", async () => {
		const mock = new MockDiscord();
		// Backoff wedged at 60s: only the report-kick can connect promptly.
		const manager = enabledManager(mock.socketPath, [60_000]);
		try {
			await manager.start();
			manager.report(homeReport(1));
			await mock.listen();
			await sleep(1_100); // past CONNECT_KICK_MIN_MS
			manager.report(homeReport(2));
			await waitForStatus(manager, "ready");
			await mock.waitFor(
				(f) => f.op === IPC_OP.FRAME && f.payload.cmd === "SET_ACTIVITY"
					&& (f.payload.args as { activity?: { details?: string } })?.activity?.details === "Exploring knowledge graph",
			);
		} finally {
			await manager.stop().catch(() => undefined);
			await mock.close().catch(() => undefined);
		}
	});
});
