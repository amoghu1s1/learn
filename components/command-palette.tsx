"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
	BookOpenIcon,
	CircleXIcon,
	CompassIcon,
	DumbbellIcon,
	KeyboardIcon,
	MessageSquareIcon,
	NotebookPenIcon,
	PaletteIcon,
	PlusIcon,
	SearchIcon,
	SettingsIcon,
	SparklesIcon,
	WaypointsIcon,
} from "@/components/icons";
import { HostDialog } from "@/components/host-dialog";
import { useRouter } from "@/components/navigation";
import { useAppearance } from "@/components/settings/appearance";
import { useSettingsDialog } from "@/components/settings/settings-dialog.tsx";
import {
	bindingForAction,
	formatBinding,
	fuzzyScore,
	KEYMAP_CHANGED_EVENT,
	type AppearanceSettings,
	type KeyAction,
	type Theme,
	chatMessageHref,
	chatNoteHref,
	mistakeHref,
} from "@/src/core";

export const COMMAND_PALETTE_EVENT = "lh:kbd-command-palette";

export type FtsSearchResultSource =
	| "chat"
	| "message"
	| "session_note"
	| "graph_node"
	| "mistake"
	| "reading"
	| "path_node";

interface FtsResultPayload {
	source: FtsSearchResultSource;
	id: string;
	chatId?: string;
	pathId?: string;
	title?: string;
	subtitle?: string;
	role?: string;
	href?: string;
	snippet: string;
	score: number;
}

export type PaletteCategory =
	| "action"
	| "theme"
	| "chat"
	| "mistake"
	| "reading"
	| "note"
	| "path_node"
	| "graph_node";

export type PaletteExecution =
	| { kind: "route"; href: string }
	| { kind: "settings" }
	| { kind: "theme"; themeId: string; mode: Theme["mode"] };

export interface PaletteItem {
	id: string;
	category: PaletteCategory;
	title: string;
	subtitle?: string;
	snippet?: string;
	badge?: string;
	shortcut?: string | null;
	iconKey?: string;
	searchFields: string[];
	execution: PaletteExecution;
}

export interface PaletteSection {
	category: PaletteCategory;
	label: string;
	items: PaletteItem[];
}

const SECTION_ORDER: readonly PaletteCategory[] = [
	"action",
	"chat",
	"mistake",
	"reading",
	"note",
	"path_node",
	"graph_node",
	"theme",
];

const SECTION_LABELS: Record<PaletteCategory, string> = {
	action: "Actions",
	theme: "Themes",
	chat: "Chats",
	mistake: "Mistakes",
	reading: "Readings",
	note: "Notes",
	path_node: "Learning Paths",
	graph_node: "Graph nodes",
};

const FTS_DEBOUNCE_MS = 120;

/** Live shortcut glyph for a registry action (Twig parity): the user's
 *  saved override winning over the registry default, formatted for
 *  display — never a hard-coded glyph. */
function liveShortcutForAction(actionId: KeyAction): string | null {
	const binding = bindingForAction(actionId);
	return binding ? formatBinding(binding) : null;
}

function resolveShortcutsMap(): Record<string, string | null> {
	return {
		"new-session": liveShortcutForAction("new-session"),
		"open-settings": liveShortcutForAction("open-settings"),
	};
}

export function builtInPaletteActions(shortcuts: Partial<Record<string, string | null>> = {}): PaletteItem[] {
	return [
		{
			id: "action:new-teach",
			category: "action",
			title: "New Teach session",
			badge: "Action",
			shortcut: shortcuts["new-session"] ?? null,
			iconKey: "new-teach",
			searchFields: ["New Teach session", "create teach chat lesson"],
			execution: { kind: "route", href: "/chat/new" },
		},
		{
			id: "action:new-practice",
			category: "action",
			title: "New Practice session",
			badge: "Action",
			iconKey: "new-practice",
			searchFields: ["New Practice session", "quiz drill exercises"],
			execution: { kind: "route", href: "/chat/new?mode=practice" },
		},
		{
			id: "action:mistakes",
			category: "action",
			title: "Mistakes",
			badge: "Page",
			iconKey: "mistakes",
			searchFields: ["Mistakes", "errors wrong misses review"],
			execution: { kind: "route", href: "/mistakes" },
		},
		{
			id: "action:readings",
			category: "action",
			title: "Readings",
			badge: "Page",
			iconKey: "readings",
			searchFields: ["Readings", "library companion primer overview recap"],
			execution: { kind: "route", href: "/readings" },
		},
		{
			id: "action:learning-paths",
			category: "action",
			title: "Learning Paths",
			badge: "Page",
			iconKey: "paths",
			searchFields: ["Learning Paths", "curriculum roadmap syllabus modules"],
			execution: { kind: "route", href: "/paths" },
		},
		{
			id: "action:open-settings",
			category: "action",
			title: "Open Settings",
			badge: "Action",
			shortcut: shortcuts["open-settings"] ?? null,
			iconKey: "settings",
			searchFields: ["Open Settings", "preferences config appearance models keyboard"],
			execution: { kind: "settings" },
		},
	];
}

function ftsSourceToCategory(source: FtsSearchResultSource): PaletteCategory {
	switch (source) {
		case "chat":
		case "message":
			return "chat";
		case "mistake":
			return "mistake";
		case "reading":
			return "reading";
		case "session_note":
			return "note";
		case "path_node":
			return "path_node";
		case "graph_node":
			return "graph_node";
	}
}

function ftsResultToPaletteItem(r: FtsResultPayload): PaletteItem {
	const category = ftsSourceToCategory(r.source);
	const href =
		r.href ??
		(r.source === "mistake"
			? mistakeHref(r.id)
			: r.source === "message" && r.chatId
				? chatMessageHref(r.chatId, r.id)
				: r.source === "session_note"
					? chatNoteHref(r.chatId ?? r.id)
					: r.source === "reading"
						? `/readings/${r.id}`
						: r.source === "path_node" && r.pathId
							? `/paths/${r.pathId}?node=${encodeURIComponent(r.id)}`
							: r.chatId
								? `/chat/${r.chatId}`
								: "/");

	const badge =
		r.source === "chat"
			? "Chat"
			: r.source === "message"
				? r.role === "user"
					? "You"
					: "Message"
				: r.source === "session_note"
					? "Note"
					: r.source === "mistake"
						? "Mistake"
						: r.source === "reading"
							? "Reading"
							: r.source === "path_node"
								? "Path node"
								: "Graph";

	return {
		id: `fts:${r.source}:${r.id}`,
		category,
		title: r.title?.trim() || r.snippet.replace(/<\/?mark>/g, "").slice(0, 80) || r.id,
		subtitle: r.subtitle,
		snippet: r.snippet,
		badge,
		searchFields: [r.title ?? "", r.subtitle ?? "", r.snippet],
		execution: { kind: "route", href },
	};
}

export function groupPaletteItems(items: readonly PaletteItem[]): PaletteSection[] {
	const buckets = new Map<PaletteCategory, PaletteItem[]>();
	for (const item of items) {
		const existing = buckets.get(item.category);
		if (existing) existing.push(item);
		else buckets.set(item.category, [item]);
	}
	return SECTION_ORDER.filter((category) => (buckets.get(category)?.length ?? 0) > 0).map((category) => ({
		category,
		label: SECTION_LABELS[category],
		items: buckets.get(category) ?? [],
	}));
}

/** Flat items in exact render (section) order — the single source of truth
 *  for index assignment, arrow-key bounds, and Enter execution. */
export function flattenPaletteSections(sections: readonly PaletteSection[]): PaletteItem[] {
	return sections.flatMap((section) => section.items);
}

const EMPTY_FTS_RESULTS: FtsResultPayload[] = [];

function renderHighlightedSnippet(raw: string): ReactNode {
	const parts = raw.split(/(<mark>.*?<\/mark>)/g);
	return parts.map((part, index) => {
		if (part.startsWith("<mark>") && part.endsWith("</mark>")) {
			return (
				<mark
					key={index}
					className="rounded-sm bg-accent px-0.5 font-medium text-foreground"
				>
					{part.slice(6, -7)}
				</mark>
			);
		}
		return <span key={index}>{part}</span>;
	});
}

function PaletteRowIcon({ item, active = false }: { item: PaletteItem; active?: boolean }) {
	const cls = `size-3.5 shrink-0 ${active ? "text-foreground" : "text-(--lh-text-2)"}`;
	if (item.category === "chat") return <MessageSquareIcon className={cls} />;
	if (item.category === "mistake") return <CircleXIcon className={cls} />;
	if (item.category === "reading") return <BookOpenIcon className={cls} />;
	if (item.category === "note") return <NotebookPenIcon className={cls} />;
	if (item.category === "path_node") return <CompassIcon className={cls} />;
	if (item.category === "graph_node") return <WaypointsIcon className={cls} />;
	if (item.category === "theme") return <PaletteIcon className={cls} />;
	switch (item.iconKey) {
		case "new-teach":
			return <PlusIcon className={cls} />;
		case "new-practice":
			return <DumbbellIcon className={cls} />;
		case "mistakes":
			return <CircleXIcon className={cls} />;
		case "readings":
			return <BookOpenIcon className={cls} />;
		case "paths":
			return <CompassIcon className={cls} />;
		case "settings":
			return <SettingsIcon className={cls} />;
		default:
			return <SparklesIcon className={cls} />;
	}
}

export interface CommandPaletteProps {
	initialOpen?: boolean;
	onOpenSettings?: () => void;
}

export function CommandPalette({ initialOpen = false, onOpenSettings }: CommandPaletteProps = {}) {
	const router = useRouter();
	const { open: openSettingsDialog } = useSettingsDialog();
	const { themes, activeTheme, delta, onAppearanceChange } = useAppearance();
	const openSettings = onOpenSettings ?? openSettingsDialog;

	const [open, setOpen] = useState(initialOpen);
	const [query, setQuery] = useState("");
	const [activeIndex, setActiveIndex] = useState(0);
	const [ftsResults, setFtsResults] = useState<FtsResultPayload[]>(EMPTY_FTS_RESULTS);
	const [searching, setSearching] = useState(false);
	const [shortcuts, setShortcuts] = useState<Record<string, string | null>>({});

	const inputRef = useRef<HTMLInputElement>(null);
	const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
	const pendingAfterCloseRef = useRef<PaletteExecution | null>(null);

	// Toggle on Mod+P (primary, Twig parity) — Mod+K stays as a secondary
	// alias (capture phase so it opens reliably across views) — and on the
	// custom lh:kbd-command-palette window event.
	const toggle = useCallback(() => {
		// No state updates inside an updater (impure updater → render loops
		// under concurrent/StrictMode double-invocation): compute the next
		// value from current state, then reset alongside it.
		const next = !open;
		if (next) {
			setQuery("");
			setFtsResults((prev) => (prev.length === 0 ? prev : EMPTY_FTS_RESULTS));
			setActiveIndex(0);
		}
		setOpen(next);
	}, [open]);

	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			const key = e.key.toLowerCase();
			if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && (key === "p" || key === "k")) {
				e.preventDefault();
				e.stopPropagation();
				toggle();
			}
		};
		window.addEventListener("keydown", onKeyDown, true);
		window.addEventListener(COMMAND_PALETTE_EVENT, toggle);
		return () => {
			window.removeEventListener("keydown", onKeyDown, true);
			window.removeEventListener(COMMAND_PALETTE_EVENT, toggle);
		};
	}, [toggle]);

	// Live shortcut glyphs from the registry, resolved on open and kept in
	// step if the keymap changes while the palette is up.
	useEffect(() => {
		if (!open) return;
		const syncShortcuts = () =>
			setShortcuts((prev) => {
				const next = resolveShortcutsMap();
				// Keep the previous object when values are unchanged so
				// actionItems/visibleItems memos don't churn every render.
				return prev["new-session"] === next["new-session"] && prev["open-settings"] === next["open-settings"] ? prev : next;
			});
		syncShortcuts();
		window.addEventListener(KEYMAP_CHANGED_EVENT, syncShortcuts);
		return () => window.removeEventListener(KEYMAP_CHANGED_EVENT, syncShortcuts);
	}, [open ]);

	// Debounced unified FTS5 search across chats, mistakes, readings, notes, and learning paths.
	useEffect(() => {
		const trimmed = query.trim();
		if (!open || !trimmed) {
			// Stable empty array + value-guarded setters: a fresh [] here on
			// every keystroke made visibleItems churn and fed the
			// active-index effect (React #185 loop).
			setFtsResults((prev) => (prev.length === 0 ? prev : EMPTY_FTS_RESULTS));
			setSearching((prev) => (prev ? false : prev));
			return;
		}
		const ac = new AbortController();
		setSearching((prev) => (prev ? prev : true));
		const timer = window.setTimeout(() => {
			fetch(`/api/fts-search?q=${encodeURIComponent(trimmed)}&limit=40`, {
				cache: "no-store",
				signal: ac.signal,
			})
				.then((res) => (res.ok ? (res.json() as Promise<{ results?: FtsResultPayload[] }>) : null))
				.then((data) => {
					if (!ac.signal.aborted) {
						const results = Array.isArray(data?.results) ? data.results : EMPTY_FTS_RESULTS;
						setFtsResults((prev) => (results.length === 0 && prev.length === 0 ? prev : results));
					}
				})
				.catch(() => {
					if (!ac.signal.aborted) setFtsResults((prev) => (prev.length === 0 ? prev : EMPTY_FTS_RESULTS));
				})
				.finally(() => {
					if (!ac.signal.aborted) setSearching((prev) => (prev ? false : prev));
				});
		}, FTS_DEBOUNCE_MS);

		return () => {
			window.clearTimeout(timer);
			ac.abort();
		};
	}, [open, query]);

	const actionItems = useMemo(() => builtInPaletteActions(shortcuts), [shortcuts]);

	const themeItems = useMemo<PaletteItem[]>(() => {
		return themes.map((theme) => ({
			id: `theme:${theme.id}`,
			category: "theme",
			title: `Switch theme: ${theme.name}`,
			badge: activeTheme.id === theme.id ? "Active" : theme.mode,
			searchFields: ["theme", "switch theme", "appearance", "color", theme.name, theme.mode],
			execution: { kind: "theme", themeId: theme.id, mode: theme.mode },
		}));
	}, [themes, activeTheme.id]);

	const visibleItems = useMemo<PaletteItem[]>(() => {
		const trimmed = query.trim();
		if (!trimmed) {
			// Themes are gated behind a query: on the empty-query list they
			// flooded and clipped the actions. With a query they surface
			// only through the fuzzy match below (e.g. "theme" or a name).
			return [...actionItems];
		}

		const scoredLocal: Array<{ item: PaletteItem; score: number }> = [];
		for (const item of [...actionItems, ...themeItems]) {
			const score = fuzzyScore(trimmed, ...item.searchFields);
			if (score !== null) scoredLocal.push({ item, score });
		}
		scoredLocal.sort((a, b) => b.score - a.score);

		const remoteItems = ftsResults.map(ftsResultToPaletteItem);
		return [...scoredLocal.map((entry) => entry.item), ...remoteItems];
	}, [actionItems, themeItems, query, ftsResults]);

	const sections = useMemo(() => groupPaletteItems(visibleItems), [visibleItems]);

	// Single flat list in exact render order. Index assignment, arrow-key
	// bounds, and Enter all use this — never the ungrouped visibleItems.
	const orderedItems = useMemo(() => flattenPaletteSections(sections), [sections]);

	// Clamp during render instead of an effect: the old effect called
	// setActiveIndex whenever visibleItems.length changed, which fought
	// render/onChange state updates and could loop (React #185).
	const safeActiveIndex = orderedItems.length === 0 ? 0 : Math.min(activeIndex, orderedItems.length - 1);

	useEffect(() => {
		if (!open || orderedItems.length === 0) return;
		itemRefs.current[safeActiveIndex]?.scrollIntoView?.({ block: "nearest" });
	}, [open, safeActiveIndex, orderedItems.length]);

	const applyThemePreset = useCallback(
		(themeId: string, mode: Theme["mode"]) => {
			const nextAppearance: AppearanceSettings = {
				...(delta ?? {}),
				theme: themeId,
				mode,
			};
			onAppearanceChange(nextAppearance);
			void fetch("/api/settings/appearance", {
				method: "PUT",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(nextAppearance),
			}).catch(() => {});
		},
		[delta, onAppearanceChange],
	);

	useEffect(() => {
		if (open) return;
		const pending = pendingAfterCloseRef.current;
		if (!pending) return;
		pendingAfterCloseRef.current = null;
		if (pending.kind === "settings") {
			openSettings();
		} else if (pending.kind === "theme") {
			applyThemePreset(pending.themeId, pending.mode);
		}
	}, [open, openSettings, applyThemePreset]);

	const executeItem = useCallback(
		(item: PaletteItem) => {
			const exec = item.execution;
			if (exec.kind === "route") {
				setOpen(false);
				router.push(exec.href);
				return;
			}
			pendingAfterCloseRef.current = exec;
			setOpen(false);
		},
		[router],
	);

	const onInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
		if (e.key === "ArrowDown") {
			if (orderedItems.length === 0) return;
			e.preventDefault();
			setActiveIndex((i) => (Math.min(i, orderedItems.length - 1) + 1) % orderedItems.length);
			return;
		}
		if (e.key === "ArrowUp") {
			if (orderedItems.length === 0) return;
			e.preventDefault();
			setActiveIndex((i) => (Math.min(i, orderedItems.length - 1) - 1 + orderedItems.length) % orderedItems.length);
			return;
		}
		if (e.key === "Enter") {
			const item = orderedItems[safeActiveIndex];
			if (!item) return;
			e.preventDefault();
			executeItem(item);
		}
	};

	let flatOffset = 0;

	return (
		<HostDialog
			open={open}
			onClose={() => {
				setOpen(false);
				return "closed";
			}}
			initialFocusRef={inputRef}
			aria-label="Command palette"
			backdropProps={{
				"data-testid": "command-palette-backdrop",
				className: "fixed inset-0 z-50 flex items-start justify-center bg-background/80 px-4 pt-[14vh]",
			}}
			frame={
				<div
					data-testid="command-palette"
					className="lh-surface-dialog w-full max-w-xl overflow-hidden rounded-xl border bg-card"
					onClick={(e) => e.stopPropagation()}
				/>
			}
		>
			<div className="group flex items-center gap-2 border-b border-border px-3 py-2.5 transition-colors focus-within:border-ring">
				<SearchIcon className="size-4 shrink-0 text-(--lh-text-2) transition-colors group-focus-within:text-foreground" />
				<input
					ref={inputRef}
					type="text"
					data-testid="command-palette-input"
					value={query}
					onChange={(e) => {
						setQuery(e.target.value);
						setActiveIndex(0);
					}}
					onKeyDown={onInputKeyDown}
					placeholder="Jump to session, reading, graph node, or action…"
					aria-label="Command palette search"
					spellCheck={false}
					className="w-full min-w-0 bg-transparent text-sm text-foreground outline-none placeholder:text-(--lh-text-2)"
				/>
				<kbd className="shrink-0 rounded border border-border bg-background px-1.5 py-0.5 font-mono text-xs font-medium text-(--lh-text-2) opacity-70">
					Esc
				</kbd>
			</div>

			<div
				data-testid="command-palette-list"
				role="listbox"
				aria-label="Command palette results"
				className="max-h-[60vh] overflow-y-auto p-1.5"
			>
				{orderedItems.length === 0 ? (
					<div data-testid="command-palette-empty" className="px-3 py-8 text-center text-sm text-(--lh-text-2)">
						{searching ? "Searching…" : "No matching chats, mistakes, readings, notes, paths, or actions."}
					</div>
				) : (
					sections.map((section) => {
						const startIdx = flatOffset;
						flatOffset += section.items.length;
						return (
							<div key={section.category} className="mb-1.5 last:mb-0">
								<div className="px-2.5 pb-1 pt-1.5 font-ui text-xs font-semibold tracking-wide text-(--lh-text-2) opacity-70">
									{section.label}
								</div>
								<div className="flex flex-col gap-0.5">
									{section.items.map((item, localIdx) => {
										const idx = startIdx + localIdx;
										const active = idx === safeActiveIndex;
										return (
											<button
												key={item.id}
												ref={(el) => {
													itemRefs.current[idx] = el;
												}}
												type="button"
												role="option"
												aria-selected={active}
												data-testid="command-palette-item"
												data-active={active ? "true" : undefined}
												data-category={item.category}
												onMouseEnter={() => setActiveIndex(idx)}
												onClick={() => executeItem(item)}
												className={`flex w-full items-center gap-2.5 rounded-lg border-l-2 px-2.5 py-2 text-left text-xs transition-colors ${
													active
														? "border-l-primary bg-accent font-medium text-foreground shadow-xs ring-1 ring-foreground/20"
														: "border-l-transparent text-foreground/90 hover:bg-accent/60"
												}`}
											>
												<PaletteRowIcon item={item} active={active} />
												<span className="min-w-0 flex-1">
													<span className={`block truncate font-prose text-sm leading-snug ${active ? "font-medium" : ""}`}>
														{item.title}
													</span>
													{item.snippet ? (
														<span className={`block truncate text-xs ${active ? "text-foreground/80" : "text-(--lh-text-2) opacity-70"}`}>
															{renderHighlightedSnippet(item.snippet)}
														</span>
													) : item.subtitle ? (
														<span className={`block truncate text-xs ${active ? "text-foreground/80" : "text-(--lh-text-2) opacity-70"}`}>
															{item.subtitle}
														</span>
													) : null}
												</span>
												{active && (
													<kbd aria-hidden="true" className="shrink-0 rounded-sm bg-primary px-1.5 py-0.5 font-mono text-xs font-medium text-primary-foreground">
														↵
													</kbd>
												)}
												{item.badge && (
													<span className={`lh-surface-sunken shrink-0 rounded-sm px-1.5 py-0.5 font-ui text-xs font-medium ${active ? "text-foreground" : "text-(--lh-text-2) opacity-70"}`}>
														{item.badge}
													</span>
												)}
												{item.shortcut && (
													<kbd className={`shrink-0 rounded-sm border border-border bg-background px-1.5 py-0.5 font-mono text-xs font-medium tabular-nums ${active ? "text-foreground" : "text-(--lh-text-2) opacity-70"}`}>
														{item.shortcut}
													</kbd>
												)}
											</button>
										);
									})}
								</div>
							</div>
						);
					})
				)}
			</div>

			<div className="flex items-center justify-between border-t border-border/70 px-3 py-1.5 font-ui text-xs text-(--lh-text-2) opacity-70">
				<span className="flex items-center gap-2">
					<KeyboardIcon className="size-3" />
					<span>↑↓ navigate · ↵ select · Esc close</span>
				</span>
				{searching && <span className="tabular-nums">Searching…</span>}
			</div>
		</HostDialog>
	);
}
