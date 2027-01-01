"use client";
/**
 * Discord Presence Heartbeat Reporter: a silent, render-less component
 * mounted once in the app shell. It reports the current tab's coarse
 * state (path, focus, idle, settings-open) to the server, which owns
 * the Discord gateway connection. Every failure is swallowed — this
 * reporter must never surface an error anywhere.
 */

import { useEffect } from "react";

const REPORT_URL = "/api/discord-presence/report";
const POLL_MS = 2_000;
const HEARTBEAT_MS = 30_000;
const IDLE_MS = 10 * 60_000;
/** `pointermove` can fire dozens of times a second; activity only needs
 *  a coarse last-seen timestamp, so throttle updates to one a second. */
const POINTER_MOVE_THROTTLE_MS = 1_000;

interface ReportPayload {
	windowId: string;
	seq: number;
	path: string;
	focused: boolean;
	idle: boolean;
	settingsOpen: boolean;
	closing?: boolean;
}

function createWindowId(): string {
	try {
		const bytes = new Uint8Array(16);
		crypto.getRandomValues(bytes);
		return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
	} catch {
		return Array.from({ length: 32 }, () =>
			Math.floor(Math.random() * 16).toString(16),
		).join("");
	}
}

export function DiscordPresenceReporter() {
	useEffect(() => {
		const windowId = createWindowId();
		let seq = 0;
		let lastActivityAt = Date.now();
		let lastPointerMoveAt = 0;
		let lastSentKey: string | null = null;
		let lastSentAt = 0;
		let disposed = false;

		const snapshot = (closing = false): ReportPayload => ({
			windowId,
			seq: ++seq,
			path: window.location.pathname,
			focused: document.hasFocus(),
			idle: Date.now() - lastActivityAt >= IDLE_MS,
			settingsOpen: Boolean(
				document.querySelector('[data-testid="settings-dialog"]'),
			),
			...(closing ? { closing: true } : {}),
		});

		const stateKey = (p: ReportPayload) =>
			[p.path, p.focused, p.idle, p.settingsOpen].join("|");

		const report = (closing = false) => {
			if (disposed && !closing) return;
			const payload = snapshot(closing);
			if (!closing) {
				const key = stateKey(payload);
				const now = Date.now();
				if (key === lastSentKey && now - lastSentAt < HEARTBEAT_MS) return;
				lastSentKey = key;
				lastSentAt = now;
			}
			void fetch(REPORT_URL, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(payload),
				keepalive: true,
			}).catch(() => {
				// Silent by design: presence is best-effort.
			});
		};

		const reportClosing = () => {
			const payload = snapshot(true);
			try {
				const body = new Blob([JSON.stringify(payload)], {
					type: "application/json",
				});
				navigator.sendBeacon(REPORT_URL, body);
			} catch {
				// Silent by design (see above).
			}
		};

		const markActivity = (isPointerMove = false) => {
			const now = Date.now();
			if (isPointerMove) {
				if (now - lastPointerMoveAt < POINTER_MOVE_THROTTLE_MS) return;
				lastPointerMoveAt = now;
			}
			lastActivityAt = now;
		};

		const onActivity = () => markActivity();
		const onPointerMove = () => markActivity(true);
		const onVisibilityOrFocus = () => report();

		const activityEvents: Array<[string, (e: Event) => void]> = [
			["pointerdown", onActivity],
			["keydown", onActivity],
			["wheel", onActivity],
			["touchstart", onActivity],
			["pointermove", onPointerMove],
		];
		for (const [type, handler] of activityEvents) {
			window.addEventListener(type, handler, { passive: true });
		}
		window.addEventListener("popstate", onVisibilityOrFocus);
		window.addEventListener("focus", onVisibilityOrFocus);
		window.addEventListener("blur", onVisibilityOrFocus);
		document.addEventListener("visibilitychange", onVisibilityOrFocus);
		window.addEventListener("beforeunload", reportClosing);

		// First report immediately, then poll: navigation (wouter uses
		// pushState, which no event reliably announces) and the settings
		// dialog opening/closing are all picked up within one tick.
		report();
		const timer = setInterval(() => report(), POLL_MS);

		return () => {
			disposed = true;
			clearInterval(timer);
			for (const [type, handler] of activityEvents) {
				window.removeEventListener(type, handler);
			}
			window.removeEventListener("popstate", onVisibilityOrFocus);
			window.removeEventListener("focus", onVisibilityOrFocus);
			window.removeEventListener("blur", onVisibilityOrFocus);
			document.removeEventListener("visibilitychange", onVisibilityOrFocus);
			window.removeEventListener("beforeunload", reportClosing);
		};
	}, []);

	return null;
}

export default DiscordPresenceReporter;
