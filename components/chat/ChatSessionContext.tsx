"use client";

import { createContext, useContext, useSyncExternalStore, type ReactNode } from "react";
import type { DispatchJobStatus, LhViewMessage, PlanTree } from "@/src/core";
import type { RightPanelTabId } from "@/components/registries/right-panel-tabs";

export type ChatTurnStatus = "idle" | "streaming" | "compacting" | "error";

export interface RightPanelViewState {
	readonly activeTab: RightPanelTabId | null;
	readonly focusKey: number;
}

export interface ChatSliceSnapshot {
	readonly messages: readonly LhViewMessage[];
	readonly status: ChatTurnStatus;
	readonly jobs: readonly DispatchJobStatus[];
	readonly tree: PlanTree | null;
	readonly rightPanel: RightPanelViewState;
}

export type ChatSliceKey = keyof ChatSliceSnapshot;

/**
 * Tiny synchronous external store with per-slice subscription notifications.
 * Only listeners registered for a slice whose reference actually changed
 * (checked via Object.is) are notified — so streaming message chunks never
 * re-render subscribers to status, jobs, tree, or rightPanel.
 */
export class ChatSliceStore {
	private state: ChatSliceSnapshot;
	private listeners: Record<ChatSliceKey, Set<() => void>> = {
		messages: new Set(),
		status: new Set(),
		jobs: new Set(),
		tree: new Set(),
		rightPanel: new Set(),
	};

	constructor(initial: ChatSliceSnapshot) {
		this.state = initial;
	}

	getSnapshot(): ChatSliceSnapshot {
		return this.state;
	}

	getSlice<K extends ChatSliceKey>(key: K): ChatSliceSnapshot[K] {
		return this.state[key];
	}

	subscribe<K extends ChatSliceKey>(key: K, listener: () => void): () => void {
		const set = this.listeners[key];
		set.add(listener);
		return () => {
			set.delete(listener);
		};
	}

	setSlice<K extends ChatSliceKey>(key: K, value: ChatSliceSnapshot[K]): void {
		if (Object.is(this.state[key], value)) return;
		this.state = { ...this.state, [key]: value };
		for (const listener of this.listeners[key]) listener();
	}

	setState(partial: Partial<ChatSliceSnapshot>): void {
		const changed: ChatSliceKey[] = [];
		let next = this.state;
		for (const key of Object.keys(partial) as ChatSliceKey[]) {
			const value = partial[key];
			if (value !== undefined && !Object.is(this.state[key], value)) {
				next = { ...next, [key]: value };
				changed.push(key);
			}
		}
		if (changed.length === 0) return;
		this.state = next;
		for (const key of changed) {
			for (const listener of this.listeners[key]) listener();
		}
	}
}

export function createChatSliceStore(initial: Partial<ChatSliceSnapshot> = {}): ChatSliceStore {
	return new ChatSliceStore({
		messages: initial.messages ?? [],
		status: initial.status ?? "idle",
		jobs: initial.jobs ?? [],
		tree: initial.tree ?? null,
		rightPanel: initial.rightPanel ?? { activeTab: null, focusKey: 0 },
	});
}

/**
 * Referentially stable action channel. Artifact renderers consume the
 * core fields (`chatId`, `syncFromServer`, `sendText`, `openSetup`), while
 * decomposed chat panels consume the full session action surface.
 */
export interface ChatActionsContextValue {
	readonly chatId: string;
	readonly kind?: "teach" | "practice";
	readonly syncFromServer: () => Promise<void>;
	readonly sendText: (text: string) => void;
	readonly openSetup: () => void;
	readonly sendMessage?: (text: string) => Promise<void>;
	readonly addToolOutput?: (toolCallId: string, output: unknown) => Promise<void>;
	readonly dismissQuestion?: (toolCallId: string) => Promise<void>;
	readonly steer?: (text: string) => Promise<void>;
	readonly openRightTab?: (tab: RightPanelTabId, opts?: { focus?: boolean }) => void;
	readonly closeRightPanel?: () => void;
}

export const ChatActionsContext = createContext<ChatActionsContextValue | null>(null);

const ChatSliceStoreContext = createContext<ChatSliceStore | null>(null);

export function ChatSessionProvider({
	store,
	actions,
	children,
}: {
	store: ChatSliceStore;
	actions: ChatActionsContextValue;
	children: ReactNode;
}) {
	return (
		<ChatActionsContext.Provider value={actions}>
			<ChatSliceStoreContext.Provider value={store}>
				{children}
			</ChatSliceStoreContext.Provider>
		</ChatActionsContext.Provider>
	);
}

export function useOptionalChatActions(): ChatActionsContextValue | null {
	return useContext(ChatActionsContext);
}

export function useChatActions(): ChatActionsContextValue {
	const actions = useContext(ChatActionsContext);
	if (!actions) {
		throw new Error("useChatActions must be used within a ChatSessionProvider");
	}
	return actions;
}

function useChatSlice<K extends ChatSliceKey>(key: K): ChatSliceSnapshot[K] {
	const store = useContext(ChatSliceStoreContext);
	if (!store) {
		throw new Error(`useChat${key[0]!.toUpperCase()}${key.slice(1)} must be used within a ChatSessionProvider`);
	}
	return useSyncExternalStore(
		(onStoreChange) => store.subscribe(key, onStoreChange),
		() => store.getSlice(key),
		() => store.getSlice(key),
	);
}

/** ONLY ChatTranscript should subscribe to this slice. */
export function useChatMessages(): readonly LhViewMessage[] {
	return useChatSlice("messages");
}

export function useChatStatus(): ChatTurnStatus {
	return useChatSlice("status");
}

export function useChatJobs(): readonly DispatchJobStatus[] {
	return useChatSlice("jobs");
}

/** ONLY PlanPanelTab should subscribe to this slice. */
export function useChatTree(): PlanTree | null {
	return useChatSlice("tree");
}

export function useRightPanel(): RightPanelViewState {
	return useChatSlice("rightPanel");
}
