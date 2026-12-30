"use client";

import { useEffect, useRef, useState } from "react";
import { apiFetch } from "@/client/api";
import { uploadAttachments } from "@/components/file-path-drop-zone";
import { useRouter } from "@/components/navigation";
import { Button } from "@/components/ui/button";
import {
	ExternalLinkIcon,
	Loader2Icon,
	MessageSquareIcon,
	PaperclipIcon,
	SendIcon,
	SparklesIcon,
	XIcon,
} from "@/components/icons";
import type { LearningPathDetail, SourceSpineEntry } from "../contract.ts";
import { basenameOfPath, notifyLearningPathsChanged } from "./path-ui-helpers.ts";

export interface ArchitectPaneProps {
	readonly path: LearningPathDetail;
	readonly prefillPrompt?: string | null;
	readonly onPrefillConsumed?: () => void;
	readonly onPathUpdated: (next: LearningPathDetail) => void;
}

const QUICK_PROMPTS = [
	{
		label: "Build curriculum from my attached files",
		text: "Please inspect the attached source files in this path's spine and propose a structured, ungated curriculum with holistic, concept, contrast, skill, and checkpoint nodes.",
	},
	{
		label: "Review path health & suggest pivots",
		text: "Review this learning path's current health, weak areas, and unresolved mistakes, and propose advisory pivot nodes where a bridge or contrast would help.",
	},
	{
		label: "Add contrast & bridge nodes",
		text: "Identify concepts in this path that learners commonly confuse and suggest contrast or bridge nodes with concrete source anchors.",
	},
	{
		label: "Suggest canonical textbook anchors",
		text: "Suggest canonical textbook chapters and sections to anchor each node in this learning path.",
	},
] as const;

export function ArchitectPane({
	path,
	prefillPrompt,
	onPrefillConsumed,
	onPathUpdated,
}: ArchitectPaneProps) {
	const router = useRouter();
	const fileInputRef = useRef<HTMLInputElement>(null);
	const [draft, setDraft] = useState("");
	const [attachedFiles, setAttachedFiles] = useState<SourceSpineEntry[]>([]);
	const [saveToSpine, setSaveToSpine] = useState(true);
	const [uploading, setUploading] = useState(false);
	const [sending, setSending] = useState(false);
	const [launching, setLaunching] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [statusMessage, setStatusMessage] = useState<string | null>(null);

	useEffect(() => {
		if (prefillPrompt) {
			setDraft(prefillPrompt);
			setStatusMessage(null);
			onPrefillConsumed?.();
		}
	}, [prefillPrompt, onPrefillConsumed]);

	const ensureArchitectChat = async (): Promise<string> => {
		if (path.architectChatId) return path.architectChatId;
		const chatRes = await apiFetch<{ id: string }>("/api/chats", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				title: `Architect: ${path.title}`,
				kind: "architect",
			}),
		});
		await apiFetch(`/api/learning-paths/${encodeURIComponent(path.id)}`, {
			method: "PATCH",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ architectChatId: chatRes.id }),
		});
		onPathUpdated({ ...path, architectChatId: chatRes.id });
		notifyLearningPathsChanged();
		return chatRes.id;
	};

	const handleOpenArchitect = async () => {
		setLaunching(true);
		setError(null);
		try {
			const chatId = await ensureArchitectChat();
			router.push(`/chat/${encodeURIComponent(chatId)}`);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not open Architect chat.");
		} finally {
			setLaunching(false);
		}
	};

	const handleUploadFiles = async (files: File[]) => {
		if (files.length === 0 || uploading) return;
		setUploading(true);
		setError(null);
		try {
			const uploadedPaths = await uploadAttachments(files);
			const entries: SourceSpineEntry[] = uploadedPaths.map((p) => ({
				title: basenameOfPath(p),
				kind: "file",
				refId: p,
			}));
			setAttachedFiles((prev) => [...prev, ...entries]);
			if (saveToSpine) {
				const existingRefs = new Set(path.sourceSpine.map((s) => s.refId).filter(Boolean));
				const newEntries = entries.filter((e) => !e.refId || !existingRefs.has(e.refId));
				if (newEntries.length > 0) {
					const nextSpine = [...path.sourceSpine, ...newEntries];
					await apiFetch(`/api/learning-paths/${encodeURIComponent(path.id)}`, {
						method: "PATCH",
						headers: { "Content-Type": "application/json" },
						body: JSON.stringify({ sourceSpine: nextSpine }),
					});
					onPathUpdated({ ...path, sourceSpine: nextSpine });
					notifyLearningPathsChanged();
				}
			}
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not upload attached files.");
		} finally {
			setUploading(false);
		}
	};

	const handleSend = async (promptOverride?: string, openAfterSend = false) => {
		const rawText = (promptOverride ?? draft).trim();
		if (!rawText && attachedFiles.length === 0) return;
		setSending(true);
		setError(null);
		setStatusMessage(null);
		try {
			const chatId = await ensureArchitectChat();
			const spineSources =
				attachedFiles.length > 0 ? attachedFiles : path.sourceSpine;
			const parts: string[] = [
				`[Learning Path: "${path.title}" (id: ${path.id})]`,
				rawText || "Please inspect the attached files and update this learning path.",
			];
			if (spineSources.length > 0) {
				parts.push("", "Source spine / attached files:");
				for (const s of spineSources) {
					parts.push(`- ${s.title}${s.refId ? ` (${s.refId})` : ""}`);
				}
			}
			await apiFetch("/api/chat", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					chatId,
					input: {
						type: "text",
						text: parts.join("\n"),
					},
				}),
			});
			if (!promptOverride) setDraft("");
			setAttachedFiles([]);
			if (openAfterSend) {
				router.push(`/chat/${encodeURIComponent(chatId)}`);
			} else {
				setStatusMessage("Sent to Path Architect. Open the chat to watch its response.");
			}
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not send message to Architect.");
		} finally {
			setSending(false);
		}
	};

	return (
		<div className="flex flex-col gap-4">
			{/* Native session status card */}
			<div className="flex flex-col gap-2.5 rounded-lg border border-border bg-background p-3">
				<div className="flex items-center justify-between gap-2">
					<div className="flex items-center gap-2">
						<SparklesIcon className="size-4 text-primary" />
						<span className="font-ui text-xs font-semibold uppercase tracking-wide text-foreground">
							Path Architect
						</span>
					</div>
					<span className="rounded-full border border-border bg-muted px-2 py-0.5 font-mono text-xs text-muted-foreground">
						{path.architectChatId ? "Linked" : "Not started"}
					</span>
				</div>
				<p className="font-ui text-xs leading-relaxed text-muted-foreground">
					Work with a native chat session to design nodes, link canonical textbooks, review
					path health, or propose advisory pivots.
				</p>
				<Button
					type="button"
					variant="outline"
					size="sm"
					disabled={launching}
					onClick={() => void handleOpenArchitect()}
					className="w-full"
				>
					{launching ? (
						<Loader2Icon className="size-3.5 animate-spin" />
					) : path.architectChatId ? (
						<ExternalLinkIcon className="size-3.5" />
					) : (
						<MessageSquareIcon className="size-3.5" />
					)}
					{path.architectChatId ? "Open Architect chat" : "Start Architect chat"}
				</Button>
			</div>

			{/* Quick-send prompts */}
			<section className="flex flex-col gap-2">
				<h3 className="font-ui text-xs font-semibold uppercase tracking-wide text-muted-foreground">
					Quick prompts
				</h3>
				<div className="flex flex-col gap-1.5">
					{QUICK_PROMPTS.map((qp) => (
						<button
							key={qp.label}
							type="button"
							disabled={sending}
							onClick={() => void handleSend(qp.text, true)}
							className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2 text-left font-ui text-xs text-foreground transition-colors hover:border-foreground/30 hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
						>
							<span className="min-w-0 flex-1">{qp.label}</span>
							<SendIcon className="size-3 shrink-0 text-muted-foreground" />
						</button>
					))}
				</div>
			</section>

			{/* Compose message + file attachment */}
			<section className="flex flex-col gap-2.5 border-t border-border pt-4">
				<h3 className="font-ui text-xs font-semibold uppercase tracking-wide text-muted-foreground">
					Send instructions
				</h3>
				<textarea
					value={draft}
					onChange={(e) => setDraft(e.target.value)}
					rows={4}
					placeholder="Ask the Architect to refine modules, add contrasts, or read attached files…"
					className="rounded-md border border-border bg-background px-3 py-2 font-ui text-xs text-foreground outline-none focus:border-primary"
				/>

				{attachedFiles.length > 0 && (
					<div className="flex flex-wrap gap-1.5">
						{attachedFiles.map((file, idx) => (
							<span
								key={`${file.refId ?? file.title}-${idx}`}
								className="inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-muted px-2 py-0.5 font-mono text-xs text-foreground"
							>
								<span className="max-w-40 truncate">{file.title}</span>
								<button
									type="button"
									aria-label={`Remove ${file.title}`}
									onClick={() =>
										setAttachedFiles((prev) => prev.filter((_, i) => i !== idx))
									}
									className="cursor-pointer text-muted-foreground hover:text-destructive"
								>
									<XIcon className="size-3" />
								</button>
							</span>
						))}
					</div>
				)}

				<div className="flex flex-wrap items-center justify-between gap-2">
					<div className="flex items-center gap-2">
						<input
							ref={fileInputRef}
							type="file"
							multiple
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
							disabled={uploading || sending}
							onClick={() => fileInputRef.current?.click()}
						>
							{uploading ? (
								<Loader2Icon className="size-3.5 animate-spin" />
							) : (
								<PaperclipIcon className="size-3.5" />
							)}
							Attach files
						</Button>
						<label className="flex cursor-pointer items-center gap-1.5 font-ui text-xs text-muted-foreground">
							<input
								type="checkbox"
								checked={saveToSpine}
								onChange={(e) => setSaveToSpine(e.target.checked)}
								className="rounded-sm border-border accent-primary"
							/>
							Save to spine
						</label>
					</div>

					<Button
						type="button"
						size="sm"
						disabled={sending || uploading || (!draft.trim() && attachedFiles.length === 0)}
						onClick={() => void handleSend(undefined, true)}
					>
						{sending ? (
							<Loader2Icon className="size-3.5 animate-spin" />
						) : (
							<SendIcon className="size-3.5" />
						)}
						Send & open
					</Button>
				</div>

				{error && (
					<p role="alert" className="font-ui text-xs text-destructive">
						{error}
					</p>
				)}
				{statusMessage && (
					<p className="font-ui text-xs text-success">{statusMessage}</p>
				)}
			</section>
		</div>
	);
}
