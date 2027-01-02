"use client";

/**
 * Profile chrome: the compact sidebar-footer quick switcher (upward popover),
 * the collapsed-header button that keeps switching one click away when the
 * sidebar is closed, and the manager modal (fuzzy search, create/clone,
 * rename, archive, restore, permanent delete).
 *
 * Uses Learn's existing icons (`components/icons.tsx`), surfaces
 * (`lh-surface-pop`, `lh-surface-dialog`), and interaction layers.
 */

import { useEffect, useId, useRef, useState } from "react";
import type { ArchivedProfileRecord, CreateProfileMode, ProfileSummary } from "@/src/core";
import { HostDialog } from "@/components/host-dialog";
import {
	ArchiveIcon,
	CheckIcon,
	ChevronDownIcon,
	ChevronUpIcon,
	LayersIcon,
	PlusIcon,
	RotateCcwIcon,
	Trash2Icon,
} from "@/components/icons";
import { InteractionLayersProvider, useOptionalInteractionLayers } from "@/components/interaction-layers";
import { MenuShell } from "@/components/menu-shell";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/hint";
import { Input } from "@/components/ui/input";
import { useOptionalProfiles, type ProfileManagerTab, type ProfilesContextValue } from "@/components/profiles";
import { cn } from "@/lib/utils";

/** Subsequence fuzzy match (same rule as sidebar search): every character of
 *  `query` must appear in order inside `text`. */
export function fuzzyProfileMatch(query: string, text: string): boolean {
	const q = query.trim().toLowerCase();
	if (!q) return true;
	const haystack = text.toLowerCase();
	let qi = 0;
	for (const ch of haystack) {
		if (ch === q[qi]) qi++;
		if (qi >= q.length) return true;
	}
	return qi >= q.length;
}

function countsLabel(p: ProfileSummary): string | null {
	if (typeof p.sessionCount !== "number" || !Number.isFinite(p.sessionCount)) return null;
	if (typeof p.nodeCount !== "number" || !Number.isFinite(p.nodeCount)) return null;
	return `${p.sessionCount} ${p.sessionCount === 1 ? "session" : "sessions"} · ${p.nodeCount} ${p.nodeCount === 1 ? "node" : "nodes"}`;
}

function formatArchivedDate(iso: string): string {
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return iso;
	const yyyy = date.getFullYear();
	const mm = String(date.getMonth() + 1).padStart(2, "0");
	const dd = String(date.getDate()).padStart(2, "0");
	return `${yyyy}-${mm}-${dd}`;
}

function useResolvedProfileState(override?: Partial<ProfilesContextValue> | null): ProfilesContextValue {
	const noopFail = async () => ({ ok: false as const, error: "Profiles are unavailable.", busyReasons: [] });
	const ctx = useOptionalProfiles();
	const merged: Partial<ProfilesContextValue> = { ...(ctx ?? {}), ...(override ?? {}) };
	return {
		activeId: merged.activeId ?? "default",
		epoch: merged.epoch ?? 0,
		profiles: merged.profiles ?? [],
		archived: merged.archived ?? [],
		loading: merged.loading ?? false,
		error: merged.error ?? null,
		busyReasons: merged.busyReasons ?? [],
		modalOpen: merged.modalOpen ?? false,
		modalTab: merged.modalTab ?? "profiles",
		openModal: merged.openModal ?? (() => {}),
		closeModal: merged.closeModal ?? (() => {}),
		switchProfile: merged.switchProfile ?? (async () => noopFail()),
		createProfile: merged.createProfile ?? (async () => noopFail()),
		renameProfile: merged.renameProfile ?? (async () => noopFail()),
		archiveProfile: merged.archiveProfile ?? (async () => noopFail()),
		restoreProfile: merged.restoreProfile ?? (async () => noopFail()),
		permanentlyDeleteProfile: merged.permanentlyDeleteProfile ?? (async (archiveId: string) => ({ ok: true as const, archiveId })),
		refresh: merged.refresh ?? (async () => {}),
	};
}

function activeProfileOf(state: Pick<ProfilesContextValue, "activeId" | "profiles">): ProfileSummary | undefined {
	return state.profiles.find((p) => p.id === state.activeId) ?? state.profiles.find((p) => p.active);
}

// ─── ProfileSwitcher (expanded sidebar footer) ──────────────────────────────

export interface ProfileSwitcherProps {
	state?: Partial<ProfilesContextValue> | null;
}

export function ProfileSwitcher(props: ProfileSwitcherProps = {}) {
	const controller = useOptionalInteractionLayers();
	if (!controller) {
		return (
			<InteractionLayersProvider>
				<ProfileSwitcherInner {...props} />
			</InteractionLayersProvider>
		);
	}
	return <ProfileSwitcherInner {...props} />;
}

function ProfileSwitcherInner({ state: override }: ProfileSwitcherProps) {
	const ctx = useOptionalProfiles();
	const state = useResolvedProfileState(override);
	const [menuOpen, setMenuOpen] = useState(false);
	const [busyError, setBusyError] = useState<string | null>(null);
	const [busyReasons, setBusyReasons] = useState<string[]>([]);
	const anchorRef = useRef<HTMLButtonElement>(null);

	if (!ctx && !override) return null;

	const active = activeProfileOf(state);
	const activeName = active?.name ?? (state.activeId === "default" ? "Default" : state.activeId);

	const doSwitch = async (p: ProfileSummary) => {
		if (p.active || p.id === state.activeId) {
			setMenuOpen(false);
			return;
		}
		const result = await state.switchProfile(p.id);
		if (!result.ok) {
			setBusyError(result.error);
			setBusyReasons(result.busyReasons);
			return;
		}
		setBusyError(null);
		setBusyReasons([]);
		setMenuOpen(false);
	};

	return (
		<div className="min-w-0 flex-1">
			<button
				ref={anchorRef}
				type="button"
				data-testid="profile-switcher-trigger"
				aria-haspopup="menu"
				aria-expanded={menuOpen}
				aria-label={`Switch profile: ${activeName}`}
				title={`Profile: ${activeName}`}
				onClick={() => {
					setBusyError(null);
					setBusyReasons([]);
					setMenuOpen((v) => {
						const next = !v;
						if (next) void state.refresh();
						return next;
					});
				}}
				className="flex max-w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
			>
				<LayersIcon className="size-3.5 shrink-0" aria-hidden="true" />
				<span className="truncate">{activeName}</span>
				{menuOpen
					? <ChevronUpIcon className="size-3 shrink-0" aria-hidden="true" />
					: <ChevronDownIcon className="size-3 shrink-0" aria-hidden="true" />}
			</button>
			{menuOpen && (
				<MenuShell
					anchorRef={anchorRef}
					testid="profile-switcher-menu"
					menuLabel="Profiles"
					preferredSide="up"
					align="left"
					menuClass="lh-surface-pop flex w-68 flex-col gap-0.5 rounded-xl border border-(--lh-border-subtle) bg-card p-1.5 text-xs"
					onClose={() => {
						setMenuOpen(false);
						return "closed";
					}}
				>
					{state.profiles.map((p) => {
						const isActive = p.active || p.id === state.activeId;
						const counts = countsLabel(p);
						return (
							<button
								key={p.id}
								type="button"
								data-testid={`profile-menu-switch-${p.id}`}
								aria-label={isActive ? `${p.name} (active)` : `Switch to ${p.name}`}
								onClick={() => void doSwitch(p)}
								className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-foreground transition-colors hover:bg-accent"
							>
								<span className="flex w-3.5 shrink-0 justify-center text-foreground">
									{isActive && <CheckIcon className="size-3.5" aria-label="Active profile" />}
								</span>
								<span className="min-w-0 flex-1">
									<span className="block truncate">{p.name}</span>
									{counts && <span className="block truncate text-[11px] text-muted-foreground">{counts}</span>}
								</span>
							</button>
						);
					})}
					{(busyError || busyReasons.length > 0) && (
						<div
							role="alert"
							data-testid="profile-switcher-busy"
							className="mx-1 my-1 rounded-md border border-destructive/40 bg-destructive/10 px-2 py-1.5 text-destructive"
						>
							<div>
								{busyReasons.length > 0
									? "Finish or stop active work before switching profiles:"
									: busyError}
							</div>
							{busyReasons.map((reason) => (
								<div key={reason} className="mt-0.5 text-[11px]">{reason}</div>
							))}
						</div>
					)}
					<div className="my-1 border-t border-(--lh-border-subtle)" aria-hidden="true" />
					<button
						type="button"
						data-testid="profile-new"
						onClick={() => {
							setMenuOpen(false);
							state.openModal("create");
						}}
						className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
					>
						<PlusIcon className="size-3.5 shrink-0" aria-hidden="true" />
						New profile…
					</button>
					<button
						type="button"
						data-testid="profile-manage"
						onClick={() => {
							setMenuOpen(false);
							state.openModal("profiles");
						}}
						className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
					>
						<LayersIcon className="size-3.5 shrink-0" aria-hidden="true" />
						Manage profiles…
					</button>
				</MenuShell>
			)}
		</div>
	);
}

// ─── CollapsedProfileButton (beside SidebarToggle when collapsed) ────────────

/** Compact icon button shown beside `SidebarToggle` while the sidebar is closed,
 *  so switching profiles stays one click away without reopening the sidebar. */
export function CollapsedProfileButton() {
	const ctx = useOptionalProfiles();
	if (!ctx) return null;
	const active = activeProfileOf(ctx);
	const name = active?.name ?? (ctx.activeId === "default" ? "Default" : ctx.activeId);
	return (
		<Hint label={`Profile: ${name}`} action="switch-profile" side="bottom">
			<Button
				type="button"
				variant="ghost"
				size="icon"
				data-testid="profile-collapsed-button"
				aria-label={`Profile: ${name}`}
				onClick={() => ctx.openModal("profiles")}
				className="lh-no-drag shrink-0"
			>
				<LayersIcon className="size-4" aria-hidden="true" />
			</Button>
		</Hint>
	);
}

// ─── ProfileManagerModal ────────────────────────────────────────────────────

export interface ProfileManagerModalProps {
	open?: boolean;
	onClose?: () => void;
	initialTab?: ProfileManagerTab;
	state?: Partial<ProfilesContextValue> | null;
}

export function ProfileManagerModal(props: ProfileManagerModalProps = {}) {
	const controller = useOptionalInteractionLayers();
	if (!controller) {
		return (
			<InteractionLayersProvider>
				<ProfileManagerModalInner {...props} />
			</InteractionLayersProvider>
		);
	}
	return <ProfileManagerModalInner {...props} />;
}

const CREATE_MODE_OPTIONS: { value: CreateProfileMode; label: string; hint: string }[] = [
	{ value: "fresh", label: "Start fresh", hint: "An empty profile with no sessions or graph nodes." },
	{ value: "copy-settings", label: "Copy settings & themes", hint: "Carry over preferences and themes without sessions." },
	{ value: "clone", label: "Clone existing profile", hint: "Copy sessions, graph, notes, attachments, settings, and themes." },
];

function ProfileManagerModalInner(props: ProfileManagerModalProps) {
	const state = useResolvedProfileState(props.state);
	const headingId = useId();
	const open = props.open ?? state.modalOpen;
	const initialTab: ProfileManagerTab = props.initialTab ?? state.modalTab;
	const close = props.onClose ?? state.closeModal;

	const [view, setView] = useState<"list" | "create">(initialTab === "create" ? "create" : "list");
	const [query, setQuery] = useState("");
	const [localError, setLocalError] = useState<string | null>(null);
	const [localBusy, setLocalBusy] = useState<string[]>([]);
	const [busyAction, setBusyAction] = useState(false);
	const [renamingId, setRenamingId] = useState<string | null>(null);
	const [renameDraft, setRenameDraft] = useState("");
	const [archivingId, setArchivingId] = useState<string | null>(null);
	const [deletingArchiveId, setDeletingArchiveId] = useState<string | null>(null);
	const [deleteConfirm, setDeleteConfirm] = useState("");
	const [createName, setCreateName] = useState("");
	const [createMode, setCreateMode] = useState<CreateProfileMode>("fresh");
	const [createSourceId, setCreateSourceId] = useState("");

	useEffect(() => {
		if (!open) return;
		setView(initialTab === "create" ? "create" : "list");
		setQuery("");
		setLocalError(null);
		setLocalBusy([]);
		setRenamingId(null);
		setArchivingId(null);
		setDeletingArchiveId(null);
		setDeleteConfirm("");
		setCreateName("");
		setCreateMode("fresh");
		setCreateSourceId(state.activeId);
		// Intentionally only reset on the open/tab transition so polling/refreshes
		// never wipe the user's in-progress typing.
	}, [open, initialTab]);

	useEffect(() => {
		if (createSourceId) return;
		if (state.profiles.some((p) => p.id === state.activeId)) setCreateSourceId(state.activeId);
		else if (state.profiles[0]) setCreateSourceId(state.profiles[0].id);
	}, [state.activeId, state.profiles, createSourceId]);

	const busyReasons = localBusy.length > 0 ? localBusy : state.busyReasons;
	const bannerError = localError ?? (busyReasons.length === 0 ? state.error : null);

	const noteFailure = (error: string, reasons: string[]) => {
		setLocalError(error);
		setLocalBusy(reasons);
	};
	const clearFailure = () => {
		setLocalError(null);
		setLocalBusy([]);
	};

	const doSwitch = async (id: string) => {
		if (busyAction) return;
		setBusyAction(true);
		clearFailure();
		try {
			const result = await state.switchProfile(id);
			if (!result.ok) noteFailure(result.error, result.busyReasons);
		} finally {
			setBusyAction(false);
		}
	};

	const doRename = async (p: ProfileSummary) => {
		const name = renameDraft.trim();
		if (!name || name === p.name) {
			setRenamingId(null);
			return;
		}
		if (busyAction) return;
		setBusyAction(true);
		clearFailure();
		try {
			const result = await state.renameProfile(p.id, name);
			if (!result.ok) {
				noteFailure(result.error, result.busyReasons);
				return;
			}
			setRenamingId(null);
		} finally {
			setBusyAction(false);
		}
	};

	const doArchive = async (id: string) => {
		if (busyAction) return;
		setBusyAction(true);
		clearFailure();
		try {
			const result = await state.archiveProfile(id);
			if (!result.ok) {
				noteFailure(result.error, result.busyReasons);
				return;
			}
			setArchivingId(null);
		} finally {
			setBusyAction(false);
		}
	};

	const doCreate = async (switchTo: boolean) => {
		const name = createName.trim();
		if (!name) {
			noteFailure("Give the new profile a name.", []);
			return;
		}
		if (busyAction) return;
		setBusyAction(true);
		clearFailure();
		try {
			const result = await state.createProfile(
				{
					name,
					mode: createMode,
					sourceId: createMode === "fresh" ? undefined : createSourceId || undefined,
				},
				{ switchTo },
			);
			if (!result.ok) {
				noteFailure(result.error, result.busyReasons);
				return;
			}
			if (result.switchResult && !result.switchResult.ok) {
				setCreateName("");
				setView("list");
				noteFailure(
					`Created "${result.profile.name}", but could not switch yet: ${result.switchResult.error}`,
					result.switchResult.busyReasons,
				);
				return;
			}
			if (result.switchResult?.ok) return;
			setCreateName("");
			setView("list");
		} finally {
			setBusyAction(false);
		}
	};

	const doRestore = async (archiveId: string) => {
		if (busyAction) return;
		setBusyAction(true);
		clearFailure();
		try {
			const result = await state.restoreProfile(archiveId);
			if (!result.ok) noteFailure(result.error, result.busyReasons);
		} finally {
			setBusyAction(false);
		}
	};

	const doPermanentDelete = async (a: ArchivedProfileRecord) => {
		if (busyAction) return;
		setBusyAction(true);
		clearFailure();
		try {
			const result = await state.permanentlyDeleteProfile(a.archiveId);
			if (!result.ok) {
				noteFailure(result.error, result.busyReasons);
				return;
			}
			setDeletingArchiveId(null);
			setDeleteConfirm("");
		} finally {
			setBusyAction(false);
		}
	};

	const filtered = state.profiles.filter((p) => fuzzyProfileMatch(query, p.name) || fuzzyProfileMatch(query, p.id));

	return (
		<HostDialog
			open={open}
			onClose={() => {
				close();
				return "closed";
			}}
			aria-labelledby={headingId}
			backdropProps={{
				"data-testid": "profile-manager-modal",
				className: "fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4",
			}}
			frame={
				<div
					className="lh-surface-dialog max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-(--lh-border-subtle) bg-card p-5"
					onClick={(e) => e.stopPropagation()}
				/>
			}
		>
			<div className="flex flex-col gap-4">
				<div className="flex items-start justify-between gap-3">
					<div className="min-w-0 flex-1">
						<h2 id={headingId} className="text-base font-medium text-card-foreground">
							{view === "create" ? "New profile" : "Profiles"}
						</h2>
						{view === "list" && (
							<Input
								type="text"
								data-testid="profile-search"
								value={query}
								onChange={(e) => setQuery(e.target.value)}
								placeholder="Search profiles…"
								aria-label="Search profiles"
								className="mt-2 h-8 text-sm"
							/>
						)}
					</div>
					<div className="flex shrink-0 items-center gap-2">
						{view === "list" && (
							<Button
								type="button"
								size="sm"
								disabled={busyAction}
								data-testid="profile-new-button"
								onClick={() => {
									clearFailure();
									setView("create");
								}}
							>
								<PlusIcon className="size-3.5" aria-hidden="true" />
								New profile
							</Button>
						)}
						<Button type="button" variant="ghost" size="sm" data-testid="profile-close" onClick={() => close()}>
							Close
						</Button>
					</div>
				</div>

				{(bannerError || busyReasons.length > 0) && (
					<div
						role="alert"
						data-testid={busyReasons.length > 0 ? "profile-busy-alert" : "profile-action-error"}
						className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
					>
						<div>
							{busyReasons.length > 0
								? "Finish or stop active work before continuing:"
								: bannerError}
						</div>
						{busyReasons.length > 0 && (
							<ul className="mt-1 list-disc pl-5 text-xs">
								{busyReasons.map((reason) => (
									<li key={reason}>{reason}</li>
								))}
							</ul>
						)}
					</div>
				)}

				{view === "create" ? (
					<form
						className="flex flex-col gap-4"
						data-testid="profile-create-panel"
						onSubmit={(e) => {
							e.preventDefault();
							void doCreate(true);
						}}
					>
						<div>
							<label htmlFor="profile-create-name" className="mb-1 block text-sm text-card-foreground">
								Name
							</label>
							<Input
								autoFocus
								type="text"
								id="profile-create-name"
								data-testid="profile-create-name"
								value={createName}
								disabled={busyAction}
								onChange={(e) => setCreateName(e.target.value)}
								placeholder="e.g. Linear Algebra"
								className="h-9 text-sm"
							/>
						</div>

						<fieldset>
							<legend className="mb-1.5 text-sm text-card-foreground">How should it start?</legend>
							<div className="flex flex-col gap-1.5">
								{CREATE_MODE_OPTIONS.map((option) => (
									<label
										key={option.value}
										className={cn(
											"flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-sm transition-colors hover:bg-accent",
											createMode === option.value
												? "border-border bg-accent text-accent-foreground"
												: "border-border/60 text-muted-foreground",
										)}
									>
										<input
											type="radio"
											name="profile-create-mode"
											value={option.value}
											data-testid={`profile-create-mode-${option.value}`}
											checked={createMode === option.value}
											disabled={busyAction}
											onChange={() => setCreateMode(option.value)}
											className="mt-0.5"
										/>
										<span>
											<span className="block text-foreground">{option.label}</span>
											<span className="block text-xs text-muted-foreground">{option.hint}</span>
										</span>
									</label>
								))}
							</div>
						</fieldset>

						{createMode !== "fresh" && (
							<div>
								<label htmlFor="profile-create-source" className="mb-1 block text-sm text-card-foreground">
									Source profile
								</label>
								<select
									id="profile-create-source"
									data-testid="profile-create-source"
									value={createSourceId}
									disabled={busyAction}
									onChange={(e) => setCreateSourceId(e.target.value)}
									className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground"
								>
									{state.profiles.map((p) => (
										<option key={p.id} value={p.id}>{p.name}</option>
									))}
								</select>
								<p className="mt-1.5 text-xs text-muted-foreground">
									Folder access permissions are never copied to the new profile. API keys remain globally shared across all profiles.
								</p>
							</div>
						)}

						<div className="flex flex-wrap items-center gap-2">
							<Button
								type="submit"
								size="sm"
								disabled={busyAction || !createName.trim()}
								data-testid="profile-create-switch-submit"
							>
								Create &amp; switch
							</Button>
							<Button
								type="button"
								variant="outline"
								size="sm"
								disabled={busyAction || !createName.trim()}
								data-testid="profile-create-submit"
								onClick={() => void doCreate(false)}
							>
								Create
							</Button>
							<Button
								type="button"
								variant="ghost"
								size="sm"
								disabled={busyAction}
								data-testid="profile-create-back"
								onClick={() => {
									clearFailure();
									setView("list");
								}}
							>
								Back to profiles
							</Button>
						</div>
					</form>
				) : (
					<>
						{state.loading && state.profiles.length === 0 ? (
							<div className="text-sm text-muted-foreground">Loading profiles…</div>
						) : filtered.length === 0 ? (
							<div className="text-sm text-muted-foreground">
								{query.trim() ? "No profiles match your search." : "No profiles yet."}
							</div>
						) : (
							<div className="flex flex-col gap-2">
								{filtered.map((p) => {
									const isActive = p.active || p.id === state.activeId;
									const isDefault = p.isDefault || p.id === "default";
									return (
										<div
											key={p.id}
											data-testid={`profile-row-${p.id}`}
											className="rounded-lg border border-border bg-background px-3 py-2.5"
										>
											<div className="flex flex-wrap items-center justify-between gap-2">
												<div className="flex min-w-0 flex-wrap items-center gap-2">
													<span className="min-w-0 truncate text-sm font-medium text-foreground">{p.name}</span>
													{isActive && (
														<span className="rounded-full border border-border bg-accent px-1.5 py-0.5 text-[11px] uppercase tracking-wider text-accent-foreground">
															Active
														</span>
													)}
												</div>
												{countsLabel(p) && (
													<span className="text-xs text-muted-foreground">{countsLabel(p)}</span>
												)}
											</div>
											<div className="mt-2 flex flex-wrap items-center gap-1.5">
												{!isActive && (
													<Button
														type="button"
														size="sm"
														disabled={busyAction}
														data-testid={`profile-switch-${p.id}`}
														aria-label={`Switch to ${p.name}`}
														onClick={() => void doSwitch(p.id)}
													>
														Switch
													</Button>
												)}
												<Button
													type="button"
													variant="outline"
													size="sm"
													disabled={busyAction}
													data-testid={`profile-rename-${p.id}`}
													onClick={() => {
														setRenamingId(p.id);
														setRenameDraft(p.name);
														setArchivingId(null);
														clearFailure();
													}}
												>
													Rename
												</Button>
												<Button
													type="button"
													variant="ghost"
													size="sm"
													disabled={busyAction || isDefault || isActive}
													data-testid={`profile-archive-${p.id}`}
													title={
														isDefault
															? "The default profile cannot be archived"
															: isActive
																? "Switch to another profile first"
																: `Archive ${p.name}`
													}
													onClick={() => {
														setArchivingId(p.id);
														setRenamingId(null);
														clearFailure();
													}}
													className="text-muted-foreground hover:text-foreground"
												>
													<ArchiveIcon className="size-3.5" aria-hidden="true" />
													Archive
												</Button>
											</div>
											{renamingId === p.id && (
												<div className="mt-2 flex items-center gap-1.5">
													<Input
														autoFocus
														type="text"
														data-testid="profile-rename-input"
														value={renameDraft}
														disabled={busyAction}
														onChange={(e) => setRenameDraft(e.target.value)}
														aria-label={`Rename ${p.name}`}
														className="h-8 flex-1 text-sm"
														onKeyDown={(e) => {
															if (e.key === "Enter") void doRename(p);
															if (e.key === "Escape") {
																e.stopPropagation();
																setRenamingId(null);
															}
														}}
													/>
													<Button
														type="button"
														size="sm"
														disabled={busyAction || !renameDraft.trim()}
														data-testid="profile-rename-save"
														onClick={() => void doRename(p)}
													>
														Save
													</Button>
													<Button
														type="button"
														variant="ghost"
														size="sm"
														disabled={busyAction}
														data-testid="profile-rename-cancel"
														onClick={() => setRenamingId(null)}
													>
														Cancel
													</Button>
												</div>
											)}
											{archivingId === p.id && (
												<div
													className="mt-2 rounded-md border border-border bg-accent/40 px-3 py-2 text-sm text-foreground"
													data-testid={`profile-archive-confirm-panel-${p.id}`}
												>
													<p>Archive &ldquo;{p.name}&rdquo;? It moves to Archived and can be restored later.</p>
													<div className="mt-2 flex items-center gap-1.5">
														<Button
															type="button"
															size="sm"
															variant="destructive"
															disabled={busyAction}
															data-testid={`profile-archive-confirm-${p.id}`}
															onClick={() => void doArchive(p.id)}
														>
															Archive profile
														</Button>
														<Button
															type="button"
															variant="ghost"
															size="sm"
															disabled={busyAction}
															data-testid={`profile-archive-cancel-${p.id}`}
															onClick={() => setArchivingId(null)}
														>
															Cancel
														</Button>
													</div>
												</div>
											)}
										</div>
									);
								})}
							</div>
						)}

						{state.archived.length > 0 && (
							<div className="flex flex-col gap-2 border-t border-(--lh-border-subtle) pt-3" data-testid="profile-archived-section">
								<h3 className="text-xs uppercase tracking-widest text-muted-foreground">Archived</h3>
								{state.archived.map((a) => (
									<div
										key={a.archiveId}
										data-testid={`profile-archived-row-${a.archiveId}`}
										className="rounded-lg border border-border/60 px-3 py-2.5"
									>
										<div className="flex flex-wrap items-center justify-between gap-2">
											<span className="min-w-0 truncate text-sm font-medium text-foreground">{a.name}</span>
											<span className="text-xs text-muted-foreground">Archived {formatArchivedDate(a.archivedAt)}</span>
										</div>
										<div className="mt-2 flex flex-wrap items-center gap-1.5">
											<Button
												type="button"
												variant="outline"
												size="sm"
												disabled={busyAction}
												data-testid={`profile-restore-${a.archiveId}`}
												onClick={() => void doRestore(a.archiveId)}
											>
												<RotateCcwIcon className="size-3.5" aria-hidden="true" />
												Restore
											</Button>
											<Button
												type="button"
												variant="ghost"
												size="sm"
												disabled={busyAction}
												data-testid={`profile-delete-permanent-${a.archiveId}`}
												onClick={() => {
													setDeletingArchiveId(a.archiveId);
													setDeleteConfirm("");
													clearFailure();
												}}
												className="text-destructive hover:text-destructive"
											>
												<Trash2Icon className="size-3.5" aria-hidden="true" />
												Delete permanently
											</Button>
										</div>
										{deletingArchiveId === a.archiveId && (
											<div className="mt-2 flex flex-col gap-1.5" data-testid={`profile-delete-confirm-panel-${a.archiveId}`}>
												<label htmlFor={`profile-delete-confirm-${a.archiveId}`} className="text-sm text-foreground">
													Type {a.name} to confirm permanent deletion.
												</label>
												<div className="flex flex-wrap items-center gap-1.5">
													<Input
														autoFocus
														type="text"
														id={`profile-delete-confirm-${a.archiveId}`}
														data-testid={`profile-delete-confirm-input-${a.archiveId}`}
														value={deleteConfirm}
														disabled={busyAction}
														onChange={(e) => setDeleteConfirm(e.target.value)}
														placeholder={a.name}
														aria-label={`Type ${a.name} to confirm`}
														className="h-8 flex-1 text-sm"
													/>
													<Button
														type="button"
														variant="destructive"
														size="sm"
														data-testid={`profile-delete-permanent-confirm-${a.archiveId}`}
														disabled={busyAction || deleteConfirm !== a.name}
														onClick={() => void doPermanentDelete(a)}
													>
														Delete permanently
													</Button>
													<Button
														type="button"
														variant="ghost"
														size="sm"
														disabled={busyAction}
														onClick={() => {
															setDeletingArchiveId(null);
															setDeleteConfirm("");
														}}
													>
														Cancel
													</Button>
												</div>
											</div>
										)}
									</div>
								))}
							</div>
						)}
					</>
				)}
			</div>
		</HostDialog>
	);
}
