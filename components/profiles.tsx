"use client";

/**
 * Client context for In-App Profiles: loads the registry from
 * `GET /api/profiles`, keeps `learn:active-profile` in sync with server truth,
 * and listens for `"profile-changed"` over SSE so other open tabs reload
 * cleanly to "/" instead of writing into the wrong profile.
 *
 * The manager modal renders inside this provider so the sidebar footer, the
 * collapsed header button, and `Mod+Shift+W` all open the same dialog.
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ArchivedProfileRecord, CreateProfileMode, ProfileSummary } from "@/src/core";
import { useServerEventOptional } from "@/components/server-events";
import { ProfileManagerModal } from "@/components/profile-switcher";
import {
	getActiveProfileId,
	mirrorActiveProfileKeyToLegacy,
	setActiveProfileId,
} from "@/client/profile-storage";

export type ProfileManagerTab = "profiles" | "create";

export interface CreateProfileInput {
	name: string;
	mode: CreateProfileMode;
	sourceId?: string;
}

export type SwitchProfileResult =
	| { ok: true }
	| { ok: false; error: string; busyReasons: string[] };

export type ProfileResult<T = ProfileSummary> =
	| { ok: true; profile: T }
	| { ok: false; error: string; busyReasons: string[] };

export type CreateProfileResult =
	| { ok: true; profile: ProfileSummary; switchResult?: SwitchProfileResult }
	| { ok: false; error: string; busyReasons: string[] };

export type ArchiveProfileResult =
	| { ok: true; archived: ArchivedProfileRecord }
	| { ok: false; error: string; busyReasons: string[] };

export type PermanentlyDeleteProfileResult =
	| { ok: true; archiveId: string }
	| { ok: false; error: string; busyReasons: string[] };

export interface ProfilesContextValue {
	activeId: string;
	epoch: number;
	profiles: ProfileSummary[];
	archived: ArchivedProfileRecord[];
	loading: boolean;
	error: string | null;
	busyReasons: string[];
	modalOpen: boolean;
	modalTab: ProfileManagerTab;
	openModal: (initialTab?: ProfileManagerTab) => void;
	closeModal: () => void;
	switchProfile: (id: string) => Promise<SwitchProfileResult>;
	createProfile: (input: CreateProfileInput, options?: { switchTo?: boolean }) => Promise<CreateProfileResult>;
	renameProfile: (id: string, name: string) => Promise<ProfileResult>;
	archiveProfile: (id: string) => Promise<ArchiveProfileResult>;
	restoreProfile: (archiveId: string) => Promise<ProfileResult>;
	permanentlyDeleteProfile: (archiveId: string) => Promise<PermanentlyDeleteProfileResult>;
	refresh: () => Promise<void>;
}

const ProfilesContext = createContext<ProfilesContextValue | null>(null);

export function useProfiles(): ProfilesContextValue {
	const ctx = useContext(ProfilesContext);
	if (!ctx) throw new Error("useProfiles requires <ProfilesProvider>");
	return ctx;
}

/** Optional variant for surfaces that mount outside `<ProfilesProvider>` in unit tests. */
export function useOptionalProfiles(): ProfilesContextValue | null {
	return useContext(ProfilesContext);
}

interface ProfilesListData {
	activeId: string;
	epoch: number;
	profiles: ProfileSummary[];
	archived: ArchivedProfileRecord[];
}

function asListData(data: unknown): ProfilesListData | null {
	if (!data || typeof data !== "object") return null;
	const d = data as Record<string, unknown>;
	if (typeof d["activeId"] !== "string" || !Array.isArray(d["profiles"])) return null;
	const activeId = d["activeId"];
	const profiles = d["profiles"]
		.filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === "object" && typeof (entry as Record<string, unknown>)["id"] === "string" && typeof (entry as Record<string, unknown>)["name"] === "string")
		.map((entry) => ({
			id: entry["id"] as string,
			name: entry["name"] as string,
			createdAt: typeof entry["createdAt"] === "number" && Number.isFinite(entry["createdAt"]) ? entry["createdAt"] : 0,
			isDefault: typeof entry["isDefault"] === "boolean" ? entry["isDefault"] : entry["id"] === "default",
			active: typeof entry["active"] === "boolean" ? entry["active"] : entry["id"] === activeId,
			sessionCount: typeof entry["sessionCount"] === "number" && Number.isFinite(entry["sessionCount"]) ? entry["sessionCount"] : undefined,
			nodeCount: typeof entry["nodeCount"] === "number" && Number.isFinite(entry["nodeCount"]) ? entry["nodeCount"] : undefined,
		}));
	return {
		activeId,
		epoch: typeof d["epoch"] === "number" && Number.isFinite(d["epoch"]) ? d["epoch"] : 0,
		profiles,
		archived: Array.isArray(d["archived"]) ? (d["archived"] as ArchivedProfileRecord[]) : [],
	};
}

function errorMessage(data: unknown, fallback: string): string {
	if (data && typeof data === "object" && typeof (data as { error?: unknown }).error === "string") {
		const msg = (data as { error: string }).error.trim();
		if (msg) return msg;
	}
	return fallback;
}

function busyReasonsOf(data: unknown): string[] {
	if (data && typeof data === "object" && Array.isArray((data as { busyReasons?: unknown }).busyReasons)) {
		return ((data as { busyReasons: unknown[] }).busyReasons).filter((r): r is string => typeof r === "string");
	}
	return [];
}

function syncClientProfileStorage(id: string): void {
	setActiveProfileId(id);
	mirrorActiveProfileKeyToLegacy("lh:theme-cache");
}

function navigateHome(): void {
	try {
		if (typeof window !== "undefined") window.location.assign("/");
	} catch {
		/* navigation unavailable (test DOM) */
	}
}

export function ProfilesProvider({
	children,
	initialActiveId,
}: {
	children: ReactNode;
	initialActiveId?: string;
}) {
	const [activeId, setActiveId] = useState<string>(() => initialActiveId?.trim() || getActiveProfileId());
	const [epoch, setEpoch] = useState(0);
	const [profiles, setProfiles] = useState<ProfileSummary[]>([]);
	const [archived, setArchived] = useState<ArchivedProfileRecord[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [busyReasons, setBusyReasons] = useState<string[]>([]);
	const [modalOpen, setModalOpen] = useState(false);
	const [modalTab, setModalTab] = useState<ProfileManagerTab>("profiles");

	const activeIdRef = useRef(activeId);
	const epochRef = useRef(epoch);

	const applyList = useCallback((data: ProfilesListData) => {
		activeIdRef.current = data.activeId;
		epochRef.current = data.epoch;
		setActiveId(data.activeId);
		setEpoch(data.epoch);
		setProfiles(data.profiles);
		setArchived(data.archived);
		setActiveProfileId(data.activeId);
	}, []);

	const load = useCallback(async (signal?: AbortSignal) => {
		try {
			const res = await fetch("/api/profiles", { cache: "no-store", signal });
			const data: unknown = await res.json().catch(() => null);
			const list = asListData(data);
			if (!res.ok || !list) {
				setError(errorMessage(data, "Could not load profiles."));
				return;
			}
			applyList(list);
			setError(null);
		} catch (err) {
			if (signal?.aborted) return;
			setError(err instanceof Error ? err.message : "Could not load profiles.");
		} finally {
			if (!signal?.aborted) setLoading(false);
		}
	}, [applyList]);

	useEffect(() => {
		const controller = new AbortController();
		void load(controller.signal);
		return () => controller.abort();
	}, [load]);

	// Multi-tab SSE: if another tab switches profiles, point storage at the
	// new profile (including theme cache mirror) and reload cleanly to "/".
	useServerEventOptional("profile-changed", (event) => {
		if (event.profileId === activeIdRef.current && event.epoch <= epochRef.current) return;
		activeIdRef.current = event.profileId;
		setActiveId(event.profileId);
		if (event.epoch > epochRef.current) {
			epochRef.current = event.epoch;
			setEpoch(event.epoch);
		}
		syncClientProfileStorage(event.profileId);
		navigateHome();
	});

	const openModal = useCallback((initialTab: ProfileManagerTab = "profiles") => {
		setModalTab(initialTab);
		setModalOpen(true);
		void load();
	}, [load]);

	const closeModal = useCallback(() => {
		setModalOpen(false);
	}, []);

	const request = useCallback(async (url: string, init?: RequestInit) => {
		const res = await fetch(url, init);
		const data: unknown = await res.json().catch(() => null);
		return { res, data };
	}, []);

	const fail = useCallback((data: unknown, fallback: string) => {
		const reasons = busyReasonsOf(data);
		const message = errorMessage(data, fallback);
		setBusyReasons(reasons);
		setError(message);
		return { ok: false as const, error: message, busyReasons: reasons };
	}, []);

	const switchProfile = useCallback(async (id: string): Promise<SwitchProfileResult> => {
		let res: Response;
		let data: unknown;
		try {
			({ res, data } = await request("/api/profiles/switch", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ id }),
			}));
		} catch {
			return fail(null, "Could not switch profile — network error.");
		}
		if (res.status === 409) {
			return fail(data, "Finish active work before switching profiles.");
		}
		if (!res.ok) {
			return fail(data, "Could not switch profile.");
		}
		setBusyReasons([]);
		setError(null);
		const list = asListData(data);
		const nextId = list?.activeId ?? id;
		if (list) {
			applyList(list);
		} else {
			activeIdRef.current = nextId;
			setActiveId(nextId);
		}
		// Sync profile-scoped storage AND legacy theme-cache mirror before reload.
		syncClientProfileStorage(nextId);
		setModalOpen(false);
		navigateHome();
		return { ok: true };
	}, [applyList, fail, request]);

	const createProfile = useCallback(async (
		input: CreateProfileInput,
		options?: { switchTo?: boolean },
	): Promise<CreateProfileResult> => {
		let res: Response;
		let data: unknown;
		try {
			({ res, data } = await request("/api/profiles", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					name: input.name,
					mode: input.mode,
					...(input.sourceId ? { sourceId: input.sourceId } : {}),
				}),
			}));
		} catch {
			return fail(null, "Could not create profile — network error.");
		}
		if (!res.ok) return fail(data, "Could not create profile.");
		const profile = (data as { profile?: ProfileSummary } | null)?.profile as ProfileSummary;
		setBusyReasons([]);
		setError(null);
		const list = asListData(data);
		if (list) applyList(list);
		else await load();
		if (options?.switchTo && profile?.id) {
			const switchResult = await switchProfile(profile.id);
			return { ok: true, profile, switchResult };
		}
		return { ok: true, profile };
	}, [applyList, fail, load, request, switchProfile]);

	const renameProfile = useCallback(async (id: string, name: string): Promise<ProfileResult> => {
		let res: Response;
		let data: unknown;
		try {
			({ res, data } = await request(`/api/profiles/${encodeURIComponent(id)}`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ name }),
			}));
		} catch {
			return fail(null, "Could not rename profile — network error.");
		}
		if (!res.ok) return fail(data, "Could not rename profile.");
		const profile = (data as { profile?: ProfileSummary } | null)?.profile as ProfileSummary;
		setBusyReasons([]);
		setError(null);
		const list = asListData(data);
		if (list) applyList(list);
		else await load();
		return { ok: true, profile };
	}, [applyList, fail, load, request]);

	const archiveProfile = useCallback(async (id: string): Promise<ArchiveProfileResult> => {
		let res: Response;
		let data: unknown;
		try {
			({ res, data } = await request(`/api/profiles/${encodeURIComponent(id)}`, { method: "DELETE" }));
		} catch {
			return fail(null, "Could not archive profile — network error.");
		}
		if (!res.ok) return fail(data, "Could not archive profile.");
		const archivedRecord = (data as { archivedProfile?: ArchivedProfileRecord } | null)?.archivedProfile as ArchivedProfileRecord;
		setBusyReasons([]);
		setError(null);
		const list = asListData(data);
		if (list) applyList(list);
		else await load();
		return { ok: true, archived: archivedRecord };
	}, [applyList, fail, load, request]);

	const restoreProfile = useCallback(async (archiveId: string): Promise<ProfileResult> => {
		let res: Response;
		let data: unknown;
		try {
			({ res, data } = await request(`/api/profiles/${encodeURIComponent(archiveId)}/restore`, { method: "POST" }));
		} catch {
			return fail(null, "Could not restore profile — network error.");
		}
		if (!res.ok) return fail(data, "Could not restore profile.");
		const profile = (data as { profile?: ProfileSummary } | null)?.profile as ProfileSummary;
		setBusyReasons([]);
		setError(null);
		const list = asListData(data);
		if (list) applyList(list);
		else await load();
		return { ok: true, profile };
	}, [applyList, fail, load, request]);

	const permanentlyDeleteProfile = useCallback(async (archiveId: string): Promise<PermanentlyDeleteProfileResult> => {
		let res: Response;
		let data: unknown;
		try {
			({ res, data } = await request(`/api/profiles/${encodeURIComponent(archiveId)}?permanent=1`, {
				method: "DELETE",
			}));
		} catch {
			return fail(null, "Could not delete profile permanently — network error.");
		}
		if (!res.ok) return fail(data, "Could not delete profile permanently.");
		setBusyReasons([]);
		setError(null);
		const list = asListData(data);
		if (list) applyList(list);
		else await load();
		return { ok: true, archiveId: (data as { archiveId?: string } | null)?.archiveId ?? archiveId };
	}, [applyList, fail, load, request]);

	const refresh = useCallback(async () => {
		await load();
	}, [load]);

	const value = useMemo<ProfilesContextValue>(() => ({
		activeId,
		epoch,
		profiles,
		archived,
		loading,
		error,
		busyReasons,
		modalOpen,
		modalTab,
		openModal,
		closeModal,
		switchProfile,
		createProfile,
		renameProfile,
		archiveProfile,
		restoreProfile,
		permanentlyDeleteProfile,
		refresh,
	}), [
		activeId,
		epoch,
		profiles,
		archived,
		loading,
		error,
		busyReasons,
		modalOpen,
		modalTab,
		openModal,
		closeModal,
		switchProfile,
		createProfile,
		renameProfile,
		archiveProfile,
		restoreProfile,
		permanentlyDeleteProfile,
		refresh,
	]);

	return (
		<ProfilesContext.Provider value={value}>
			{children}
			<ProfileManagerModal />
		</ProfilesContext.Provider>
	);
}
