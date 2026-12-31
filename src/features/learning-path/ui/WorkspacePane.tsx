"use client";

import { useEffect, useRef, useState } from "react";
import { apiFetch } from "@/client/api";
import { PathInput } from "@/components/path-input";
import { uploadAttachments } from "@/components/file-path-drop-zone";
import { Button } from "@/components/ui/button";
import {
	AlertTriangleIcon,
	BookOpenIcon,
	CheckIcon,
	CopyIcon,
	FileTextIcon,
	FolderOpenIcon,
	Loader2Icon,
	PaperclipIcon,
	ShieldCheckIcon,
	Trash2Icon,
	UploadIcon,
} from "@/components/icons";
import type { LearningPathDetail, SourceSpineEntry } from "../contract.ts";
import {
	SOURCE_KIND_OPTIONS,
	basenameOfPath,
	notifyLearningPathsChanged,
	sourceSpineKindLabel,
} from "./path-ui-helpers.ts";

export interface WorkspacePaneProps {
	readonly path: LearningPathDetail;
	readonly onPathUpdated: (next: LearningPathDetail) => void;
}

interface PathAccessCheck {
	readonly refId: string;
	readonly readable: boolean;
	readonly restricted: boolean;
	readonly grantFolder: string | null;
}

/** Clean a typed/picked source reference: drop chip backticks and trim. */
function normalizeSourceRef(raw: string): string {
	return raw.replace(/`/g, "").trim();
}

function isAbsoluteSourcePath(raw: string): boolean {
	return raw.startsWith("/") || raw.startsWith("~") || /^[A-Za-z]:[\\/]/.test(raw) || raw.startsWith("\\\\");
}

export function WorkspacePane({ path, onPathUpdated }: WorkspacePaneProps) {
	const fileInputRef = useRef<HTMLInputElement>(null);
	const [dragArmed, setDragArmed] = useState(false);
	const [dropNotice, setDropNotice] = useState<string | null>(null);
	const [uploading, setUploading] = useState(false);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [copiedIdx, setCopiedIdx] = useState<number | null>(null);

	// Manual source entry
	const [kind, setKind] = useState<"file" | "textbook" | "url">("file");
	const [sourceTitle, setSourceTitle] = useState("");
	const [sourceRef, setSourceRef] = useState("");
	const [sourceAuthor, setSourceAuthor] = useState("");

	// Editable path-level overview
	const [overviewTitle, setOverviewTitle] = useState(path.title);
	const [overviewGoal, setOverviewGoal] = useState(path.goal);
	const [overviewDirty, setOverviewDirty] = useState(false);

	// Agent file-access policy checks for linked local paths
	const [accessChecks, setAccessChecks] = useState<Record<string, PathAccessCheck>>({});
	const [grantingRef, setGrantingRef] = useState<string | null>(null);
	const [picking, setPicking] = useState(false);
	const accessKey = path.sourceSpine.map((e) => e.refId ?? "").join("\n");

	useEffect(() => {
		let cancelled = false;
		void (async () => {
			try {
				const res = await apiFetch<{ checks: PathAccessCheck[] }>(
					`/api/learning-paths/${encodeURIComponent(path.id)}/access-check`,
				);
				if (cancelled) return;
				const map: Record<string, PathAccessCheck> = {};
				for (const check of res.checks ?? []) map[normalizeSourceRef(check.refId)] = check;
				setAccessChecks(map);
			} catch {
				/* policy badge is best-effort; the spine still renders */
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [path.id, accessKey]);

	const handlePickFolder = async () => {
		setPicking(true);
		setError(null);
		try {
			const res = await apiFetch<{ ok: boolean; path?: string; cancelled?: boolean; unavailable?: boolean }>(
				"/api/attachments/pick-folder",
				{ method: "POST" },
			);
			if (res.ok && res.path) {
				setSourceRef(normalizeSourceRef(res.path));
			} else if (res.unavailable) {
				setError("Folder picker unavailable here — type or paste an absolute path instead.");
			}
		} catch (err) {
			setError(err instanceof Error ? err.message : "Folder picker failed.");
		} finally {
			setPicking(false);
		}
	};

	const handleGrantAccess = async (check: PathAccessCheck) => {
		if (!check.grantFolder) return;
		setGrantingRef(check.refId);
		setError(null);
		try {
			const loaded = await apiFetch<{
				settings?: { agent?: Record<string, unknown> & { fileAccess?: { restricted?: boolean; folders?: string[] } } };
			}>("/api/settings");
			const agent = loaded.settings?.agent ?? {};
			const folders = agent.fileAccess?.folders ?? [];
			const nextFolders = folders.includes(check.grantFolder) ? folders : [...folders, check.grantFolder];
			await apiFetch("/api/settings/agent", {
				method: "PUT",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					...agent,
					fileAccess: { restricted: agent.fileAccess?.restricted ?? true, folders: nextFolders },
				}),
			});
			// Re-check against the server instead of blindly assuming the grant
			// took effect — the badge must reflect the agent's real access.
			const refreshed = await apiFetch<{ checks: PathAccessCheck[] }>(
				`/api/learning-paths/${encodeURIComponent(path.id)}/access-check`,
			);
			const map: Record<string, PathAccessCheck> = {};
			for (const fresh of refreshed.checks ?? []) map[normalizeSourceRef(fresh.refId)] = fresh;
			setAccessChecks(map);
			const mine = map[normalizeSourceRef(check.refId)];
			if (mine && !mine.readable) {
				setError("Access grant saved, but the agent still can't read this source yet — check the folder grant in Settings.");
			}
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not grant agent read access.");
		} finally {
			setGrantingRef(null);
		}
	};

	const persistSpine = async (nextSpine: SourceSpineEntry[]) => {
		setSaving(true);
		setError(null);
		try {
			await apiFetch(`/api/learning-paths/${encodeURIComponent(path.id)}`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ sourceSpine: nextSpine }),
			});
			onPathUpdated({ ...path, sourceSpine: nextSpine });
			notifyLearningPathsChanged();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not update source spine.");
		} finally {
			setSaving(false);
		}
	};

	const ACCEPTED_EXTENSIONS = new Set(["pdf", "md", "markdown", "txt"]);

	const fileExtension = (name: string): string => {
		const dot = name.lastIndexOf(".");
		return dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
	};

	const handleUploadFiles = async (files: File[]) => {
		if (files.length === 0 || uploading) return;
		setDropNotice(null);
		const accepted = files.filter((f) => ACCEPTED_EXTENSIONS.has(fileExtension(f.name)));
		const rejected = files.filter((f) => !ACCEPTED_EXTENSIONS.has(fileExtension(f.name)));
		if (rejected.length > 0) {
			setError(
				`Skipped ${rejected.map((f) => f.name).join(", ")} — only PDF, Markdown, or text files can be attached.`,
			);
		}
		if (accepted.length === 0) return;
		setUploading(true);
		if (rejected.length === 0) setError(null);
		try {
			const uploadedPaths = await uploadAttachments(accepted, {
				query: "?extract=true&purpose=learning-path",
				preferExtracted: true,
			});
			const existingRefs = new Set(path.sourceSpine.map((e) => e.refId).filter(Boolean));
			const added: SourceSpineEntry[] = uploadedPaths
				.filter((p) => !existingRefs.has(p))
				.map((p) => ({
					title: basenameOfPath(p),
					kind: "file",
					refId: p,
				}));
			if (added.length > 0) {
				await persistSpine([...path.sourceSpine, ...added]);
			}
		} catch (err) {
			setError(err instanceof Error ? err.message : "File upload failed.");
		} finally {
			setUploading(false);
		}
	};

	const handleAddManualSource = async (e: React.FormEvent) => {
		e.preventDefault();
		const trimmedTitle = sourceTitle.trim();
		const trimmedRef = normalizeSourceRef(sourceRef);
		if (!trimmedTitle && !trimmedRef) {
			setError("Enter a title, local file path, or URL.");
			return;
		}
		if (kind === "file" && trimmedRef && !isAbsoluteSourcePath(trimmedRef)) {
			setError("Enter an absolute local path (starting with / or ~), or use the folder picker.");
			return;
		}
		const entry: SourceSpineEntry = {
			title: trimmedTitle || basenameOfPath(trimmedRef),
			kind,
			...(trimmedRef ? { refId: trimmedRef } : {}),
			...(sourceAuthor.trim() ? { author: sourceAuthor.trim() } : {}),
		};
		await persistSpine([...path.sourceSpine, entry]);
		setSourceTitle("");
		setSourceRef("");
		setSourceAuthor("");
	};

	const handleRemoveSource = async (idx: number) => {
		const next = path.sourceSpine.filter((_, i) => i !== idx);
		await persistSpine(next);
	};

	const handleCopyRef = async (text: string, idx: number) => {
		try {
			await navigator.clipboard.writeText(text);
			setCopiedIdx(idx);
			window.setTimeout(() => setCopiedIdx((c) => (c === idx ? null : c)), 1500);
		} catch {
			/* ignore clipboard denial */
		}
	};

	const handleSaveOverview = async (e: React.FormEvent) => {
		e.preventDefault();
		const trimmedTitle = overviewTitle.trim();
		if (!trimmedTitle) {
			setError("Path title cannot be empty.");
			return;
		}
		setSaving(true);
		setError(null);
		try {
			await apiFetch(`/api/learning-paths/${encodeURIComponent(path.id)}`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					title: trimmedTitle,
					goal: overviewGoal.trim(),
				}),
			});
			onPathUpdated({ ...path, title: trimmedTitle, goal: overviewGoal.trim() });
			setOverviewDirty(false);
			notifyLearningPathsChanged();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not save path overview.");
		} finally {
			setSaving(false);
		}
	};

	return (
		<div className="flex flex-col gap-4">
			<div className="flex items-center justify-between gap-2">
				<span className="font-mono text-xs text-muted-foreground">
					{path.sourceSpine.length} source{path.sourceSpine.length === 1 ? "" : "s"} linked
				</span>
				{(uploading || saving) && (
					<span className="inline-flex items-center gap-1 font-ui text-xs text-muted-foreground">
						<Loader2Icon className="size-3 animate-spin" />
						Saving…
					</span>
				)}
			</div>

			{error && (
				<div
					role="alert"
					className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 font-ui text-xs text-destructive"
				>
					{error}
				</div>
			)}

			{dropNotice && (
				<div className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 font-ui text-xs text-warning">
					{dropNotice}
				</div>
			)}

			{/* Scoped file drop strip */}
			<div
				onDragOver={(e) => {
					e.preventDefault();
					setDragArmed(true);
				}}
				onDragLeave={(e) => {
					const related = e.relatedTarget as Node | null;
					if (related && e.currentTarget.contains(related)) return;
					setDragArmed(false);
				}}
				onDrop={(e) => {
					e.preventDefault();
					setDragArmed(false);
					const droppedFolder = Array.from(e.dataTransfer.items ?? []).some(
						(item) => item.webkitGetAsEntry()?.isDirectory === true,
					);
					if (droppedFolder) {
						setDropNotice(
							"Folders can't be attached directly — drop individual PDF, Markdown, or text files, or link the folder path below.",
						);
					} else {
						setDropNotice(null);
					}
					void handleUploadFiles(Array.from(e.dataTransfer.files));
				}}
				className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed p-3 transition-colors ${
					dragArmed ? "border-primary bg-primary/5" : "border-border bg-background"
				}`}
			>
				<div className="flex min-w-0 items-center gap-2 font-ui text-xs text-muted-foreground">
					<UploadIcon className="size-4 shrink-0" />
					<span>Drop PDF, Markdown, or text files to attach</span>
				</div>
				<input
					ref={fileInputRef}
					type="file"
					multiple
					accept=".pdf,.md,.markdown,.txt"
					hidden
					onChange={(e) => {
						const files = Array.from(e.currentTarget.files ?? []);
						e.currentTarget.value = "";
						void handleUploadFiles(files);
					}}
				/>
				<Button
					type="button"
					variant="outline"
					size="sm"
					disabled={uploading || saving}
					onClick={() => fileInputRef.current?.click()}
				>
					<PaperclipIcon className="size-3.5" />
					Select files
				</Button>
			</div>

			{/* Source spine inventory */}
			<section className="flex flex-col gap-2">
				<h3 className="font-ui text-xs font-semibold uppercase tracking-wide text-muted-foreground">
					Canonical source spine
				</h3>
				{path.sourceSpine.length === 0 ? (
					<div className="rounded-lg border border-dashed border-border bg-background p-4 font-ui text-xs text-muted-foreground">
						No files or references linked yet. Attach a local PDF/note above or add a textbook
						or URL anchor below.
					</div>
				) : (
					<div className="flex flex-col gap-2">
						{path.sourceSpine.map((entry, idx) => (
							<article
								key={`${entry.refId ?? entry.title}-${idx}`}
								className="flex flex-col gap-1.5 rounded-lg border border-border bg-background p-3"
							>
								<div className="flex items-start justify-between gap-2">
									<div className="flex min-w-0 items-center gap-2">
										{entry.kind === "textbook" ? (
											<BookOpenIcon className="size-3.5 shrink-0 text-muted-foreground" />
										) : (
											<FileTextIcon className="size-3.5 shrink-0 text-muted-foreground" />
										)}
										<span className="truncate font-ui text-xs font-medium text-foreground">
											{entry.title}
										</span>
									</div>
									<div className="flex shrink-0 items-center gap-1">
										<span className="rounded-full border border-border bg-muted px-2 py-0.5 font-mono text-xs text-muted-foreground">
											{sourceSpineKindLabel(entry)}
										</span>
										{entry.refId && (
											<Button
												type="button"
												variant="ghost"
												size="icon-xs"
												aria-label={`Copy path for ${entry.title}`}
												onClick={() => void handleCopyRef(entry.refId!, idx)}
											>
												{copiedIdx === idx ? (
													<CheckIcon className="size-3.5 text-success" />
												) : (
													<CopyIcon className="size-3.5 text-muted-foreground" />
												)}
											</Button>
										)}
										<Button
											type="button"
											variant="ghost"
											size="icon-xs"
											disabled={saving}
											aria-label={`Remove ${entry.title}`}
											onClick={() => void handleRemoveSource(idx)}
										>
											<Trash2Icon className="size-3.5 text-muted-foreground hover:text-destructive" />
										</Button>
									</div>
								</div>
								{(entry.author || entry.edition) && (
									<p className="font-ui text-xs text-muted-foreground">
										{[entry.author, entry.edition].filter(Boolean).join(" · ")}
									</p>
								)}
								{entry.refId && (
									<p className="truncate font-mono text-xs text-muted-foreground">{entry.refId}</p>
								)}
								{entry.refId &&
									(() => {
										const check = accessChecks[normalizeSourceRef(entry.refId)];
										if (!check || check.readable || !check.restricted) return null;
										return (
											<div className="flex flex-wrap items-center gap-2 pt-0.5">
												<span className="inline-flex items-center gap-1 rounded-full border border-warning/40 bg-warning/10 px-2 py-0.5 font-ui text-xs text-warning">
													<AlertTriangleIcon className="size-3" />
													Not readable by agent yet
												</span>
												{check.grantFolder && (
													<Button
														type="button"
														variant="outline"
														size="xs"
														disabled={grantingRef === check.refId}
														onClick={() => void handleGrantAccess(check)}
													>
														{grantingRef === check.refId ? (
															<Loader2Icon className="size-3 animate-spin" />
														) : (
															<ShieldCheckIcon className="size-3" />
														)}
														Grant agent read access
													</Button>
												)}
											</div>
										);
									})()}
							</article>
						))}
					</div>
				)}
			</section>

			{/* Add manual source anchor */}
			<form
				onSubmit={(e) => void handleAddManualSource(e)}
				className="flex flex-col gap-2 border-t border-border pt-4"
			>
				<h3 className="font-ui text-xs font-semibold uppercase tracking-wide text-muted-foreground">
					Link path, textbook, or URL
				</h3>
				<div className="flex gap-2">
					<select
						value={kind}
						onChange={(e) => setKind(e.target.value as "file" | "textbook" | "url")}
						aria-label="Source kind"
						className="h-8 rounded-md border border-border bg-background px-2 font-ui text-xs text-foreground outline-none focus:border-primary"
					>
						{SOURCE_KIND_OPTIONS.map((opt) => (
							<option key={opt.value} value={opt.value}>
								{opt.label}
							</option>
						))}
					</select>
					<input
						type="text"
						value={sourceTitle}
						onChange={(e) => setSourceTitle(e.target.value)}
						placeholder="Title (optional if path/URL given)"
						className="h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-2.5 font-ui text-xs text-foreground outline-none focus:border-primary"
					/>
				</div>
				{kind === "url" ? (
					<input
						type="text"
						value={sourceRef}
						onChange={(e) => setSourceRef(e.target.value)}
						placeholder="https://..."
						className="h-8 rounded-md border border-border bg-background px-2.5 font-ui text-xs text-foreground outline-none focus:border-primary"
					/>
				) : (
					<div className="flex items-center gap-1 rounded-md border border-border bg-background pr-1 focus-within:border-primary">
						<PathInput
							singleLine
							fileInsertion={false}
							value={sourceRef}
							onValueChange={setSourceRef}
							aria-label={kind === "file" ? "Local file or folder path" : "Reference"}
							placeholder={
								kind === "file" ? "/absolute/path/to/file.pdf" : "Reference ID or ISBN (optional)"
							}
							className="min-w-0 flex-1 px-2.5 py-1.5 font-ui text-xs text-foreground"
						/>
						{kind === "file" && (
							<Button
								type="button"
								variant="ghost"
								size="xs"
								disabled={picking || saving}
								onClick={() => void handlePickFolder()}
								aria-label="Pick folder"
							>
								{picking ? (
									<Loader2Icon className="size-3.5 animate-spin" />
								) : (
									<FolderOpenIcon className="size-3.5" />
								)}
								Pick folder
							</Button>
						)}
					</div>
				)}
				{kind === "textbook" && (
					<input
						type="text"
						value={sourceAuthor}
						onChange={(e) => setSourceAuthor(e.target.value)}
						placeholder="Author (optional)"
						className="h-8 rounded-md border border-border bg-background px-2.5 font-ui text-xs text-foreground outline-none focus:border-primary"
					/>
				)}
				<div className="flex justify-end">
					<Button type="submit" variant="outline" size="sm" disabled={saving}>
						Add source
					</Button>
				</div>
			</form>

			{/* Path-level overview notes */}
			<form
				onSubmit={(e) => void handleSaveOverview(e)}
				className="flex flex-col gap-2 border-t border-border pt-4"
			>
				<h3 className="font-ui text-xs font-semibold uppercase tracking-wide text-muted-foreground">
					Path overview
				</h3>
				<input
					type="text"
					value={overviewTitle}
					onChange={(e) => {
						setOverviewTitle(e.target.value);
						setOverviewDirty(true);
					}}
					aria-label="Path title"
					className="h-8 rounded-md border border-border bg-background px-2.5 font-ui text-xs text-foreground outline-none focus:border-primary"
				/>
				<textarea
					value={overviewGoal}
					onChange={(e) => {
						setOverviewGoal(e.target.value);
						setOverviewDirty(true);
					}}
					rows={3}
					aria-label="Path goal"
					placeholder="Describe the learning goal and scope of this path…"
					className="rounded-md border border-border bg-background px-2.5 py-2 font-ui text-xs text-foreground outline-none focus:border-primary"
				/>
				{overviewDirty && (
					<div className="flex justify-end">
						<Button type="submit" size="sm" disabled={saving}>
							Save overview
						</Button>
					</div>
				)}
			</form>
		</div>
	);
}
