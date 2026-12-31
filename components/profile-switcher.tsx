"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { MenuShell } from "@/components/menu-shell";
import {
	CheckIcon,
	ChevronDownIcon,
	ChevronUpIcon,
	LayersIcon,
	PencilIcon,
	PlusIcon,
	TrashIcon,
} from "@/components/icons";
import { cn } from "@/lib/utils";
import { mirrorActiveProfileKeyToLegacy, setActiveProfileId } from "@/client/profile-storage";

interface Profile {
	id: string;
	name: string;
	isDefault: boolean;
	createdAt: number;
}

interface ProfilesState {
	activeId: string;
	profiles: Profile[];
}

const FALLBACK: ProfilesState = {
	activeId: "",
	profiles: [{ id: "", name: "Default", isDefault: true, createdAt: 0 }],
};

async function readError(res: Response, fallback: string): Promise<string> {
	try {
		const body = (await res.json()) as { error?: unknown };
		if (typeof body?.error === "string" && body.error.trim()) return body.error;
	} catch {
		// Non-JSON error body — fall through to the local copy.
	}
	return fallback;
}

function asState(body: unknown): ProfilesState | null {
	if (!body || typeof body !== "object") return null;
	const b = body as { activeId?: unknown; profiles?: unknown };
	if (typeof b.activeId !== "string" || !Array.isArray(b.profiles)) return null;
	const profiles = b.profiles.filter(
		(p): p is Profile =>
			!!p && typeof p === "object" &&
			typeof (p as Profile).id === "string" &&
			typeof (p as Profile).name === "string",
	);
	return { activeId: b.activeId, profiles };
}

/**
 * Sidebar-footer profile switcher. Loading/unavailable reads degrade to a
 * lone "Default" trigger so a missing /api/profiles route never breaks the
 * sidebar. A successful switch does a full navigation to "/" — every client
 * cache, the sidebar session list, and the Knowledge Graph then reload from
 * the newly active profile's database.
 */
export function ProfileSwitcher() {
	const [state, setState] = useState<ProfilesState>(FALLBACK);
	const [open, setOpen] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const [renamingId, setRenamingId] = useState<string | null>(null);
	const [renameValue, setRenameValue] = useState("");
	const [deleteArmedId, setDeleteArmedId] = useState<string | null>(null);
	const [creating, setCreating] = useState(false);
	const [newName, setNewName] = useState("");
	const triggerRef = useRef<HTMLButtonElement>(null);

	const load = useCallback(async (signal?: AbortSignal) => {
		try {
			const res = await fetch("/api/profiles", { cache: "no-store", signal });
			if (!res.ok) return;
			const next = asState(await res.json().catch(() => null));
			if (next && next.profiles.length > 0) {
				setState(next);
				setActiveProfileId(next.activeId);
			}
		} catch {
			// Route unavailable (e.g. tests without the backend): keep the
			// graceful "Default" fallback rather than crashing the sidebar.
		}
	}, []);

	useEffect(() => {
		const controller = new AbortController();
		void load(controller.signal);
		return () => controller.abort();
	}, [load]);

	const activeProfile = state.profiles.find((p) => p.id === state.activeId);
	const activeName = activeProfile?.name ?? "Default";

	const close = useCallback(() => {
		setOpen(false);
		setError(null);
		setNotice(null);
		setRenamingId(null);
		setDeleteArmedId(null);
		setCreating(false);
		setNewName("");
	}, []);

	const toggle = () => {
		if (open) {
			close();
			return;
		}
		setError(null);
		setNotice(null);
		setOpen(true);
		void load();
	};

	const switchTo = useCallback(async (id: string): Promise<boolean> => {
		const res = await fetch("/api/profiles/switch", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ id }),
		});
		if (!res.ok) {
			const message = res.status === 409
				? await readError(res, "Finish active turns before switching profiles.")
				: await readError(res, "Could not switch profiles.");
			setError(message);
			return false;
		}
		const next = asState(await res.json().catch(() => null));
		if (next) setState(next);
		// Point profile-scoped storage at the new profile BEFORE the reload,
		// and re-sync the legacy theme-cache mirror index.html boots from —
		// otherwise the first paint after a switch flashes the old theme.
		setActiveProfileId(next?.activeId || id);
		mirrorActiveProfileKeyToLegacy("lh:theme-cache");
		window.location.assign("/");
		return true;
	}, []);

	const onSwitch = async (id: string) => {
		if (busy || id === state.activeId) {
			if (id === state.activeId) close();
			return;
		}
		setBusy(true);
		setError(null);
		setNotice(null);
		try {
			await switchTo(id);
		} catch {
			setError("Could not switch profiles.");
		} finally {
			setBusy(false);
		}
	};

	const commitRename = async (id: string) => {
		const name = renameValue.trim();
		if (!name || busy) return;
		setBusy(true);
		setError(null);
		try {
			const res = await fetch(`/api/profiles/${encodeURIComponent(id)}`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ name }),
			});
			if (!res.ok) {
				setError(await readError(res, "Could not rename profile."));
				return;
			}
			const next = asState(await res.json().catch(() => null));
			if (next) setState(next);
			setRenamingId(null);
		} catch {
			setError("Could not rename profile.");
		} finally {
			setBusy(false);
		}
	};

	const onDelete = async (id: string) => {
		if (busy) return;
		if (deleteArmedId !== id) {
			setDeleteArmedId(id);
			setError(null);
			return;
		}
		setBusy(true);
		setError(null);
		try {
			const res = await fetch(`/api/profiles/${encodeURIComponent(id)}`, { method: "DELETE" });
			if (!res.ok) {
				setError(await readError(res, "Could not delete profile."));
				setDeleteArmedId(null);
				return;
			}
			const next = asState(await res.json().catch(() => null));
			if (next) setState(next);
			setDeleteArmedId(null);
		} catch {
			setError("Could not delete profile.");
		} finally {
			setBusy(false);
		}
	};

	const onCreate = async () => {
		const name = newName.trim();
		if (!name || busy) return;
		setBusy(true);
		setError(null);
		setNotice(null);
		try {
			const res = await fetch("/api/profiles", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ name }),
			});
			if (!res.ok) {
				setError(await readError(res, "Could not create profile."));
				return;
			}
			const body = (await res.json().catch(() => null)) as { profile?: Profile; activeId?: unknown; profiles?: unknown } | null;
			const next = asState(body);
			if (next) setState(next);
			setNewName("");
			setCreating(false);
			const createdId = typeof body?.profile?.id === "string" ? body.profile.id : null;
			const nowActiveId = next?.activeId ?? (typeof body?.activeId === "string" ? body.activeId : state.activeId);
			if (createdId && nowActiveId === createdId) {
				// Creation already activated it — reload cleanly like a switch.
				setActiveProfileId(createdId);
				mirrorActiveProfileKeyToLegacy("lh:theme-cache");
				window.location.assign("/");
				return;
			}
			if (createdId) {
				// Smooth path: land straight in the new profile. If a turn/job
				// is running the switch 409s — the profile stays in the list
				// with a note instead of failing the creation.
				const switched = await switchTo(createdId).catch(() => false);
				if (!switched) {
					setError(null);
					setNotice("Created — finish active turns, then click it to switch.");
				}
			}
		} catch {
			setError("Could not create profile.");
		} finally {
			setBusy(false);
		}
	};

	const actionButtonClass =
		"shrink-0 rounded-md p-1 text-muted-foreground opacity-0 transition-opacity hover:bg-accent hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100";

	return (
		<div className="min-w-0 flex-1">
			<button
				ref={triggerRef}
				type="button"
				data-testid="profile-switcher-trigger"
				aria-haspopup="menu"
				aria-expanded={open}
				onClick={toggle}
				className="flex max-w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
			>
				<LayersIcon className="size-3.5 shrink-0" />
				<span className="truncate">{activeName}</span>
				{open
					? <ChevronUpIcon className="size-3 shrink-0" />
					: <ChevronDownIcon className="size-3 shrink-0" />}
			</button>
			{open && (
				<MenuShell
					anchorRef={triggerRef}
					onClose={() => { close(); return "closed"; }}
					testid="profile-switcher-menu"
					preferredSide="up"
					align="left"
					menuClass="lh-surface-pop w-60 rounded-xl border border-(--lh-border-subtle) bg-card p-1.5 text-xs"
				>
					{error && (
						<p role="alert" className="px-2 py-1.5 text-xs text-destructive">{error}</p>
					)}
					{notice && (
						<p role="status" className="px-2 py-1.5 text-xs text-muted-foreground">{notice}</p>
					)}
					<div className="flex flex-col gap-0.5">
						{state.profiles.map((profile) => {
							const isActive = profile.id === state.activeId;
							const isRenaming = renamingId === profile.id;
							const deleteArmed = deleteArmedId === profile.id;
							return (
								<div
									key={profile.id || profile.name}
									className="group flex items-center gap-1 rounded-lg px-2 py-1.5 transition-colors hover:bg-accent"
								>
									<span className="flex w-4 shrink-0 justify-center text-foreground">
										{isActive && <CheckIcon className="size-3.5" />}
									</span>
									{isRenaming ? (
										<input
											autoFocus
											aria-label={`Rename ${profile.name}`}
											value={renameValue}
											disabled={busy}
											onChange={(e) => setRenameValue(e.target.value)}
											onKeyDown={(e) => {
												if (e.key === "Enter") void commitRename(profile.id);
												if (e.key === "Escape") {
													e.stopPropagation();
													setRenamingId(null);
												}
											}}
											onBlur={() => setRenamingId((cur) => (cur === profile.id ? null : cur))}
											className="min-w-0 flex-1 rounded-md border border-(--lh-border-subtle) bg-background px-1.5 py-0.5 text-xs text-foreground outline-none"
										/>
									) : (
										<button
											type="button"
											disabled={busy}
											onClick={() => void onSwitch(profile.id)}
											className="min-w-0 flex-1 truncate text-left text-foreground"
										>
											{profile.name}
										</button>
									)}
									{!isRenaming && (
										<button
											type="button"
											aria-label={`Rename ${profile.name}`}
											title="Rename"
											disabled={busy}
											onClick={() => {
												setRenamingId(profile.id);
												setRenameValue(profile.name);
												setDeleteArmedId(null);
												setError(null);
											}}
											className={actionButtonClass}
										>
											<PencilIcon className="size-3" />
										</button>
									)}
									{!profile.isDefault && !isActive && (
										<button
											type="button"
											aria-label={deleteArmed ? `Confirm delete ${profile.name}` : `Delete ${profile.name}`}
											title={deleteArmed ? "Click again to confirm" : "Delete"}
											disabled={busy}
											onClick={() => void onDelete(profile.id)}
											className={cn(
												actionButtonClass,
												deleteArmed && "text-destructive opacity-100 hover:text-destructive",
											)}
										>
											{deleteArmed
												? <span className="px-0.5 text-xs">Confirm?</span>
												: <TrashIcon className="size-3" />}
										</button>
									)}
								</div>
							);
						})}
					</div>
					<div className="my-1.5 border-t border-(--lh-border-subtle)" />
					{creating ? (
						<div className="flex items-center gap-1 px-1 pb-1">
							<input
								autoFocus
								aria-label="New profile name"
								placeholder="e.g. Advaita"
								value={newName}
								disabled={busy}
								onChange={(e) => setNewName(e.target.value)}
								onKeyDown={(e) => {
									if (e.key === "Enter") void onCreate();
									if (e.key === "Escape") {
										e.stopPropagation();
										setCreating(false);
										setNewName("");
									}
								}}
								className="min-w-0 flex-1 rounded-md border border-(--lh-border-subtle) bg-background px-2 py-1 text-xs text-foreground outline-none"
							/>
							<button
								type="button"
								disabled={busy || !newName.trim()}
								onClick={() => void onCreate()}
								className="shrink-0 rounded-md bg-primary px-2 py-1 text-xs text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
							>
								Create
							</button>
						</div>
					) : (
						<button
							type="button"
							disabled={busy}
							onClick={() => {
								setCreating(true);
								setError(null);
								setNotice(null);
							}}
							className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
						>
							<PlusIcon className="size-3.5 shrink-0" />
							New profile
						</button>
					)}
				</MenuShell>
			)}
		</div>
	);
}
