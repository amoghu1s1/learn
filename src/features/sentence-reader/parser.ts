/**
 * Sentence reader pure layer (zero DOM, zero TTS): turns Markdown into reveal
 * steps (one sentence each, with atomic SVG/math/code/table/rule blocks) and
 * parses the learner's reader preferences.
 */

export type ReaderUnitKind =
	| "prose"
	| "svg"
	| "math"
	| "code"
	| "heading"
	| "quote"
	| "item"
	| "table"
	| "rule";

export interface ReaderUnit {
	/** Markdown of this step, rendered on its own. */
	markdown: string;
	/** Sentences of one paragraph flow inline; every other step is a block. */
	inline: boolean;
	/** True for the first step of a paragraph/block (starts a new line). */
	startsBlock: boolean;
	/** Semantic kind for specialized rendering (e.g. inline SVG figures). */
	kind: ReaderUnitKind;
	/** 0-based list nesting depth when this step is a list item. */
	listDepth?: number;
	/** True when this list item continues the same list as the previous step. */
	listContinuation?: boolean;
}

export const READER_SOURCE_KINDS = ["chat", "reading", "path_artifact"] as const;
export type ReaderSourceKind = (typeof READER_SOURCE_KINDS)[number];

export function isReaderSourceKind(value: string): value is ReaderSourceKind {
	return (READER_SOURCE_KINDS as readonly string[]).includes(value);
}

const FENCE = /^\s*(```|~~~)/;
const SVG_FENCE_OPEN = /^\s*(```|~~~)\s*svg(?:\s|$)/i;
const QUOTE_MARKER = /^\s*>/;
const LIST_ITEM_RE = /^([ \t]*)([-*+•◦▪]|\d+[.)])(?:[ \t]+(.*)|[ \t]*)$/;
const HEADING_OR_RULE_RE = /^\s*(?:#{1,6}\s|([-*_])\1{2,}\s*$|\|)/;
const BLOCK_MARKER = /^\s*(?:#{1,6}\s|[-*+•◦▪](?:\s|$)|\d+[.)](?:\s|$)|>|\|)/;
const HORIZONTAL_RULE_RE = /^\s*([-*_])\1{2,}\s*$/;

const UNICODE_BULLETS = new Set(["•", "◦", "▪"]);

/** Abbreviations that usually sit mid-sentence before a name, number, or clause. */
const ALWAYS_MID_ABBREV =
	/\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|Rev|Gen|Col|Capt|Lt|Sgt|vs|e\.g|i\.e|et\s+al|Fig|Figs|Eq|Eqs|eq|Sec|sec|Ch|ch|Vol|vol|No|no|pp?|approx|est|cf|resp|incl)\.$/i;
const CONTEXTUAL_MID_ABBREV = /\b(?:etc)\.$/i;

function unquoteLine(line: string): string {
	return line.replace(/^\s*(?:>\s*)*/, "").trim();
}

function leadingColumns(line: string): number {
	let cols = 0;
	for (const ch of line) {
		if (ch === " ") cols += 1;
		else if (ch === "\t") cols += 4 - (cols % 4);
		else break;
	}
	return cols;
}

/** Strip at most `cols` columns of leading whitespace (expanding tabs cleanly). */
function stripIndentColumns(line: string, cols: number): string {
	if (cols <= 0) return line;
	let dropped = 0;
	let i = 0;
	while (i < line.length && dropped < cols) {
		const ch = line[i]!;
		if (ch === " ") {
			dropped += 1;
			i++;
		} else if (ch === "\t") {
			const step = 4 - (dropped % 4);
			if (dropped + step <= cols) {
				dropped += step;
				i++;
			} else {
				const rem = dropped + step - cols;
				return " ".repeat(rem) + line.slice(i + 1);
			}
		} else {
			break;
		}
	}
	return line.slice(i);
}

function detectMathOpen(trimmed: string): "$$" | "\\]" | null {
	const dollars = trimmed.split("$$").length - 1;
	if (trimmed.startsWith("$$") && dollars % 2 === 1) return "$$";
	if (trimmed.startsWith("\\[") && !trimmed.includes("\\]")) return "\\]";
	return null;
}

function isEscapedAt(text: string, idx: number): boolean {
	let backslashes = 0;
	for (let i = idx - 1; i >= 0 && text[i] === "\\"; i--) backslashes++;
	return backslashes % 2 === 1;
}

function matchBacktickSpan(text: string, start: number): number {
	let ticks = 0;
	while (text[start + ticks] === "`") ticks++;
	let i = start + ticks;
	while (i < text.length) {
		if (text[i] === "\n") return -1;
		if (text[i] === "`") {
			let run = 0;
			while (text[i + run] === "`") run++;
			if (run === ticks) return i + run;
			i += run;
			continue;
		}
		i++;
	}
	return -1;
}

function matchDelimited(text: string, start: number, close: string, singleLine: boolean): number {
	let i = start;
	while (i < text.length) {
		if (singleLine && text[i] === "\n") return -1;
		if (text.startsWith(close, i) && !isEscapedAt(text, i)) return i + close.length;
		i++;
	}
	return -1;
}

function matchMarkdownLink(text: string, start: number): number {
	let i = start;
	if (text[i] === "!") i++;
	if (text[i] !== "[") return -1;
	i++;
	let depth = 1;
	while (i < text.length && depth > 0) {
		if (text[i] === "\n") return -1;
		if (!isEscapedAt(text, i)) {
			if (text[i] === "[") depth++;
			else if (text[i] === "]") depth--;
		}
		i++;
	}
	if (depth !== 0 || text[i] !== "(") return -1;
	i++;
	let parenDepth = 1;
	while (i < text.length && parenDepth > 0) {
		if (text[i] === "\n") return -1;
		if (!isEscapedAt(text, i)) {
			if (text[i] === "(") parenDepth++;
			else if (text[i] === ")") parenDepth--;
		}
		i++;
	}
	return parenDepth === 0 ? i : -1;
}

/** Replace spans a sentence break must never land in (math, code, links, URLs)
 *  with placeholders; returns the masked text and a restore function. */
function maskSpans(text: string): { masked: string; restore: (s: string) => string } {
	const spans: string[] = [];
	const pushSpan = (raw: string) => {
		spans.push(raw);
		return `\u0000${spans.length - 1}\u0000`;
	};
	let out = "";
	let i = 0;
	while (i < text.length) {
		if (text[i] === "`") {
			const end = matchBacktickSpan(text, i);
			if (end !== -1) {
				out += pushSpan(text.slice(i, end));
				i = end;
				continue;
			}
		} else if (text.startsWith("$$", i) && !isEscapedAt(text, i)) {
			const end = matchDelimited(text, i + 2, "$$", false);
			if (end !== -1) {
				out += pushSpan(text.slice(i, end));
				i = end;
				continue;
			}
		} else if (text.startsWith("\\[", i) && !isEscapedAt(text, i)) {
			const end = matchDelimited(text, i + 2, "\\]", false);
			if (end !== -1) {
				out += pushSpan(text.slice(i, end));
				i = end;
				continue;
			}
		} else if (text.startsWith("\\(", i) && !isEscapedAt(text, i)) {
			const end = matchDelimited(text, i + 2, "\\)", false);
			if (end !== -1) {
				out += pushSpan(text.slice(i, end));
				i = end;
				continue;
			}
		} else if (text[i] === "$" && !isEscapedAt(text, i)) {
			const end = matchDelimited(text, i + 1, "$", true);
			if (end !== -1 && end > i + 2) {
				out += pushSpan(text.slice(i, end));
				i = end;
				continue;
			}
		} else if ((text[i] === "[" || text.startsWith("![", i)) && !isEscapedAt(text, i)) {
			const end = matchMarkdownLink(text, i);
			if (end !== -1) {
				out += pushSpan(text.slice(i, end));
				i = end;
				continue;
			}
		} else if (text.startsWith("http://", i) || text.startsWith("https://", i)) {
			const urlMatch = /^https?:\/\/[^\s<>()]+/.exec(text.slice(i));
			if (urlMatch) {
				const raw = urlMatch[0].replace(/[.,!?;:'")]+$/, "");
				if (raw.length > "https://".length) {
					out += pushSpan(raw);
					i += raw.length;
					continue;
				}
			}
		}
		out += text[i]!;
		i++;
	}
	return {
		masked: out,
		restore: (s) => s.replace(/\u0000(\d+)\u0000/g, (_, idx) => spans[Number(idx)] ?? ""),
	};
}

function shouldMergeSegments(prev: string, next: string): boolean {
	if (/^\d+[.)]$/.test(next)) return true;
	if (ALWAYS_MID_ABBREV.test(prev)) return true;
	if (CONTEXTUAL_MID_ABBREV.test(prev) && /^[a-z0-9,(]/.test(next)) return true;
	return false;
}

const EMPHASIS_MARKERS = ["**", "__", "~~", "*", "_"] as const;

function updateEmphasisStack(text: string, stack: string[]): void {
	let i = 0;
	while (i < text.length) {
		if (text[i] === "\\" || text[i] === "\u0000") {
			if (text[i] === "\\") i += 2;
			else {
				const close = text.indexOf("\u0000", i + 1);
				i = close === -1 ? i + 1 : close + 1;
			}
			continue;
		}
		const marker = EMPHASIS_MARKERS.find((m) => text.startsWith(m, i));
		if (!marker) {
			i++;
			continue;
		}
		// Avoid treating word-internal underscores (snake_case) as emphasis toggles.
		if (
			marker === "_" &&
			i > 0 &&
			/\w/.test(text[i - 1]!) &&
			i + 1 < text.length &&
			/\w/.test(text[i + 1]!)
		) {
			i++;
			continue;
		}
		if (stack.length > 0 && stack[stack.length - 1] === marker) {
			stack.pop();
		} else {
			stack.push(marker);
		}
		i += marker.length;
	}
}

/** Balance inline emphasis delimiters (`**`, `__`, `~~`, `*`, `_`) across
 *  sentence breaks so bold/italic spans keep their styling per step. */
function balanceEmphasisAcrossSegments(segments: string[]): string[] {
	const stack: string[] = [];
	const balanced: string[] = [];
	for (const rawSeg of segments) {
		let seg = rawSeg;
		// Strip a leading closing marker left behind when a break landed right before `**` / `*`.
		while (stack.length > 0) {
			const top = stack[stack.length - 1]!;
			if (seg.startsWith(top) && (seg.length === top.length || /\s/.test(seg[top.length]!))) {
				stack.pop();
				seg = seg.slice(top.length).trimStart();
			} else {
				break;
			}
		}
		if (seg === "") continue;
		const prefix = stack.join("");
		updateEmphasisStack(seg, stack);
		const suffix = [...stack].reverse().join("");
		balanced.push(`${prefix}${seg}${suffix}`);
	}
	return balanced;
}

/** Prevent CommonMark from interpreting an inline sentence fragment (like `"2."`
 *  or `"1998."`) as a block-level list item or heading. */
function guardInlineBlockSyntax(markdown: string): string {
	return markdown
		.replace(/^(\s*\d+)([.)])(\s|$)/, "$1\\$2$3")
		.replace(/^(\s*)([-*+]|#{1,6})(\s)/, "$1\\$2$3");
}

/** Remove inline (non-line-anchored) fenced ```svg spans so raw SVG markup
 *  never surfaces as a readable prose sentence. Line-anchored top-level svg
 *  fences are handled as atomic figure units by splitBlocks. */
function stripInlineSvgFences(text: string): string {
	return text
		.replace(/```\s*svg\b[\s\S]*?```/gi, " ")
		.replace(/~~~\s*svg\b[\s\S]*?~~~/gi, " ");
}

function segmentSentences(paragraph: string): string[] {
	const { masked, restore } = maskSpans(stripInlineSvgFences(paragraph));
	const segmenter = new Intl.Segmenter(undefined, { granularity: "sentence" });
	const raw: string[] = [];
	for (const { segment } of segmenter.segment(masked)) {
		const s = segment.trim();
		if (s !== "") raw.push(s);
	}
	const merged: string[] = [];
	for (const seg of raw) {
		const prev = merged[merged.length - 1];
		if (prev !== undefined && shouldMergeSegments(prev, seg)) {
			merged[merged.length - 1] = `${prev} ${seg}`;
		} else {
			merged.push(seg);
		}
	}
	return balanceEmphasisAcrossSegments(merged)
		.map((seg) => guardInlineBlockSyntax(restore(seg).trim()))
		.filter((s) => s !== "");
}

interface RawBlock {
	text: string;
	atomic: boolean;
	kind?: ReaderUnitKind;
}

function isSingleLineDisplayMath(trimmed: string): boolean {
	if (trimmed.startsWith("$$") && trimmed.endsWith("$$") && trimmed.length > 4) {
		return trimmed.split("$$").length - 1 === 2;
	}
	if (trimmed.startsWith("\\[") && trimmed.endsWith("\\]") && trimmed.length > 4) {
		return true;
	}
	return false;
}

/** Split Markdown into blocks: top-level fenced SVG/code blocks and `$$` / `\[`
 *  display math stay whole as atomic units; everything else breaks at blank lines
 *  (keeping quote/callout lines and indented list continuations attached). */
function splitBlocks(markdown: string): RawBlock[] {
	const rawLines = markdown.split("\n");
	const blocks: RawBlock[] = [];
	let buf: string[] = [];
	let fence: string | null = null;
	let fenceKind: ReaderUnitKind = "code";
	let fenceContained = false;
	/** Contained (quote/list) svg fences are skipped outright: they cannot be
	 *  rendered as figures there, so emitting them would leak raw markup. */
	let fenceSkip = false;
	let inMath: "$$" | "\\]" | null = null;
	let mathContained = false;
	let listContentIndent: number | null = null;
	const flush = (atomic: boolean, kind?: ReaderUnitKind) => {
		// Trim only outer blank lines so leading list/continuation indent is preserved.
		while (buf.length > 0 && buf[0]!.trim() === "") buf.shift();
		while (buf.length > 0 && buf[buf.length - 1]!.trim() === "") buf.pop();
		const text = buf.join("\n");
		if (text.trim() !== "") blocks.push({ text, atomic, ...(kind ? { kind } : {}) });
		buf = [];
		listContentIndent = null;
	};
	for (let i = 0; i < rawLines.length; i++) {
		const line = rawLines[i]!;
		const unquoted = unquoteLine(line);
		if (fence !== null) {
			if (fenceSkip) {
				if (unquoted.startsWith(fence)) {
					const rest = unquoted.slice(fence.length).trim();
					fence = null;
					fenceSkip = false;
					fenceContained = false;
					fenceKind = "code";
					if (rest) buf.push(rest);
				}
				continue;
			}
			const closing = unquoted.startsWith(fence);
			if (closing && !fenceContained) {
				const idx = line.indexOf(fence);
				buf.push(idx >= 0 ? line.slice(0, idx + fence.length) : line);
			} else {
				buf.push(line);
			}
			if (closing) {
				// Text trailing the closing fence on the same line is prose
				// AFTER the block, not part of it (it broke extractSvgSource).
				const rest = unquoted.slice(fence.length).trim();
				const closedKind = fenceKind;
				fence = null;
				if (!fenceContained) {
					flush(true, closedKind);
					if (rest) buf.push(rest);
				}
				fenceContained = false;
				fenceKind = "code";
			}
			continue;
		}
		if (inMath !== null) {
			buf.push(line);
			if (line.includes(inMath)) {
				inMath = null;
				if (!mathContained) flush(true, "math");
				mathContained = false;
			}
			continue;
		}
		const isQuote = QUOTE_MARKER.test(line);
		const cols = leadingColumns(line);
		const inListContinuation = listContentIndent !== null && cols >= listContentIndent;
		const contained = isQuote || inListContinuation;
		const f = FENCE.exec(unquoted);
		if (f) {
			const isSvgFence = SVG_FENCE_OPEN.test(unquoted);
			if (isSvgFence && contained) {
				// Skip the whole contained svg fence (preceding quote/list
				// prose flushes as its own block); never emit it as prose.
				flush(false);
				fence = f[1] ?? "```";
				fenceKind = "svg";
				fenceContained = true;
				fenceSkip = true;
				continue;
			}
			if (!contained) flush(false);
			fence = f[1] ?? "```";
			fenceKind = isSvgFence ? "svg" : "code";
			fenceContained = contained;
			fenceSkip = false;
			buf.push(line);
			continue;
		}
		if (!contained && isSingleLineDisplayMath(unquoted)) {
			flush(false);
			buf.push(line);
			flush(true, "math");
			continue;
		}
		const mathOpen = detectMathOpen(unquoted);
		if (mathOpen !== null) {
			if (!contained) flush(false);
			inMath = mathOpen;
			mathContained = contained;
			buf.push(line);
			continue;
		}
		if (line.trim() === "") {
			if (listContentIndent !== null) {
				let nextIdx = i + 1;
				while (nextIdx < rawLines.length && rawLines[nextIdx]!.trim() === "") nextIdx++;
				const next = rawLines[nextIdx];
				if (next !== undefined && !LIST_ITEM_RE.test(next) && leadingColumns(next) >= listContentIndent) {
					buf.push(line);
					continue;
				}
			}
			flush(false);
			continue;
		}
		const listMatch = LIST_ITEM_RE.exec(line);
		if (listMatch) {
			listContentIndent = leadingColumns(line) + listMatch[2]!.length + 1;
		} else if (!isQuote && listContentIndent !== null && cols < listContentIndent) {
			listContentIndent = null;
		}
		buf.push(line);
	}
	if (fence !== null) {
		// Skipped contained svg and unclosed top-level svg fences are dropped
		// rather than flushed as prose containing raw `<svg…` markup.
		if (fenceSkip || (!fenceContained && fenceKind === "svg")) buf = [];
		else if (!fenceContained) flush(true, fenceKind);
		else flush(false);
	}
	else if (inMath !== null && !mathContained) flush(true, "math");
	else flush(false);
	return blocks;
}

function isTable(text: string): boolean {
	const lines = text.split("\n");
	return (
		lines.length >= 2 &&
		lines[0]!.includes("|") &&
		/^\s*\|?[\s:|-]+\|?\s*$/.test(lines[1]!) &&
		lines[1]!.includes("-")
	);
}

function normalizeListItemMarkdown(lines: string[], indent: number, marker: string): string {
	const dedented = lines.map((line) => (line.trim() === "" ? "" : stripIndentColumns(line, indent)));
	if (UNICODE_BULLETS.has(marker)) {
		dedented[0] = dedented[0]!.replace(marker, "-");
	}
	return dedented.join("\n").trim();
}

/** Extract raw SVG markup from a fenced ```` ```svg ```` / `~~~svg` unit. */
export function extractSvgSource(markdown: string): string | null {
	const match = /^\s*(```|~~~)\s*svg[^\n]*\n([\s\S]*?)\n\s*\1\s*$/i.exec(markdown.trim());
	if (!match) return null;
	const inner = match[2]?.trim() ?? "";
	return inner || null;
}

/**
 * Strip leading YAML frontmatter (only at index 0, only when the block between
 * the `---` fences consists of key-value lines / indented continuations), so
 * imported artifacts never leak raw `id:`/`kind:`/`links:` metadata as prose.
 * Mid-document `---` thematic breaks are never touched.
 */
export function stripLeadingFrontmatter(markdown: string): string {
	const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(markdown);
	if (!match) return markdown;
	const lines = (match[1] ?? "").split(/\r?\n/).filter((l) => l.trim() !== "");
	if (lines.length === 0) return markdown;
	const isKvLine = (l: string) => /^[A-Za-z0-9_-]+\s*:/.test(l);
	const isFrontmatterLine = (l: string) =>
		isKvLine(l) || /^\s+-(\s|$)/.test(l) || /^\s+\S/.test(l);
	if (!lines.some((l) => isKvLine(l) && !/^\s/.test(l))) return markdown;
	if (!lines.every(isFrontmatterLine)) return markdown;
	return markdown.slice(match[0].length).replace(/^(?:\r?\n)+/, "");
}

/** The reveal steps of a Markdown passage. */
export function splitReaderUnits(markdown: string): ReaderUnit[] {
	const units: ReaderUnit[] = [];
	let indentStack: number[] = [];
	let prevWasListItem = false;
	const resetList = () => {
		indentStack = [];
		prevWasListItem = false;
	};
	const pushProse = (lines: string[]) => {
		if (lines.length === 0) return;
		resetList();
		const sentences = segmentSentences(lines.join(" "));
		sentences.forEach((s, i) =>
			units.push({ markdown: s, inline: true, startsBlock: i === 0, kind: "prose" }),
		);
	};

	for (const block of splitBlocks(stripLeadingFrontmatter(markdown))) {
		if (block.atomic) {
			resetList();
			units.push({
				markdown: block.text,
				inline: false,
				startsBlock: true,
				kind: block.kind ?? "code",
			});
			continue;
		}
		if (isTable(block.text)) {
			resetList();
			units.push({ markdown: block.text, inline: false, startsBlock: true, kind: "table" });
			continue;
		}
		if (HORIZONTAL_RULE_RE.test(block.text)) {
			resetList();
			units.push({ markdown: block.text, inline: false, startsBlock: true, kind: "rule" });
			continue;
		}
		const lines = block.text.split("\n");
		if (lines.some((l) => BLOCK_MARKER.test(l))) {
			type ChunkKind = "prose" | "quote" | "item" | "heading";
			let kind: ChunkKind | null = null;
			let current: string[] = [];
			let itemIndent = 0;
			let itemMarker = "";
			let inFence: string | null = null;
			let inMath: "$$" | "\\]" | null = null;

			const flushChunk = () => {
				if (current.length === 0 || kind === null) return;
				if (kind === "prose") {
					pushProse(current);
				} else if (kind === "item") {
					while (indentStack.length > 0 && indentStack[indentStack.length - 1]! > itemIndent) {
						indentStack.pop();
					}
					if (indentStack.length === 0 || indentStack[indentStack.length - 1]! < itemIndent) {
						indentStack.push(itemIndent);
					}
					const listDepth = indentStack.length - 1;
					const itemMarkdown = stripInlineSvgFences(normalizeListItemMarkdown(current, itemIndent, itemMarker));
					if (itemMarkdown.trim()) {
						units.push({
							markdown: itemMarkdown,
							inline: false,
							startsBlock: true,
							kind: "item",
							listDepth,
							...(prevWasListItem ? { listContinuation: true } : {}),
						});
					}
					prevWasListItem = true;
				} else {
					resetList();
					const chunkMarkdown = stripInlineSvgFences(current.join("\n"));
					if (chunkMarkdown.trim()) {
						units.push({
							markdown: chunkMarkdown,
							inline: false,
							startsBlock: true,
							kind,
						});
					}
				}
				current = [];
				kind = null;
			};

			for (const line of lines) {
				const unquoted = unquoteLine(line);
				if (inFence !== null) {
					current.push(line);
					if (unquoted.startsWith(inFence)) inFence = null;
					continue;
				}
				if (inMath !== null) {
					current.push(line);
					if (line.includes(inMath)) inMath = null;
					continue;
				}
				const isQuote = QUOTE_MARKER.test(line);
				const listMatch = !isQuote ? LIST_ITEM_RE.exec(line) : null;
				const isHeadingOrRule =
					!isQuote &&
					!listMatch &&
					(HEADING_OR_RULE_RE.test(line) || HORIZONTAL_RULE_RE.test(line));

				if (isQuote) {
					if (kind !== "quote") {
						flushChunk();
						kind = "quote";
					}
				} else if (listMatch) {
					flushChunk();
					kind = "item";
					itemIndent = leadingColumns(line);
					itemMarker = listMatch[2]!;
				} else if (isHeadingOrRule) {
					flushChunk();
					kind = "heading";
				} else if (kind === null || kind === "heading" || kind === "quote") {
					flushChunk();
					kind = "prose";
				}
				current.push(line);
				const f = FENCE.exec(unquoted);
				if (f) inFence = f[1] ?? "```";
				else inMath = detectMathOpen(unquoted);
			}
			flushChunk();
			continue;
		}
		pushProse(lines);
	}
	return units;
}

export const SPOTLIGHT_MODES = ["blur", "dim", "hide", "off"] as const;
export type SpotlightMode = (typeof SPOTLIGHT_MODES)[number];

export function nextSpotlightMode(current: SpotlightMode): SpotlightMode {
	const idx = SPOTLIGHT_MODES.indexOf(current);
	return SPOTLIGHT_MODES[(idx + 1) % SPOTLIGHT_MODES.length]!;
}

export const READER_FONT_FAMILIES = [
	"inherit",
	"Atkinson Hyperlegible Next",
	"Lexend",
	"Source Sans 3",
] as const;

export type ReaderFontFamily = (typeof READER_FONT_FAMILIES)[number];

export interface ReaderPrefs {
	/** How unrevealed / non-focused sentences are treated. */
	spotlightMode: SpotlightMode;
	/** Prose font size in px. */
	fontSize: number;
	/** Local font override ("inherit" uses global Appearance setting). */
	fontFamily: ReaderFontFamily;
	/** Local line-height override (null = inherit global Appearance setting; 1.2–2.4). */
	lineHeight: number | null;
	/** Local letter-spacing override in em (null = inherit; 0–0.15). */
	letterSpacing: number | null;
	/** Local word-spacing override in em (null = inherit; 0–0.4). */
	wordSpacing: number | null;
	/** Column width in rem (32–72). */
	columnWidth: number;
}

export const READER_PREFS_KEY = "lh-reader-v2";
export const FONT_SIZE_MIN = 14;
export const FONT_SIZE_MAX = 32;
export const READER_LINE_HEIGHT_MIN = 1.2;
export const READER_LINE_HEIGHT_MAX = 2.4;
export const READER_LETTER_SPACING_MIN = 0;
export const READER_LETTER_SPACING_MAX = 0.15;
export const READER_WORD_SPACING_MIN = 0;
export const READER_WORD_SPACING_MAX = 0.4;
export const READER_COLUMN_WIDTH_MIN = 32;
export const READER_COLUMN_WIDTH_MAX = 72;

export const READER_DYSLEXIA_PRESET = {
	fontFamily: "Atkinson Hyperlegible Next",
	lineHeight: 1.9,
	letterSpacing: 0.05,
	wordSpacing: 0.16,
	spotlightMode: "blur",
} as const satisfies Pick<
	ReaderPrefs,
	"fontFamily" | "lineHeight" | "letterSpacing" | "wordSpacing" | "spotlightMode"
>;

/** Twig's tuned reading preset. */
export const DEFAULT_READER_PREFS: ReaderPrefs = {
	spotlightMode: "blur",
	fontSize: 24,
	fontFamily: "Lexend",
	lineHeight: 2.05,
	letterSpacing: 0.05,
	wordSpacing: 0.15,
	columnWidth: 46,
};

/** Whether every dyslexia-friendly comfort knob matches the preset. */
export function isReaderDyslexiaActive(
	prefs: Pick<
		ReaderPrefs,
		"fontFamily" | "lineHeight" | "letterSpacing" | "wordSpacing" | "spotlightMode"
	>,
): boolean {
	return (
		prefs.fontFamily === READER_DYSLEXIA_PRESET.fontFamily &&
		prefs.lineHeight === READER_DYSLEXIA_PRESET.lineHeight &&
		prefs.letterSpacing === READER_DYSLEXIA_PRESET.letterSpacing &&
		prefs.wordSpacing === READER_DYSLEXIA_PRESET.wordSpacing &&
		prefs.spotlightMode === READER_DYSLEXIA_PRESET.spotlightMode
	);
}

/** Parse the stored preferences, falling back per field to the defaults. */
export function parseReaderPrefs(raw: string | null): ReaderPrefs {
	const d = DEFAULT_READER_PREFS;
	let o: Record<string, unknown> = {};
	try {
		const v: unknown = raw === null ? {} : JSON.parse(raw);
		if (v !== null && typeof v === "object" && !Array.isArray(v)) {
			o = v as Record<string, unknown>;
		}
	} catch {
		// Corrupt storage: defaults.
	}
	const num = (x: unknown, lo: number, hi: number, fallback: number) =>
		typeof x === "number" && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : fallback;
	const optNum = (x: unknown, lo: number, hi: number, fallback: number | null): number | null => {
		if (x === null) return null;
		if (typeof x !== "number" || !Number.isFinite(x)) return fallback;
		const rounded = Math.round(Math.min(hi, Math.max(lo, x)) * 100) / 100;
		return rounded === 0 ? 0 : rounded;
	};
	const spotlightMode: SpotlightMode =
		typeof o.spotlightMode === "string" && (SPOTLIGHT_MODES as readonly string[]).includes(o.spotlightMode)
			? (o.spotlightMode as SpotlightMode)
			: d.spotlightMode;
	return {
		spotlightMode,
		fontSize: Math.round(num(o.fontSize, FONT_SIZE_MIN, FONT_SIZE_MAX, d.fontSize)),
		fontFamily:
			typeof o.fontFamily === "string" &&
			(READER_FONT_FAMILIES as readonly string[]).includes(o.fontFamily)
				? (o.fontFamily as ReaderFontFamily)
				: d.fontFamily,
		lineHeight: optNum(o.lineHeight, READER_LINE_HEIGHT_MIN, READER_LINE_HEIGHT_MAX, d.lineHeight),
		letterSpacing: optNum(
			o.letterSpacing,
			READER_LETTER_SPACING_MIN,
			READER_LETTER_SPACING_MAX,
			d.letterSpacing,
		),
		wordSpacing: optNum(
			o.wordSpacing,
			READER_WORD_SPACING_MIN,
			READER_WORD_SPACING_MAX,
			d.wordSpacing,
		),
		columnWidth: Math.round(
			num(o.columnWidth, READER_COLUMN_WIDTH_MIN, READER_COLUMN_WIDTH_MAX, d.columnWidth),
		),
	};
}

/** Clamp a 0-based unit index against a passage's total unit count. */
export function clampUnitIndex(saved: number | null | undefined, total: number): number {
	if (total <= 0) return 0;
	if (typeof saved !== "number" || !Number.isFinite(saved) || saved < 0) return 0;
	return Math.min(total - 1, Math.round(saved));
}
