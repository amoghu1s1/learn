"use client";

import { createContext } from "react";
import type { LhViewMessage } from "@/src/core";

export type SvgEscalationKind = "visual" | "demo";

export interface SvgEscalationState {
	canSendText: boolean;
	hasVisualTool: boolean;
	hasDemoTool: boolean;
	blockedReason?: string;
	/** Map from normalized figureHint (lowercase, trimmed) to the settled upgrade kind. */
	settledUpgrades: ReadonlyMap<string, SvgEscalationKind>;
	/** Dispatches a teacher steer requesting `visual` (Fix) or `demo` (Make interactive). */
	onEscalate?: (kind: SvgEscalationKind, prompt: string, hint: string | null) => void;
}

export const SvgEscalationContext = createContext<SvgEscalationState | null>(null);

export function normalizeSvgHint(hint: string): string {
	return hint.toLowerCase().replace(/\s+/g, " ").trim();
}

/** Extract a concise structural summary of an inline SVG (primitive counts +
 *  first few labels) so a `demo` escalation prompt carries structural intent. Pure. */
export function extractSvgStructuralIntent(source: string): string | null {
	const counts: string[] = [];
	const countTag = (tag: string) => (source.match(new RegExp(`<${tag}\\b`, "gi")) ?? []).length;

	const lines = countTag("line");
	const paths = countTag("path");
	const circles = countTag("circle") + countTag("ellipse");
	const rects = countTag("rect");
	const polys = countTag("polygon") + countTag("polyline");

	if (paths > 0) counts.push(`${paths} path${paths === 1 ? "" : "s"}`);
	if (lines > 0) counts.push(`${lines} line${lines === 1 ? "" : "s"}`);
	if (circles > 0) counts.push(`${circles} circle${circles === 1 ? "" : "s"}`);
	if (rects > 0) counts.push(`${rects} rect${rects === 1 ? "" : "s"}`);
	if (polys > 0) counts.push(`${polys} polygon${polys === 1 ? "" : "s"}`);

	const labels: string[] = [];
	for (const m of source.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/gi)) {
		const text = (m[1] ?? "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
		if (text && !labels.includes(text)) labels.push(text);
		if (labels.length >= 4) break;
	}

	const parts: string[] = [];
	if (counts.length) parts.push(counts.join(", "));
	if (labels.length) parts.push(`labels: ${labels.join(", ")}`);
	return parts.length ? parts.join("; ") : null;
}

/** Build the teacher steer prompt for escalating an inline SVG. Pure. */
export function buildSvgEscalationPrompt(
	kind: SvgEscalationKind,
	hint: string | null,
	source: string,
): string {
	const hintSuffix = hint ? ` ("${hint}")` : "";
	if (kind === "visual") {
		return `Please replace the inline figure above${hintSuffix} with a precise static \`visual\` tool diagram so the geometry, layout, and labels are exact.`;
	}
	const intent = extractSvgStructuralIntent(source);
	const intentSuffix = intent ? ` Keep its structure (${intent}).` : "";
	return `Please turn the inline figure above${hintSuffix} into an interactive \`demo\` tool artifact so I can explore and sweep its parameters.${intentSuffix}`;
}

const ESCALATION_VISUAL_RE = /replace the inline figure above(?:\s+\("([^"]+)"\))?\s+with a precise static `?visual`? tool/i;
const ESCALATION_DEMO_RE = /(?:turn the inline figure above(?:\s+\("([^"]+)"\))?\s+into an interactive `?demo`?|build an interactive demo for the inline figure above(?:\s+\("([^"]+)"\))?)/i;

interface PendingEscalation {
	kind: SvgEscalationKind;
	hintKey: string;
}

function artifactTextHaystack(input: unknown, output: unknown): string {
	const parts: string[] = [];
	for (const obj of [input, output]) {
		if (!obj || typeof obj !== "object") continue;
		const rec = obj as Record<string, unknown>;
		for (const key of ["title", "brief", "notes", "caption"]) {
			if (typeof rec[key] === "string") parts.push(rec[key] as string);
		}
	}
	return normalizeSvgHint(parts.join(" "));
}

/** Scan transcript messages chronologically and return normalized figureHints
 *  that were escalated and subsequently replaced by a settled `visual` or `demo`
 *  tool part (`state === "output-available"`) or `data-subagent-artifact` card. Pure. */
export function detectSettledSvgUpgrades(messages: readonly LhViewMessage[]): Map<string, SvgEscalationKind> {
	const pending: PendingEscalation[] = [];
	const settled = new Map<string, SvgEscalationKind>();

	const settleForKind = (kind: SvgEscalationKind, haystack: string) => {
		const candidates = pending
			.map((item, idx) => ({ item, idx }))
			.filter(({ item }) => item.kind === kind);
		if (candidates.length === 0) return;

		// Prefer an escalation whose hint appears explicitly in the settled tool brief/title.
		const explicit = candidates.find(({ item }) => item.hintKey && haystack.includes(item.hintKey));
		const chosen = explicit ?? (candidates.length === 1 ? candidates[0] : undefined);
		if (!chosen) return;

		settled.set(chosen.item.hintKey, kind);
		pending.splice(chosen.idx, 1);
	};

	for (const msg of messages) {
		if (msg.role === "user") {
			for (const part of msg.parts) {
				if (part.type === "text" && typeof part.text === "string") {
					const visualMatch = ESCALATION_VISUAL_RE.exec(part.text);
					if (visualMatch) {
						pending.push({ kind: "visual", hintKey: normalizeSvgHint(visualMatch[1] ?? "") });
						continue;
					}
					const demoMatch = ESCALATION_DEMO_RE.exec(part.text);
					if (demoMatch) {
						pending.push({ kind: "demo", hintKey: normalizeSvgHint(demoMatch[1] ?? demoMatch[2] ?? "") });
						continue;
					}
				}
				if (part.type === "data-subagent-artifact") {
					const data = part.data as { kind?: string; result?: Record<string, unknown> } | undefined;
					if (data?.kind === "visual" || data?.kind === "demo") {
						const notes = typeof data.result?.notes === "string" ? data.result.notes : "";
						if (!notes.startsWith("FAILED:")) {
							settleForKind(data.kind, artifactTextHaystack(undefined, data.result));
						}
					}
				}
			}
		}

		for (const part of msg.parts) {
			if (part.state !== "output-available") continue;
			if (part.type === "tool-visual") {
				settleForKind("visual", artifactTextHaystack(part.input, part.output));
			} else if (part.type === "tool-demo") {
				settleForKind("demo", artifactTextHaystack(part.input, part.output));
			}
		}
	}

	return settled;
}

/** Look up whether an inline SVG with `hint` has been replaced by a settled upgrade. Pure. */
export function matchSettledEscalation(
	hint: string | null,
	settledUpgrades: ReadonlyMap<string, SvgEscalationKind> | undefined,
): SvgEscalationKind | null {
	if (!settledUpgrades || settledUpgrades.size === 0) return null;
	if (hint) {
		const key = normalizeSvgHint(hint);
		const direct = settledUpgrades.get(key);
		if (direct) return direct;
	}
	return null;
}
