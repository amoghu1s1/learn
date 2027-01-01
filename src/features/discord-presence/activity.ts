/**
 * Pure Discord activity builder: window report + live metadata + settings
 * → the activity object sent over IPC (or null when away/disabled).
 *
 * Text is grapheme-safe fitted to Discord's 2–128 UTF-16-unit strings:
 * whitespace collapses, truncation cuts at a grapheme boundary before "…",
 * and results shorter than 2 units become empty (omitted by callers).
 * No external button is ever set — `buttons` is omitted deliberately.
 */
import type { DiscordActivity } from "./ipc.ts";
import type { DiscordPresenceSettings } from "../../core/settings.ts";

export interface ResolvedDiscordSettings {
	enabled: boolean;
	applicationId: string;
	showTitle: boolean;
	showPhase: boolean;
	showStats: boolean;
	showTime: boolean;
}

export function resolveDiscordSettings(s: DiscordPresenceSettings | undefined, factory: Required<DiscordPresenceSettings>): ResolvedDiscordSettings {
	return {
		enabled: s?.enabled ?? factory.enabled,
		applicationId: s?.applicationId ?? factory.applicationId,
		showTitle: s?.showTitle ?? factory.showTitle,
		showPhase: s?.showPhase ?? factory.showPhase,
		showStats: s?.showStats ?? factory.showStats,
		showTime: s?.showTime ?? factory.showTime,
	};
}

const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** Collapse whitespace, then fit to [2, max] UTF-16 units grapheme-safely.
 *  Returns "" when nothing usable remains. */
export function fitText(raw: string | null | undefined, max = 128): string {
	if (!raw) return "";
	const collapsed = raw.replace(/\s+/g, " ").trim();
	if (!collapsed) return "";
	if (collapsed.length <= max) return collapsed.length >= 2 ? collapsed : "";
	// Truncate at a grapheme boundary so we never split a cluster or a
	// surrogate pair; reserve 1 unit for the ellipsis.
	let out = "";
	for (const seg of graphemeSegmenter.segment(collapsed)) {
		if (out.length + seg.segment.length > max - 1) break;
		out += seg.segment;
	}
	out = out.trimEnd();
	const fitted = `${out}…`;
	return fitted.length >= 2 ? fitted : "";
}

export interface ActivityChatInfo {
	title?: string | null;
	kind?: string | null;
	phase?: string | null;
	messageCount?: number;
	pendingProblem?: boolean;
	turnRunning?: boolean;
}

export interface ActivityPathInfo {
	title?: string | null;
	consolidated?: number;
	total?: number;
}

export interface BuildActivityInput {
	/** Client path, e.g. "/chat/abc", "/paths/x", "/", "/chat/new". */
	path: string;
	focused?: boolean;
	idle?: boolean;
	settingsOpen?: boolean;
	/** No fresh window report within the staleness window → null. */
	away?: boolean;
	chat?: ActivityChatInfo | null;
	pathInfo?: ActivityPathInfo | null;
	readingTitle?: string | null;
	graphStats?: { ideas: number; connections: number } | null;
	/** Epoch ms the displayed session/activity started (for showTime). */
	startedAt?: number | null;
	settings: ResolvedDiscordSettings;
}

function base(settings: ResolvedDiscordSettings, input: BuildActivityInput, smallImage: string, smallText: string): DiscordActivity {
	const activity: DiscordActivity = {
		assets: {
			large_image: "logo",
			large_text: "Learn",
			small_image: smallImage,
			small_text: smallText,
		},
	};
	if (settings.showTime && input.startedAt) {
		activity.timestamps = { start: input.startedAt };
	}
	return activity;
}

function withTexts(a: DiscordActivity, details: string, state?: string): DiscordActivity {
	const d = fitText(details);
	if (d) a.details = d;
	const s = state ? fitText(state) : "";
	if (s) a.state = s;
	return a;
}

const PHASE_LABEL: Record<string, string> = {
	probe: "Probing",
	plan: "Planning",
	teach: "Teaching",
};

/** Build the Discord activity for one window report, or null when away. */
export function buildActivity(input: BuildActivityInput): DiscordActivity | null {
	const { settings } = input;
	if (input.away) return null;

	if (input.settingsOpen) {
		return withTexts(base(settings, input, "graph", "Settings"), "Tweaking settings");
	}
	if (input.idle) {
		return withTexts(base(settings, input, "idle", "Idle"), "Taking a break");
	}

	const path = input.path || "/";

	// Practice before generic chat: kind decides.
	const chatMatch = /^\/chat\/([^/]+)$/.exec(path);
	if (chatMatch && chatMatch[1] !== "new") {
		const chat = input.chat;
		if (chat?.kind === "practice") {
			const title = settings.showTitle ? chat.title : null;
			const details = `Practicing: ${title || "a private practice"}`;
			let state: string | undefined;
			if (chat.pendingProblem) {
				state = "Solving a problem";
			} else {
				const parts: string[] = [];
				if (settings.showPhase) parts.push("Mid-practice");
				if (settings.showStats && typeof chat.messageCount === "number") parts.push(`${chat.messageCount} messages`);
				state = parts.join(" · ") || undefined;
			}
			return withTexts(base(settings, input, "practice", "Practice"), details, state);
		}
		const title = settings.showTitle ? chat?.title : null;
		const details = `Learning: ${title || "a private lesson"}`;
		const parts: string[] = [];
		if (settings.showPhase && chat?.phase) parts.push(PHASE_LABEL[chat.phase] ?? chat.phase);
		if (settings.showStats && typeof chat?.messageCount === "number") parts.push(`${chat.messageCount} messages`);
		return withTexts(base(settings, input, "teach", "Lesson"), details, parts.join(" · ") || undefined);
	}

	if (path === "/chat/new") {
		return withTexts(base(settings, input, "teach", "New Session"), "Starting a new session");
	}

	const pathMatch = /^\/paths\/([^/]+)$/.exec(path);
	if (pathMatch) {
		const info = input.pathInfo;
		const title = settings.showTitle ? info?.title : null;
		const details = `Learning Path: ${title || "a private path"}`;
		const state = settings.showStats && typeof info?.total === "number"
			? `${info.consolidated ?? 0}/${info.total} nodes`
			: undefined;
		return withTexts(base(settings, input, "graph", "Learning Path"), details, state);
	}
	if (path === "/paths") {
		return withTexts(base(settings, input, "graph", "Learning Paths"), "Designing a learning path");
	}

	const readingMatch = /^\/readings\/([^/]+)$/.exec(path);
	if (readingMatch) {
		const title = settings.showTitle ? input.readingTitle : null;
		return withTexts(base(settings, input, "teach", "Reading"), `Reading: ${title || "a private reading"}`);
	}
	if (path === "/readings") {
		return withTexts(base(settings, input, "graph", "Readings"), "Browsing readings");
	}

	if (path === "/mistakes") {
		return withTexts(base(settings, input, "practice", "Mistakes"), "Reviewing mistakes");
	}

	// Home / knowledge graph (and any unknown route falls back here).
	const stats = input.graphStats;
	const state = settings.showStats && stats
		? `${stats.ideas} ideas · ${stats.connections} connections`
		: undefined;
	return withTexts(base(settings, input, "graph", "Knowledge Graph"), "Exploring knowledge graph", state);
}
