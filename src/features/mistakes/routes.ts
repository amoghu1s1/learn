/**
 * Hono HTTP sub-app mounted at /api/mistakes.
 */
import { Hono } from "hono";
import { Value } from "typebox/value";
import {
	createMistakeInputSchema,
	MISTAKE_CAUSES,
	MISTAKE_SOURCE_KINDS,
	MISTAKE_STATUSES,
	updateMistakeInputSchema,
	updateSubjectInputSchema,
	type MistakeCause,
	type MistakeSourceKind,
	type MistakeStatus,
} from "./contract.ts";
import { createSqliteMistakesStore, MistakeRestoreExpiredError, type MistakesStore } from "./store.ts";

let cachedStore: { db: unknown; store: MistakesStore } | undefined;

async function getMistakesStore(): Promise<MistakesStore> {
	const { getDb } = await import("../../store/sqlite/index.ts");
	const db = getDb();
	if (!cachedStore || cachedStore.db !== db) {
		cachedStore = { db, store: createSqliteMistakesStore(db) };
	}
	return cachedStore.store;
}

function asCause(raw: string | undefined): MistakeCause | undefined {
	return raw && (MISTAKE_CAUSES as readonly string[]).includes(raw) ? (raw as MistakeCause) : undefined;
}

function asStatus(raw: string | undefined): MistakeStatus | undefined {
	return raw && (MISTAKE_STATUSES as readonly string[]).includes(raw) ? (raw as MistakeStatus) : undefined;
}

function asSourceKind(raw: string | undefined): MistakeSourceKind | undefined {
	return raw && (MISTAKE_SOURCE_KINDS as readonly string[]).includes(raw) ? (raw as MistakeSourceKind) : undefined;
}

/** Strip the raw `Source: ... [Jump to message](/chat/...)` suffix logged
 *  into problemStatement, returning clean text + the chat href (if any). */
export function cleanMistakeProvenance(text: string): { text: string; href: string | null } {
	const linkMatch = text.match(/\[Jump to message\]\(([^)\s]+)\)/) ?? text.match(/(\/chat\/[^\s)]+)/);
	const href = linkMatch ? linkMatch[1]! : null;
	const cleaned = text
		.replace(/\n+\s*Source:\s*[^\n]*$/u, "")
		.replace(/\s*Source:\s*(?:side chat thread\s*\S+\s*·\s*)?(?:message\s*\S+\s*·\s*)?\[Jump to message\]\([^)]+\)\s*$/u, "")
		.trim();
	return { text: cleaned, href };
}

export const mistakesRoutes = new Hono()
	.get("/", async (c) => {
		const store = await getMistakesStore();
		const q = c.req.query("q") ?? c.req.query("query");
		const subject = c.req.query("subject");
		const cause = asCause(c.req.query("cause"));
		const status = asStatus(c.req.query("status"));
		const sourceKind = asSourceKind(c.req.query("sourceKind"));
		const chatId = c.req.query("chatId");
		const pathNodeId = c.req.query("pathNodeId");
		const includeDeleted = c.req.query("includeDeleted") === "true" || c.req.query("includeDeleted") === "1";
		const idsParam = c.req.query("ids");
		const ids = idsParam ? idsParam.split(",").map((s) => s.trim()).filter(Boolean) : undefined;
		const limitRaw = Number(c.req.query("limit"));
		const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(200, Math.trunc(limitRaw)) : undefined;
		const detail = c.req.query("detail") === "summary" ? "summary" : "full";

		const filter = {
			query: q,
			subject,
			cause,
			status,
			sourceKind,
			chatId,
			pathNodeId,
			ids,
			includeDeleted,
			limit,
		};

		if (detail === "summary") {
			const items = store.listSummary(filter);
			return c.json({ detail: "summary", items }, 200);
		}
		const items = store.list(filter);
		return c.json({ detail: "full", items }, 200);
	})
	.get("/subjects", async (c) => {
		const store = await getMistakesStore();
		return c.json({ subjects: store.listSubjects(asStatus(c.req.query("status"))) }, 200);
	})
	.get("/export", async (c) => {
		const store = await getMistakesStore();
		const rawSubject = c.req.query("subject")?.trim();
		const subjectFilter = rawSubject && rawSubject.length > 0 ? rawSubject : undefined;
		const items = store.list({
			status: "saved",
			...(subjectFilter ? { subject: subjectFilter } : {}),
		});

		const title = subjectFilter ? `Mistake Study Sheet — ${subjectFilter}` : "Mistake Study Sheet";
		const lines: string[] = [`# ${title}`, ""];

		if (items.length === 0) {
			lines.push("No saved mistakes found.", "");
		} else {
			const bySubject = new Map<string, Map<string, typeof items>>();
			for (const item of items) {
				let causeMap = bySubject.get(item.subject);
				if (!causeMap) {
					causeMap = new Map();
					bySubject.set(item.subject, causeMap);
				}
				const bucket = causeMap.get(item.cause);
				if (bucket) bucket.push(item);
				else causeMap.set(item.cause, [item]);
			}

			for (const [subject, causeMap] of bySubject) {
				lines.push(`## ${subject}`, "");
				for (const [cause, mistakes] of causeMap) {
					lines.push(`### ${cause}`, "");
					for (const m of mistakes) {
						lines.push(`- **${m.concept}**`);
						if (m.problemStatement && m.problemStatement.trim().length > 0) {
							const problem = cleanMistakeProvenance(m.problemStatement);
							if (problem.text) lines.push(`  - *Problem:* ${problem.text}`);
							if (problem.href) lines.push(`  - *Source:* [Jump to message](${problem.href})`);
						}
						lines.push(`  - *Why it happened:* ${cleanMistakeProvenance(m.whyHappened).text}`);
						lines.push(`  - *How to avoid:* ${cleanMistakeProvenance(m.howToAvoid).text}`);
					}
					lines.push("");
				}
			}
		}

		const slug = subjectFilter
			? subjectFilter
					.toLowerCase()
					.replace(/[^a-z0-9]+/g, "-")
					.replace(/^-+|-+$/g, "")
					.slice(0, 48) || "subject"
			: "all";
		const filename = `mistakes-${slug}.md`;

		return new Response(lines.join("\n").trimEnd() + "\n", {
			status: 200,
			headers: {
				"Content-Type": "text/markdown; charset=utf-8",
				"Content-Disposition": `attachment; filename="${filename}"`,
			},
		});
	})
	.patch("/subjects/:name", async (c) => {
		const name = decodeURIComponent(c.req.param("name"));
		let body: unknown;
		try {
			body = await c.req.json();
		} catch {
			return c.json({ error: "Invalid JSON body" }, 400);
		}
		if (!Value.Check(updateSubjectInputSchema, body)) {
			return c.json({ error: "Invalid subject update payload" }, 400);
		}
		const store = await getMistakesStore();
		const updated = store.updateSubject(name, body);
		return c.json({ subject: updated }, 200);
	})
	.get("/drill-prompt", async (c) => {
		const idsParam = c.req.query("ids") ?? "";
		const ids = idsParam.split(",").map((s) => s.trim()).filter(Boolean);
		if (ids.length === 0) {
			return c.json({ prompt: "", mistakes: [] }, 200);
		}
		const store = await getMistakesStore();
		return c.json(store.buildDrillPrompt(ids), 200);
	})
	.post("/", async (c) => {
		let body: unknown;
		try {
			body = await c.req.json();
		} catch {
			return c.json({ error: "Invalid JSON body" }, 400);
		}
		if (!Value.Check(createMistakeInputSchema, body)) {
			return c.json({ error: "Invalid mistake payload" }, 400);
		}
		const store = await getMistakesStore();
		const created = store.create({
			...body,
			sourceKind: body.sourceKind ?? "manual",
			status: body.status ?? "saved",
		});
		return c.json({ mistake: created }, 201);
	})
	.patch("/:id", async (c) => {
		const id = c.req.param("id");
		let body: unknown;
		try {
			body = await c.req.json();
		} catch {
			return c.json({ error: "Invalid JSON body" }, 400);
		}
		if (!Value.Check(updateMistakeInputSchema, body)) {
			return c.json({ error: "Invalid mistake update payload" }, 400);
		}
		const store = await getMistakesStore();
		const updated = store.update(id, body);
		if (!updated) return c.json({ error: "Not found" }, 404);
		return c.json({ mistake: updated }, 200);
	})
	.delete("/:id", async (c) => {
		const id = c.req.param("id");
		const store = await getMistakesStore();
		const deleted = store.softDelete(id);
		if (!deleted) return c.json({ error: "Not found" }, 404);
		return c.json({ mistake: deleted }, 200);
	})
	.post("/:id/restore", async (c) => {
		const id = c.req.param("id");
		const store = await getMistakesStore();
		try {
			const restored = store.restore(id);
			if (!restored) return c.json({ error: "Not found" }, 404);
			return c.json({ mistake: restored }, 200);
		} catch (error) {
			if (error instanceof MistakeRestoreExpiredError) {
				return c.json({ error: error.message }, 409);
			}
			throw error;
		}
	});
