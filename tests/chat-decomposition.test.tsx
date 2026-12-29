import React, { act, memo } from "react";
(globalThis as Record<string, unknown>).React = React;
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "node:test";
import { parseHTML } from "linkedom";
import type { Root } from "react-dom/client";
import { Conversation } from "../components/ai-elements/conversation.tsx";
import { InteractionLayersProvider } from "../components/interaction-layers.tsx";
import {
	ChatSessionProvider,
	createChatSliceStore,
	useChatActions,
	useRightPanel,
	type ChatActionsContextValue,
} from "../components/chat/ChatSessionContext.tsx";
import { ChatTranscript } from "../components/chat/ChatTranscript.tsx";
import { DockOverlay } from "../components/chat/DockOverlay.tsx";
import { RightPanelHost } from "../components/chat/RightPanelHost.tsx";
import { ALL_SELECTION_ACTIONS } from "../src/features/client-registry.ts";
import { getRightPanelTab } from "../components/registries/right-panel-tabs.ts";
import type { LhMessage, LhViewMessage, PlanTree, QuestionAnswerData } from "../src/core/index.ts";
import { pendingQuestionOf } from "../src/core/native-messages.ts";

const { window, document } = parseHTML("<html><body><div id='root'></div></body></html>");
let active: Element = document.body;
Object.defineProperty(document, "activeElement", { get: () => active, configurable: true });
window.HTMLElement.prototype.focus = function () { active = this; };
window.HTMLElement.prototype.scrollTo = function () {};
Object.defineProperty(window.HTMLElement.prototype, "getBoundingClientRect", {
	configurable: true,
	value() {
		return { x: 0, y: 0, top: 0, left: 0, right: 800, bottom: 100, width: 800, height: 100, toJSON() {} };
	},
});
if (!window.HTMLElement.prototype.animate) {
	window.HTMLElement.prototype.animate = () => ({
		onfinish: null,
		cancel() {},
		finish() {},
		play() {},
		pause() {},
	}) as unknown as Animation;
}
if (!window.HTMLElement.prototype.getAnimations) {
	window.HTMLElement.prototype.getAnimations = () => [];
}
if (!("location" in window) || !window.location) {
	Object.defineProperty(window, "location", {
		configurable: true,
		value: { hash: "", pathname: "/", search: "", href: "http://localhost/" },
	});
}

class NoopResizeObserver {
	observe() {}
	unobserve() {}
	disconnect() {}
}
class NoopMutationObserver {
	observe() {}
	disconnect() {}
	takeRecords() { return []; }
}

Object.assign(globalThis, {
	window,
	document,
	Node: window.Node,
	Element: window.Element,
	HTMLElement: window.HTMLElement,
	SVGElement: window.SVGElement,
	DocumentFragment: window.DocumentFragment,
	Text: window.Text,
	Event: window.Event,
	CustomEvent: window.CustomEvent,
	ResizeObserver: NoopResizeObserver,
	MutationObserver: NoopMutationObserver,
	getComputedStyle: () => ({
		paddingLeft: "0px",
		paddingRight: "0px",
		paddingTop: "0px",
		paddingBottom: "0px",
		borderLeftWidth: "0px",
		borderRightWidth: "0px",
		borderTopWidth: "0px",
		borderBottomWidth: "0px",
		fontSize: "16px",
		overflowX: "visible",
		overflowY: "visible",
		width: "800px",
	}),
	matchMedia: () => ({
		matches: false,
		media: "",
		addEventListener() {},
		removeEventListener() {},
		addListener() {},
		removeListener() {},
	}),
	requestAnimationFrame: (cb: () => void) => setTimeout(cb, 0),
	cancelAnimationFrame: (id: number) => clearTimeout(id),
});

const roots: { root: Root; host: HTMLElement }[] = [];

async function mount(element: React.ReactElement) {
	const host = document.createElement("div") as unknown as HTMLElement;
	document.body.append(host);
	const { createRoot } = await import("react-dom/client");
	const root = createRoot(host);
	roots.push({ root, host });
	await act(async () => { root.render(<InteractionLayersProvider>{element}</InteractionLayersProvider>); });
	return host;
}

afterEach(async () => {
	mock.restoreAll();
	for (const { root, host } of roots.splice(0)) {
		await act(async () => { root.unmount(); });
		host.remove();
	}
});

function viewMessage(id: string, role: "user" | "assistant", text: string): LhViewMessage {
	return {
		id,
		role,
		parts: [{ type: "text", text }],
	} as unknown as LhViewMessage;
}

function pendingQuizMessage(id: string, callId: string, questionText: string): LhMessage {
	return {
		id,
		role: "assistant",
		content: [
			{
				type: "toolCall",
				id: callId,
				name: "quiz",
				arguments: {
					question: questionText,
					options: [
						{ label: "Alpha", value: "alpha" },
						{ label: "Beta", value: "beta" },
					],
					correctAnswer: "alpha",
					explanation: "Alpha is right.",
				},
			},
		],
		stopReason: "toolUse",
		timestamp: 1,
	} as unknown as LhMessage;
}

function makeActions(overrides: Partial<ChatActionsContextValue> = {}): ChatActionsContextValue {
	return {
		chatId: "chat-decomp-1",
		kind: "teach",
		syncFromServer: async () => {},
		sendText: () => {},
		openSetup: () => {},
		openRightTab: () => {},
		closeRightPanel: () => {},
		...overrides,
	};
}

function makeTranscriptProps(overrides: Record<string, unknown> = {}) {
	return {
		chatId: "chat-decomp-1",
		canonicalMessages: [] as readonly LhMessage[],
		nativeMessages: [] as readonly LhMessage[],
		replayDemoIds: [] as readonly string[],
		activeMarkdownPartId: undefined,
		surfaceTarget: undefined,
		reconciliation: "ready" as const,
		submitted: false,
		turnInFlight: false,
		compacting: false,
		evaluating: false,
		error: null,
		openingError: undefined,
		retryable: false,
		busy: false,
		pending: null,
		malformedQuestions: [],
		dockReserve: 0,
		dockExitFloor: 0,
		transcriptElement: null,
		scrollContextRef: { current: null },
		structureOpen: false,
		selectionActions: [],
		onTranscriptElement: () => {},
		onOpenPlan: () => {},
		onRetryFailedTurn: () => {},
		onSend: () => {},
		onClearDraftRef: () => {},
		onClearDockExitFloor: () => {},
		onSetDockExitFloor: () => {},
		...overrides,
	};
}

function makeDockProps(overrides: Record<string, unknown> = {}) {
	return {
		pending: null,
		onPrepareBuiltin: async () => ({ ok: true as const, value: {} }),
		onPrepareThinking: async () => ({ ok: true as const, value: "" }),
		preparing: false,
		preparationStatus: null,
		reconciliation: "ready" as const,
		onRetrySync: () => {},
		onSaveQuestionDraft: () => {},
		compactionRunning: false,
		practice: null,
		onSubmitThinking: () => {},
		requiresReveal: false,
		readingThinking: "",
		readingThinkingRevision: 0,
		onReadingThinking: () => {},
		phase: "probe" as const,
		turns: [],
		contextTokens: null,
		cliContextWindow: null,
		composer: <div data-testid="test-composer">Composer</div>,
		onSubmitAnswer: () => {},
		chatId: "chat-decomp-1",
		onModelChange: () => {},
		onReserve: () => {},
		onOpenPlan: () => {},
		queuedSteers: [],
		...overrides,
	};
}

describe("chat decomposition", () => {
	it("renders ChatSessionProvider + ChatTranscript + RightPanelHost + DockOverlay and keeps right panel at 0 extra renders during streaming", async () => {
		const initialTree: PlanTree = {
			nodes: [{ id: "n1", title: "Intro", kind: "concept" }],
			edges: [],
		} as unknown as PlanTree;
		const store = createChatSliceStore({
			messages: [viewMessage("m1", "assistant", "Hello")],
			status: "streaming",
			tree: initialTree,
			rightPanel: { activeTab: "plan", focusKey: 0 },
		});

		let rightPanelObserverRenders = 0;
		const RightPanelProbe = memo(function RightPanelProbe() {
			rightPanelObserverRenders += 1;
			const { activeTab } = useRightPanel();
			return (
				<div data-testid="right-panel-probe" data-tab={activeTab ?? ""}>
					<RightPanelHost />
				</div>
			);
		});

		const host = await mount(
			<ChatSessionProvider store={store} actions={makeActions()}>
				<div className="flex">
					<Conversation className="flex-1" initial="instant">
						<ChatTranscript {...makeTranscriptProps()} />
						<DockOverlay {...makeDockProps()} />
					</Conversation>
					<RightPanelProbe />
				</div>
			</ChatSessionProvider>,
		);

		assert.match(host.textContent ?? "", /Hello/);
		assert.ok(host.querySelector('[data-testid="test-composer"]'));
		assert.ok(host.querySelector('[data-testid="right-panel-host"]'));
		assert.equal(
			host.querySelector('[data-testid="right-panel-host"]')?.getAttribute("data-active-tab"),
			"plan",
		);
		assert.equal(rightPanelObserverRenders, 1);

		// Simulate multiple streamed message chunks arriving via ChatSliceStore.
		await act(async () => {
			store.setSlice("messages", [viewMessage("m1", "assistant", "Hello world")]);
		});
		await act(async () => {
			store.setSlice("messages", [viewMessage("m1", "assistant", "Hello world, streaming chunk 2")]);
		});
		await act(async () => {
			store.setSlice("messages", [viewMessage("m1", "assistant", "Hello world, streaming chunk 3")]);
		});
		await act(async () => {
			await new Promise((r) => setTimeout(r, 100));
		});

		assert.match(host.textContent ?? "", /streaming chunk/);
		assert.equal(
			rightPanelObserverRenders,
			1,
			"RightPanelHost and right-panel subscribers must NOT re-render on streamed message updates",
		);
	});

	it("renders a pending question in DockOverlay and invokes answer submission", async () => {
		const store = createChatSliceStore({ messages: [] });
		const pending = pendingQuestionOf([pendingQuizMessage("qmsg1", "qcall1", "Which option is first?")]);
		assert.ok(pending);

		const submitted: QuestionAnswerData[] = [];
		const host = await mount(
			<ChatSessionProvider store={store} actions={makeActions()}>
				<Conversation className="flex-1" initial="instant">
					<DockOverlay
						{...makeDockProps({
							pending,
							onPrepareBuiltin: undefined,
							onSubmitAnswer: (output: QuestionAnswerData) => {
								submitted.push(output);
							},
						})}
					/>
				</Conversation>
			</ChatSessionProvider>,
		);

		assert.ok(host.querySelector('[data-testid="question-dock"]'));
		assert.match(host.textContent ?? "", /Which option is first\?/);

		const firstRadio = host.querySelector<HTMLButtonElement>('[role="radio"]');
		assert.ok(firstRadio, "quiz should render radio options");
		await act(async () => {
			firstRadio.click();
		});

		const form = host.querySelector("form");
		assert.ok(form, "question dock should contain a form");
		await act(async () => {
			form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
			await Promise.resolve();
			await Promise.resolve();
		});

		assert.equal(submitted.length, 1, "submitting the pending question should invoke onSubmitAnswer");
	});

	it("switches between plan and notes tabs via openRightTab in RightPanelHost", async () => {
		const initialTree: PlanTree = {
			nodes: [{ id: "n1", title: "Topic A", kind: "concept" }],
			edges: [],
		} as unknown as PlanTree;
		const store = createChatSliceStore({
			tree: initialTree,
			rightPanel: { activeTab: "plan", focusKey: 0 },
		});

		// Verify both tabs are registered in the unified right-panel registry.
		assert.ok(getRightPanelTab("plan"));
		assert.ok(getRightPanelTab("notes"));

		// Stub fetch for SessionNotesTab's initial load when switching to notes.
		mock.method(globalThis, "fetch", async () =>
			new Response(JSON.stringify({ text: "Saved note", revision: null }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			}),
		);

		const actions = makeActions({
			openRightTab: (tab, opts) => {
				const prev = store.getSlice("rightPanel");
				store.setSlice("rightPanel", {
					activeTab: tab,
					focusKey: opts?.focus ? prev.focusKey + 1 : prev.focusKey,
				});
			},
			closeRightPanel: () => {
				const prev = store.getSlice("rightPanel");
				store.setSlice("rightPanel", { activeTab: null, focusKey: prev.focusKey });
			},
		});

		let openTab!: (tab: string, opts?: { focus?: boolean }) => void;
		function TabSwitcher() {
			const ctx = useChatActions();
			openTab = (tab, opts) => ctx.openRightTab?.(tab, opts);
			return null;
		}

		const host = await mount(
			<ChatSessionProvider store={store} actions={actions}>
				<TabSwitcher />
				<RightPanelHost />
			</ChatSessionProvider>,
		);

		assert.equal(
			host.querySelector('[data-testid="right-panel-host"]')?.getAttribute("data-active-tab"),
			"plan",
		);
		assert.ok(host.querySelector('[data-testid="plan-panel-tab"]'));

		await act(async () => {
			openTab("notes", { focus: true });
		});

		assert.equal(
			host.querySelector('[data-testid="right-panel-host"]')?.getAttribute("data-active-tab"),
			"notes",
		);

		await act(async () => {
			openTab("plan");
		});

		assert.equal(
			host.querySelector('[data-testid="right-panel-host"]')?.getAttribute("data-active-tab"),
			"plan",
		);
	});

	it('triggers "Add to Notes" from ALL_SELECTION_ACTIONS', async () => {
		const addToNotes = ALL_SELECTION_ACTIONS.find((a) => a.id === "add-to-notes");
		assert.ok(addToNotes, 'ALL_SELECTION_ACTIONS should include "add-to-notes"');
		assert.equal(addToNotes.label, "Add to Notes");

		const calls: { url: string; method: string; body?: string }[] = [];
		mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			const method = init?.method ?? "GET";
			const body = typeof init?.body === "string" ? init.body : undefined;
			calls.push({ url, method, body });
			if (method === "GET") {
				return new Response(JSON.stringify({ text: "", revision: null }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}
			return new Response(JSON.stringify({ status: "saved", text: "Key excerpt", revision: "a".repeat(64) }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		});

		await addToNotes.run({
			chatId: "chat-selection-1",
			text: "Key excerpt",
			markdown: "**Key excerpt**",
		});

		assert.ok(
			calls.some((c) => c.url.includes("/api/chats/chat-selection-1/notes")),
			"Add to Notes should hit the session-notes API for the active chat",
		);
	});
});
