/**
 * Interactive DOM tests for ProfileSwitcher, CollapsedProfileButton,
 * ProfilesProvider, and ProfileManagerModal against a stateful fake
 * /api/profiles backend and mock SSE source.
 */
import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { after, afterEach, describe, it } from "node:test";
import { parseHTML } from "linkedom";
import type { Root } from "react-dom/client";
import type { ArchivedProfileRecord, ProfileSummary } from "../src/core/profiles.ts";
import { installModalDom } from "./modal-dom.ts";

const dom = parseHTML("<html><body></body></html>");
Object.assign(dom.document, { oninput: null });
const storage = new Map<string, string>();
const fakeLocalStorage = {
	getItem: (key: string) => storage.get(key) ?? null,
	setItem: (key: string, value: string) => { storage.set(key, value); },
	removeItem: (key: string) => { storage.delete(key); },
};
Object.assign(dom.window as unknown as Record<string, unknown>, { localStorage: fakeLocalStorage });
const assigned: string[] = [];
Object.defineProperty(dom.window, "location", {
	configurable: true,
	get: () => ({
		assign: (url: string) => { assigned.push(url); },
		href: "http://localhost/",
		pathname: "/",
		search: "",
	}),
});
Object.assign(globalThis, {
	window: dom.window,
	document: dom.document,
	Element: dom.window.Element,
	HTMLElement: dom.window.HTMLElement,
	HTMLInputElement: dom.window.HTMLInputElement,
	HTMLTextAreaElement: dom.window.HTMLTextAreaElement,
	HTMLSelectElement: dom.window.HTMLSelectElement,
	CustomEvent: dom.window.CustomEvent,
	IS_REACT_ACT_ENVIRONMENT: true,
	localStorage: fakeLocalStorage,
	CSS: { escape: (value: string) => value },
	ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
});
const restoreModalDom = installModalDom(dom);
after(() => restoreModalDom());

const { createRoot } = await import("react-dom/client");
const { InteractionLayersProvider } = await import("../components/interaction-layers.tsx");
const { ServerEventsProvider } = await import("../components/server-events.tsx");
const { ProfilesProvider } = await import("../components/profiles.tsx");
const {
	CollapsedProfileButton,
	ProfileSwitcher,
	fuzzyProfileMatch,
} = await import("../components/profile-switcher.tsx");
import type { NotifySource } from "../components/server-events.tsx";

interface FakeServerState {
	activeId: string;
	epoch: number;
	profiles: ProfileSummary[];
	archived: ArchivedProfileRecord[];
	busyReasons?: string[];
}

function makeFakeState(): FakeServerState {
	return {
		activeId: "default",
		epoch: 1,
		profiles: [
			{ id: "default", name: "Default", createdAt: 0, isDefault: true, active: true, sessionCount: 3, nodeCount: 12 },
			{ id: "linear-algebra", name: "Linear Algebra", createdAt: 1000, isDefault: false, active: false, sessionCount: 1, nodeCount: 5 },
		],
		archived: [
			{
				archiveId: "old-study-2027-01-01T00-00-00-000Z",
				id: "old-study",
				name: "Old Study",
				archivedAt: "2027-01-01T00:00:00.000Z",
				createdAt: 500,
			},
		],
	};
}

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json" },
	});
}

function createFakeSse(): { connect: () => NotifySource; emit: (name: string, payload: unknown) => void } {
	const handlers = new Map<string, Set<(data: string) => void>>();
	return {
		connect: () => ({
			close: () => {},
			onOpen: () => {},
			onEvent: (name, cb) => {
				const set = handlers.get(name) ?? new Set();
				set.add(cb);
				handlers.set(name, set);
			},
		}),
		emit: (name, payload) => {
			for (const cb of handlers.get(name) ?? []) cb(JSON.stringify(payload));
		},
	};
}

function installFakeFetch(state: FakeServerState) {
	const calls: { url: string; method: string; body?: unknown }[] = [];
	const origFetch = globalThis.fetch;
	globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
		const method = (init?.method ?? "GET").toUpperCase();
		const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
		calls.push({ url, method, body });

		const snapshot = () => ({
			activeId: state.activeId,
			epoch: state.epoch,
			profiles: state.profiles.map((p) => ({ ...p, active: p.id === state.activeId })),
			archived: state.archived,
		});

		if (url === "/api/profiles" && method === "GET") return jsonResponse(snapshot());
		if (url === "/api/profiles/switch" && method === "POST") {
			if (state.busyReasons?.length) {
				return jsonResponse(
					{ ok: false, busy: true, busyReasons: state.busyReasons, error: "Finish active work first." },
					409,
				);
			}
			state.activeId = String((body as { id?: string })?.id ?? state.activeId);
			state.epoch += 1;
			return jsonResponse({ ok: true, ...snapshot() });
		}
		if (url === "/api/profiles" && method === "POST") {
			const inputBody = body as { name: string; mode: string; sourceId?: string };
			const created: ProfileSummary = {
				id: inputBody.name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
				name: inputBody.name,
				createdAt: Date.now(),
				isDefault: false,
				active: false,
				sessionCount: inputBody.mode === "clone" ? 3 : 0,
				nodeCount: inputBody.mode === "clone" ? 12 : 0,
			};
			state.profiles.push(created);
			return jsonResponse({ profile: created, ...snapshot() }, 201);
		}
		if (url.endsWith("/restore") && method === "POST") {
			const archiveId = decodeURIComponent(url.split("/")[3]!);
			const found = state.archived.find((a) => a.archiveId === archiveId)!;
			state.archived = state.archived.filter((a) => a.archiveId !== archiveId);
			const restored: ProfileSummary = {
				id: found.id,
				name: found.name,
				createdAt: found.createdAt ?? 0,
				isDefault: false,
				active: false,
				sessionCount: 0,
				nodeCount: 0,
			};
			state.profiles.push(restored);
			return jsonResponse({ ok: true, profile: restored, ...snapshot() });
		}
		if (url.startsWith("/api/profiles/") && method === "PATCH") {
			const id = decodeURIComponent(url.split("/")[3]!);
			const target = state.profiles.find((p) => p.id === id)!;
			target.name = String((body as { name: string }).name);
			return jsonResponse({ profile: target, ...snapshot() });
		}
		if (url.startsWith("/api/profiles/") && method === "DELETE") {
			if (url.includes("?permanent=1")) {
				const archiveId = decodeURIComponent(url.split("?")[0]!.split("/")[3]!);
				state.archived = state.archived.filter((a) => a.archiveId !== archiveId);
				return jsonResponse({ ok: true, archiveId, ...snapshot() });
			}
			const id = decodeURIComponent(url.split("/")[3]!);
			const target = state.profiles.find((p) => p.id === id)!;
			state.profiles = state.profiles.filter((p) => p.id !== id);
			const archivedProfile: ArchivedProfileRecord = {
				archiveId: `${id}-archived`,
				id: target.id,
				name: target.name,
				archivedAt: "2027-01-02T00:00:00.000Z",
				createdAt: target.createdAt,
			};
			state.archived.unshift(archivedProfile);
			return jsonResponse({ ok: true, archivedProfile, ...snapshot() });
		}
		return jsonResponse({ error: `Unhandled ${method} ${url}` }, 404);
	};
	return { calls, restore: () => { globalThis.fetch = origFetch; } };
}

function setInputValue(el: HTMLInputElement, value: string) {
	const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")?.set;
	if (setter) setter.call(el, value);
	else el.value = value;
	el.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
	el.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
}

async function flush() {
	await act(async () => {
		await Promise.resolve();
		await Promise.resolve();
		await Promise.resolve();
	});
}

let activeRoot: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
	if (activeRoot) {
		act(() => activeRoot!.unmount());
		activeRoot = null;
	}
	container?.remove();
	container = null;
	storage.clear();
	assigned.length = 0;
});

async function mountApp(sse: ReturnType<typeof createFakeSse>) {
	container = dom.document.createElement("div");
	dom.document.body.appendChild(container);
	activeRoot = createRoot(container);
	await act(async () => {
		activeRoot!.render(
			React.createElement(
				ServerEventsProvider,
				{
					connect: sse.connect,
					children: React.createElement(
						InteractionLayersProvider,
						null,
						React.createElement(
							ProfilesProvider,
							null,
							React.createElement(ProfileSwitcher),
							React.createElement(CollapsedProfileButton),
						),
					),
				},
			),
		);
	});
	await flush();
}

describe("fuzzyProfileMatch", () => {
	it("matches empty queries and case-insensitive subsequences", () => {
		assert.equal(fuzzyProfileMatch("", "Default"), true);
		assert.equal(fuzzyProfileMatch("la", "Linear Algebra"), true);
		assert.equal(fuzzyProfileMatch("LINALG", "Linear Algebra"), true);
		assert.equal(fuzzyProfileMatch("xyz", "Linear Algebra"), false);
	});
});

describe("ProfileSwitcher and ProfileManagerModal interactions", () => {
	it("opens the quick switcher popover, shows counts, and displays busy reasons on 409", async () => {
		const state = makeFakeState();
		state.busyReasons = ["A conversation turn is running"];
		const fake = installFakeFetch(state);
		try {
			await mountApp(createFakeSse());
			const trigger = dom.document.querySelector('[data-testid="profile-switcher-trigger"]') as HTMLButtonElement;
			assert.ok(trigger);
			assert.match(trigger.textContent ?? "", /Default/);

			await act(async () => { trigger.click(); });
			await flush();

			const menu = dom.document.querySelector('[data-testid="profile-switcher-menu"]');
			assert.ok(menu);
			assert.match(menu.textContent ?? "", /3 sessions · 12 nodes/);
			assert.match(menu.textContent ?? "", /1 session · 5 nodes/);

			const switchBtn = dom.document.querySelector('[data-testid="profile-menu-switch-linear-algebra"]') as HTMLButtonElement;
			await act(async () => { switchBtn.click(); });
			await flush();

			const busyBanner = dom.document.querySelector('[data-testid="profile-switcher-busy"]');
			assert.ok(busyBanner);
			assert.match(busyBanner.textContent ?? "", /A conversation turn is running/);
			assert.equal(assigned.length, 0);
		} finally {
			fake.restore();
		}
	});

	it("opens the manager modal via CollapsedProfileButton, supports fuzzy search, create, archive, restore, and exact-name permanent delete", async () => {
		const state = makeFakeState();
		const fake = installFakeFetch(state);
		try {
			await mountApp(createFakeSse());
			const collapsed = dom.document.querySelector('[data-testid="profile-collapsed-button"]') as HTMLButtonElement;
			assert.ok(collapsed);
			await act(async () => { collapsed.click(); });
			await flush();

			assert.ok(dom.document.querySelector('[data-testid="profile-manager-modal"]'));
			assert.ok(dom.document.querySelector('[data-testid="profile-row-default"]'));
			assert.ok(dom.document.querySelector('[data-testid="profile-row-linear-algebra"]'));

			// Fuzzy search filters rows (never matches across name + id boundary).
			const search = dom.document.querySelector('[data-testid="profile-search"]') as HTMLInputElement;
			await act(async () => { setInputValue(search, "la"); });
			assert.equal(Boolean(dom.document.querySelector('[data-testid="profile-row-default"]')), false);
			assert.equal(Boolean(dom.document.querySelector('[data-testid="profile-row-linear-algebra"]')), true);
			await act(async () => { setInputValue(search, ""); });

			// Switch to create view and create a fresh profile without switching.
			await act(async () => {
				(dom.document.querySelector('[data-testid="profile-new-button"]') as HTMLButtonElement).click();
			});
			const nameInput = dom.document.querySelector('[data-testid="profile-create-name"]') as HTMLInputElement;
			await act(async () => { setInputValue(nameInput, "Topology"); });
			await act(async () => {
				(dom.document.querySelector('[data-testid="profile-create-submit"]') as HTMLButtonElement).click();
			});
			await flush();
			assert.equal(Boolean(dom.document.querySelector('[data-testid="profile-row-topology"]')), true);

			// Restore archived profile.
			await act(async () => {
				(dom.document.querySelector('[data-testid="profile-restore-old-study-2027-01-01T00-00-00-000Z"]') as HTMLButtonElement).click();
			});
			await flush();
			assert.equal(Boolean(dom.document.querySelector('[data-testid="profile-row-old-study"]')), true);

			// Archive Linear Algebra, then confirm exact-name gate on permanent delete.
			await act(async () => {
				(dom.document.querySelector('[data-testid="profile-archive-linear-algebra"]') as HTMLButtonElement).click();
			});
			await act(async () => {
				(dom.document.querySelector('[data-testid="profile-archive-confirm-linear-algebra"]') as HTMLButtonElement).click();
			});
			await flush();
			assert.equal(Boolean(dom.document.querySelector('[data-testid="profile-row-linear-algebra"]')), false);

			await act(async () => {
				(dom.document.querySelector('[data-testid="profile-delete-permanent-linear-algebra-archived"]') as HTMLButtonElement).click();
			});
			const confirmBtn = dom.document.querySelector('[data-testid="profile-delete-permanent-confirm-linear-algebra-archived"]') as HTMLButtonElement;
			const confirmInput = dom.document.querySelector('[data-testid="profile-delete-confirm-input-linear-algebra-archived"]') as HTMLInputElement;
			assert.equal(confirmBtn.disabled, true);
			await act(async () => { setInputValue(confirmInput, "Linear"); });
			assert.equal(confirmBtn.disabled, true);
			await act(async () => { setInputValue(confirmInput, "Linear Algebra"); });
			assert.equal(confirmBtn.disabled, false);
			await act(async () => { confirmBtn.click(); });
			await flush();
			assert.equal(Boolean(dom.document.querySelector('[data-testid="profile-archived-row-linear-algebra-archived"]')), false);
		} finally {
			fake.restore();
		}
	});

	it("omits counts cleanly when an older backend omits sessionCount/nodeCount", async () => {
		const origFetch = globalThis.fetch;
		globalThis.fetch = async (input: RequestInfo | URL) => {
			if (String(input) === "/api/profiles") {
				return jsonResponse({
					activeId: "default",
					profiles: [
						{ id: "default", name: "Main", createdAt: 0, isDefault: true },
						{ id: "philosophy", name: "Philosophy", createdAt: 1000, isDefault: false },
					],
				});
			}
			return jsonResponse({}, 404);
		};
		try {
			await mountApp(createFakeSse());
			const trigger = dom.document.querySelector('[data-testid="profile-switcher-trigger"]') as HTMLButtonElement;
			await act(async () => { trigger.click(); });
			await flush();
			const menu = dom.document.querySelector('[data-testid="profile-switcher-menu"]');
			assert.ok(menu);
			assert.match(menu.textContent ?? "", /Main/);
			assert.match(menu.textContent ?? "", /Philosophy/);
			assert.doesNotMatch(menu.textContent ?? "", /undefined/);
		} finally {
			globalThis.fetch = origFetch;
		}
	});

	it("reloads to / and syncs storage + theme cache mirror on SSE profile-changed", async () => {
		const state = makeFakeState();
		storage.set("lh:theme-cache", "default-theme");
		const sse = createFakeSse();
		const fake = installFakeFetch(state);
		try {
			await mountApp(sse);
			await act(async () => {
				sse.emit("profile-changed", {
					profileId: "linear-algebra",
					profileName: "Linear Algebra",
					epoch: 2,
				});
			});
			assert.equal(storage.get("learn:active-profile"), "linear-algebra");
			assert.equal(storage.has("lh:theme-cache"), false, "stale default theme cache cleared before reload");
			assert.deepEqual(assigned, ["/"]);
		} finally {
			fake.restore();
		}
	});
});
