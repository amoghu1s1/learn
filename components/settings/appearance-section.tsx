"use client";
/**
 * The Appearance + Graph sections (thin settings wave; studio wave).
 *
 * Appearance controls resolve against the factory in the provider; writes
 * PUT the whole appearance section and hand the delta back so the CSS
 * variables move IMMEDIATELY.
 *
 * Preserves Learn's transcript width slider, compact session list,
 * adaptive questions toggle, and StartExpandedSwitches alongside Twig's
 * ModeCards, ThemeCards, live reading specimen, dyslexia preset, and
 * reading typography controls.
 */

import { useEffect, useRef, useState } from "react";
import { RotateCcwIcon } from "@/components/icons";
import {
	DISCLOSURE_KINDS,
	DISCLOSURES,
	EXTRACTION_CHUNK_TOKENS_FLOOR,
	PROSE_LETTER_SPACING_MAX,
	PROSE_LETTER_SPACING_MIN,
	PROSE_WORD_SPACING_MAX,
	PROSE_WORD_SPACING_MIN,
	resolveSettings,
	THEME_COLOR_KEYS,
	TRANSCRIPT_WIDTH_MAX_REM,
	TRANSCRIPT_WIDTH_MIN_REM,
	TRANSCRIPT_WIDTH_STEP_REM,
	type AppearanceSettings,
	type DisclosureKind,
	type GraphSettings,
	type Theme,
	type ThemeColorKey,
} from "@/src/core";
import { MenuShell } from "@/components/menu-shell";
import { useInteractionLayers } from "@/components/interaction-layers";
import { Hint } from "@/components/ui/hint";
import { BUNDLED_READING_FONTS, useAppearance } from "./appearance.tsx";
import { FontMenuList } from "./model-menu";
import { ModeCards } from "./mode-cards.tsx";
import { ThemeCards } from "./theme-cards.tsx";
import {
	CommitInput,
	SettingsCard,
	SettingsGroup,
	SettingsMenuTrigger,
	SettingsRow,
	Toggle,
	type SettingsCommitResult,
} from "./controls.tsx";

/** The slider position past the last width step: Full (no cap). */
const TRANSCRIPT_FULL_POSITION = TRANSCRIPT_WIDTH_MAX_REM + TRANSCRIPT_WIDTH_STEP_REM;

/** The transcript width's label: px at the root's 16px rem, or Full.
 *  Exported for tests. */
export function transcriptWidthLabel(rem: number | null): string {
	return rem === null ? "Full" : `${rem * 16}px`;
}

/**
 * Transcript width: a slider whose last position is Full. The thumb moves
 * a local draft while dragging; the section PUT happens once, on the
 * native `change` (release / keyboard step) — not one write per tick.
 */
function TranscriptWidthSlider({ value, onCommit }: { value: number | null; onCommit: (rem: number | null) => void }) {
	const position = value ?? TRANSCRIPT_FULL_POSITION;
	const [draft, setDraft] = useState(position);
	const inputRef = useRef<HTMLInputElement>(null);
	const commitRef = useRef(onCommit);
	commitRef.current = onCommit;
	useEffect(() => setDraft(position), [position]);
	useEffect(() => {
		const input = inputRef.current;
		if (!input) return;
		const onChange = () => {
			const next = Number(input.value);
			commitRef.current(next >= TRANSCRIPT_FULL_POSITION ? null : next);
		};
		input.addEventListener("change", onChange);
		return () => input.removeEventListener("change", onChange);
	}, []);
	const draftRem = draft >= TRANSCRIPT_FULL_POSITION ? null : draft;
	return (
		<span className="flex items-center gap-2">
			<input
				ref={inputRef}
				type="range"
				aria-label="Transcript width"
				aria-valuetext={transcriptWidthLabel(draftRem)}
				data-testid="input-transcript-width"
				min={TRANSCRIPT_WIDTH_MIN_REM}
				max={TRANSCRIPT_FULL_POSITION}
				step={TRANSCRIPT_WIDTH_STEP_REM}
				value={draft}
				onChange={(e) => setDraft(Number(e.target.value))}
				className="h-1.5 w-32 accent-primary"
			/>
			<span data-testid="transcript-width-value" className="w-12 text-right font-mono text-xs tabular-nums text-muted-foreground">
				{transcriptWidthLabel(draftRem)}
			</span>
		</span>
	);
}

/** The factory reading family — the DEFAULT row's identity (unset =
 *  this). Exported for tests. */
export const DEFAULT_READING_FONT = "Source Sans 3";

/** The dev-browser fallback list (queryLocalFonts is absent there):
 *  the app's own knowns plus ubiquitous families. Exported for tests. */
export const CURATED_FALLBACK_FONTS: readonly string[] = [
	"Arial",
	"Atkinson Hyperlegible Next",
	"CMU Serif",
	"Courier New",
	"Georgia",
	"Helvetica",
	"Helvetica Neue",
	"JetBrains Mono",
	"Lexend",
	"Menlo",
	"Times New Roman",
	"Trebuchet MS",
	"Verdana",
];

/** Global Typography preset tuned for easier tracking & reduced crowding. */
export const DYSLEXIA_PRESET_TYPOGRAPHY = {
	fontFamily: "Atkinson Hyperlegible Next",
	proseLineHeight: 1.9,
	proseLetterSpacing: 0.05,
	proseWordSpacing: 0.16,
} as const;

/** True when all four dyslexia-friendly typography settings match the preset. */
export function isDyslexiaPresetActive(appearance: AppearanceSettings | undefined): boolean {
	return (
		appearance?.fontFamily === DYSLEXIA_PRESET_TYPOGRAPHY.fontFamily &&
		appearance?.proseLineHeight === DYSLEXIA_PRESET_TYPOGRAPHY.proseLineHeight &&
		appearance?.proseLetterSpacing === DYSLEXIA_PRESET_TYPOGRAPHY.proseLetterSpacing &&
		appearance?.proseWordSpacing === DYSLEXIA_PRESET_TYPOGRAPHY.proseWordSpacing
	);
}

/** Enable the dyslexia-friendly typography preset, or restore default typography. */
export function composeDyslexiaPreset(
	appearance: AppearanceSettings | undefined,
	enable: boolean,
): AppearanceSettings {
	if (enable) {
		return {
			...appearance,
			...DYSLEXIA_PRESET_TYPOGRAPHY,
		};
	}
	return {
		...appearance,
		fontFamily: null,
		proseLineHeight: undefined,
		proseLetterSpacing: undefined,
		proseWordSpacing: undefined,
	};
}

function commitBoundedDecimal(
	raw: string,
	min: number,
	max: number,
	apply: (value: number | undefined) => boolean | Promise<boolean>,
): boolean | Promise<boolean> {
	if (raw === "") return apply(undefined);
	const n = Number(raw);
	if (!Number.isFinite(n)) return false;
	const clamped = Math.min(max, Math.max(min, Math.round(n * 100) / 100));
	return apply(clamped === 0 ? 0 : clamped);
}

/** window.queryLocalFonts' shape as this section consumes it. */
type LocalFontsApi = () => Promise<Array<{ family: string }>>;

function localFontsApi(): LocalFontsApi | null {
	if (typeof window === "undefined") return null;
	return (window as unknown as { queryLocalFonts?: LocalFontsApi }).queryLocalFonts ?? null;
}

/** Compose the reading-font pick: null (or blank) = the factory
 *  Source Sans 3; otherwise the family verbatim. Pure — exported for tests. */
export function composeFontFamily(
	appearance: AppearanceSettings | undefined,
	family: string | null,
): AppearanceSettings {
	const value = family?.trim() ?? "";
	return { ...appearance, fontFamily: value === "" ? null : value };
}

/** The Colors grid's labels and the one hint that explains a key. */
const COLOR_LABELS: Record<ThemeColorKey, { label: string; note?: string }> = {
	background: { label: "Background" },
	accent: { label: "Accent", note: "Focus rings, toggles, selection" },
	surface: { label: "Surface", note: "Cards, inputs, sidebar" },
	bold: { label: "Bold" },
	border: { label: "Border" },
	italic: { label: "Italic" },
	text: { label: "Text" },
	code: { label: "Inline code" },
	textMuted: { label: "Muted text" },
	error: { label: "Error" },
	success: { label: "Success" },
	warning: { label: "Warning" },
};

/** The legacy test ids of the three pre-theme rows (kept stable). */
const LEGACY_TESTIDS: Partial<Record<ThemeColorKey, string>> = {
	background: "input-background",
	bold: "input-bold-color",
	italic: "input-italic-color",
};

/** The stored override for one theme color ("" = none). Pure — exported
 *  for tests. */
export function colorOverride(appearance: AppearanceSettings | undefined, key: ThemeColorKey): string {
	if (key === "background") return appearance?.background ?? "";
	if (key === "bold") return appearance?.mdRendering?.boldColor ?? "";
	if (key === "italic") return appearance?.mdRendering?.italicColor ?? "";
	return appearance?.colors?.[key] ?? "";
}

/** Compose one override into the section ("" = back to the theme's).
 *  Every other field rides along untouched. Pure — exported for tests. */
export function composeColorOverride(
	appearance: AppearanceSettings | undefined,
	key: ThemeColorKey,
	value: string,
): AppearanceSettings {
	const v = value === "" ? null : value;
	if (key === "background") return { ...appearance, background: v };
	if (key === "bold") return { ...appearance, mdRendering: { ...appearance?.mdRendering, boldColor: v } };
	if (key === "italic") return { ...appearance, mdRendering: { ...appearance?.mdRendering, italicColor: v } };
	const colors = { ...appearance?.colors };
	if (v === null) delete colors[key];
	else colors[key] = v;
	return { ...appearance, colors };
}

/** "Reset all": every color back to the theme's; type knobs untouched. */
export function clearColorOverrides(appearance: AppearanceSettings | undefined): AppearanceSettings {
	const { background: _bg, colors: _colors, ...rest } = appearance ?? {};
	const md = appearance?.mdRendering;
	if (!md) return rest;
	const { boldColor: _b, italicColor: _i, ...mdRest } = md;
	return { ...rest, mdRendering: mdRest };
}

/** Compose a theme pick into the appearance record: palette id rides along
 *  with the display mode the theme implies unless System is active. */
export function composeThemeSelection(
	appearance: AppearanceSettings | undefined,
	picked: Theme,
): AppearanceSettings {
	const mode = appearance?.mode ?? "dark";
	return { ...appearance, theme: picked.id, mode: mode === "system" ? "system" : picked.mode };
}

function ColorOverrideRow({
	colorKey,
	value,
	themeColor,
	effective,
	onCommit,
}: {
	colorKey: ThemeColorKey;
	value: string;
	themeColor: string;
	effective: string;
	onCommit: (next: string) => SettingsCommitResult;
}) {
	const { label, note } = COLOR_LABELS[colorKey];
	const pickerValue = /^#[0-9a-fA-F]{6}$/.test(effective) ? effective : themeColor;
	return (
		<div
			data-testid={`row-color-${colorKey}`}
			className="flex items-center justify-between gap-2.5 rounded-md border border-border/50 bg-background/50 px-2.5 py-2"
		>
			<div className="flex min-w-0 items-center gap-2">
				<label className="relative flex size-5 shrink-0 cursor-pointer items-center justify-center">
					<span
						aria-hidden
						data-testid={`swatch-${colorKey}`}
						className="size-5 rounded-sm border border-border shadow-xs"
						style={{ background: effective }}
					/>
					<input
						type="color"
						aria-label={`Pick ${label.toLowerCase()} color`}
						value={pickerValue}
						onChange={(e) => {
							void onCommit(e.target.value);
						}}
						className="absolute inset-0 cursor-pointer opacity-0"
					/>
				</label>
				<span className="min-w-0">
					<span className="block truncate font-ui text-xs font-medium text-foreground">{label}</span>
					<span className="block truncate text-xs text-muted-foreground">
						{note ? `${note} · Empty = ${themeColor}` : `Empty = ${themeColor}`}
					</span>
				</span>
			</div>
			<span className="flex shrink-0 items-center gap-1">
				<CommitInput
					value={value}
					placeholder={themeColor}
					ariaLabel={`${label.toLowerCase()} hex`}
					testid={LEGACY_TESTIDS[colorKey] ?? `input-color-${colorKey}`}
					onCommit={onCommit}
					className="w-22 px-1.5"
				/>
				{value && (
					<button
						type="button"
						aria-label={`Reset ${label.toLowerCase()}`}
						title={`Reset to ${themeColor}`}
						onClick={() => void onCommit("")}
						className="flex size-6 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
					>
						<RotateCcwIcon className="size-3" />
					</button>
				)}
			</span>
		</div>
	);
}

/** Live reading specimen so learners see typography & color adjustments immediately. */
function LiveReadingSpecimen({ sessionNameSerif }: { sessionNameSerif: boolean }) {
	return (
		<div
			data-testid="appearance-live-specimen"
			className="rounded-lg border border-border/70 bg-background p-4"
		>
			<div className="mb-1.5 flex items-center justify-between text-xs text-muted-foreground">
				<span>Live reading preview</span>
				<span className="font-mono">a =&gt; b !== c</span>
			</div>
			<div
				className={sessionNameSerif ? "font-title text-lg text-foreground" : "font-prose text-lg font-bold text-foreground"}
			>
				Eigenvalues &amp; invariant directions
			</div>
			<p className="lh-prose mt-1.5 text-foreground">
				A vector is an <em>eigenvector</em> when a matrix scales it without rotating it: <strong>Av = λv</strong>.
				In code, check{" "}
				<code data-streamdown="inline-code" className="rounded px-1 py-0.5 font-mono text-[0.9em]">
					norm(A * v - l * v) &lt;= eps
				</code>{" "}
				before iterating.
			</p>
		</div>
	);
}

export function AppearanceSection({
	appearance,
	onSectionChange,
}: {
	/** The record's appearance delta (absent = factory). */
	appearance: AppearanceSettings | undefined;
	/** PUT the whole appearance section; the page re-applies on success. */
	onSectionChange: (next: AppearanceSettings) => boolean | Promise<boolean>;
}) {
	const { appearance: resolved, mode, activeTheme, colors, themes, refreshThemes } = useAppearance();
	const md = appearance?.mdRendering;

	const [fontMenuOpen, setFontMenuOpen] = useState(false);
	const [localFonts, setLocalFonts] = useState<string[] | null | undefined>(undefined);
	const [enumEmpty, setEnumEmpty] = useState(false);
	const menuAnchorRef = useRef<HTMLSpanElement>(null);
	const interactions = useInteractionLayers();

	const openFontMenu = () => {
		setFontMenuOpen((open) => {
			if (!open && localFonts === undefined) {
				const api = localFontsApi();
				if (api === null) {
					setLocalFonts(null);
					setEnumEmpty(false);
				} else {
					void api()
						.then((fonts) => {
							const installed = fonts.map((f) => f.family);
							const families = [...new Set(installed.length ? [...installed, ...Object.keys(BUNDLED_READING_FONTS)] : [])]
								.filter((f) => f !== DEFAULT_READING_FONT)
								.sort((a, b) => a.localeCompare(b));
							if (families.length === 0) {
								setLocalFonts(null);
								setEnumEmpty(true);
							} else {
								setLocalFonts(families);
							}
						})
						.catch(() => {
							setLocalFonts(null);
							setEnumEmpty(false);
						});
				}
			}
			return !open;
		});
	};

	const pickFont = (family: string | null) => {
		setFontMenuOpen(false);
		onSectionChange(composeFontFamily(appearance, family));
	};

	useEffect(() => {
		if (!fontMenuOpen) return;
		const onPointerDown = (e: PointerEvent) => {
			if (!interactions.isElementEligible(document.querySelector<HTMLElement>('[data-testid="font-menu"]'))) return;
			const target = e.target as Node;
			if (menuAnchorRef.current?.contains(target)) return;
			if (target instanceof Element && target.closest("[data-lh-menu]")) return;
			if (target instanceof Element && target.closest('[role="dialog"]')) {
				setFontMenuOpen(false);
			}
		};
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				e.preventDefault();
				e.stopImmediatePropagation();
				setFontMenuOpen(false);
			}
		};
		document.addEventListener("pointerdown", onPointerDown);
		document.addEventListener("keydown", onKeyDown, true);
		return () => {
			document.removeEventListener("pointerdown", onPointerDown);
			document.removeEventListener("keydown", onKeyDown, true);
		};
	}, [fontMenuOpen, interactions]);

	return (
		<>
			<div data-testid="row-mode" className="flex flex-col gap-2 py-1">
				<span className="block font-ui text-sm font-medium text-foreground">Mode</span>
				<ModeCards
					value={mode}
					background={appearance?.background ?? null}
					onSelect={(next) => onSectionChange({ ...appearance, mode: next })}
				/>
			</div>
			<ThemeCards
				themes={themes}
				active={activeTheme}
				appearance={appearance}
				onSelect={(id) => {
					const picked = themes.find((t) => t.id === id);
					if (picked) onSectionChange(composeThemeSelection(appearance, picked));
				}}
				onImported={() => void refreshThemes()}
				onRemoved={(removed) => {
					void refreshThemes();
					if (removed.id === activeTheme.id) onSectionChange({ ...appearance, theme: "default" });
				}}
			/>
			<SettingsGroup
				label="Colors"
				hint="Overrides on top of the theme, preserved when you switch themes"
				testid="group-colors"
				action={
					<button
						type="button"
						data-testid="colors-reset"
						onClick={() => onSectionChange(clearColorOverrides(appearance))}
						className="h-6 shrink-0 rounded-md px-2 font-ui text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
					>
						Reset all
					</button>
				}
			>
				<div className="grid grid-cols-2 gap-2">
					{THEME_COLOR_KEYS.map((key) => (
						<ColorOverrideRow
							key={key}
							colorKey={key}
							value={colorOverride(appearance, key)}
							themeColor={activeTheme.colors[key]}
							effective={colors[key]}
							onCommit={(v) => onSectionChange(composeColorOverride(appearance, key, v))}
						/>
					))}
				</div>
			</SettingsGroup>
			<SettingsGroup label="Typography" hint="Applies to reading prose, transcripts, and notes (Settings chrome stays steady)">
				<LiveReadingSpecimen sessionNameSerif={appearance?.sessionNameSerif ?? true} />
				<SettingsCard>
					<SettingsRow
						label="Dyslexia-friendly preset"
						hint="Atkinson Hyperlegible Next · 1.9 line · 0.05em letter · 0.16em word"
						testid="row-dyslexia-preset"
					>
						<Toggle
							checked={isDyslexiaPresetActive(appearance)}
							label="Dyslexia-friendly preset"
							onChange={(on) => onSectionChange(composeDyslexiaPreset(appearance, on))}
						/>
					</SettingsRow>
					<SettingsRow
						label="Reading font"
						hint={`Empty = ${DEFAULT_READING_FONT}`}
						testid="row-font"
					>
						<span ref={fontMenuOpen ? menuAnchorRef : undefined} className="relative flex items-center gap-2">
							{(() => {
								const triggerButton = (
									<SettingsMenuTrigger
										value={appearance?.fontFamily || DEFAULT_READING_FONT}
										aria-label="Reading font"
										aria-expanded={fontMenuOpen}
										data-testid="font-trigger"
										onClick={openFontMenu}
										className="min-w-28"
									/>
								);
								return fontMenuOpen ? (
									triggerButton
								) : (
									<Hint label="Choose from your installed fonts" side="left">
										{triggerButton}
									</Hint>
								);
							})()}
							{fontMenuOpen && (
								<MenuShell
									preferredSide="down"
									anchorTestid="font-trigger"
									testid="font-menu"
									onClose={() => { setFontMenuOpen(false); return "closed"; }}
									menuClass="lh-surface-pop lh-pop-enter flex w-[18rem] flex-col gap-0.5 rounded-xl border border-border bg-card p-2 text-xs"
								>
									<FontMenuList
										families={localFonts === undefined ? undefined : (localFonts ?? [...CURATED_FALLBACK_FONTS])}
										effectiveFamily={appearance?.fontFamily ?? null}
										onPick={pickFont}
										footer={
											localFonts === undefined
												? undefined
												: localFonts === null
													? enumEmpty
														? "Common families — installed fonts could not be read"
														: "Common families — browser font access unavailable"
													: "Your installed fonts"
										}
									/>
								</MenuShell>
							)}
						</span>
					</SettingsRow>
					<SettingsRow label="Reading font size" hint={`${resolved.proseFontSize}px`} testid="row-prose-size">
						<span className="flex items-center gap-2.5">
							<input
								type="range"
								aria-label="Reading font size slider"
								min={12}
								max={24}
								step={1}
								value={resolved.proseFontSize}
								onChange={(e) => void onSectionChange({ ...appearance, proseFontSize: Number(e.target.value) })}
								className="h-1.5 w-24 accent-primary"
							/>
							<CommitInput
								type="number"
								unit="px"
								value={String(appearance?.proseFontSize ?? "")}
								placeholder="16"
								ariaLabel="prose font size"
								testid="input-prose-size"
								onCommit={(v) => {
									if (v === "") {
										return onSectionChange({ ...appearance, proseFontSize: undefined });
									}
									const n = Number(v);
									if (!Number.isFinite(n)) return false;
									return onSectionChange({ ...appearance, proseFontSize: Math.min(24, Math.max(12, Math.round(n))) });
								}}
							/>
						</span>
					</SettingsRow>
					<SettingsRow label="Reading width" hint={`${resolved.proseWidth}rem`} testid="row-prose-width">
						<span className="flex items-center gap-2.5">
							<input
								type="range"
								aria-label="Reading width slider"
								min={32}
								max={72}
								step={2}
								value={resolved.proseWidth}
								onChange={(e) => void onSectionChange({ ...appearance, proseWidth: Number(e.target.value) })}
								className="h-1.5 w-24 accent-primary"
							/>
							<CommitInput
								type="number"
								unit="rem"
								value={String(appearance?.proseWidth ?? "")}
								placeholder="46"
								ariaLabel="reading width"
								testid="input-prose-width"
								onCommit={(v) => {
									if (v === "") {
										return onSectionChange({ ...appearance, proseWidth: undefined });
									}
									const n = Number(v);
									if (!Number.isFinite(n)) return false;
									return onSectionChange({ ...appearance, proseWidth: Math.min(72, Math.max(32, Math.round(n))) });
								}}
							/>
						</span>
					</SettingsRow>
					<SettingsRow label="Line spacing" hint={`${resolved.proseLineHeight}`} testid="row-prose-leading">
						<span className="flex items-center gap-2.5">
							<input
								type="range"
								aria-label="Line spacing slider"
								min={1.2}
								max={2.2}
								step={0.05}
								value={resolved.proseLineHeight}
								onChange={(e) => void onSectionChange({ ...appearance, proseLineHeight: Number(e.target.value) })}
								className="h-1.5 w-24 accent-primary"
							/>
							<CommitInput
								type="number"
								value={String(appearance?.proseLineHeight ?? "")}
								placeholder="1.65"
								ariaLabel="line spacing"
								testid="input-prose-leading"
								className="w-24"
								onCommit={(v) =>
									commitBoundedDecimal(v, 1.2, 2.2, (proseLineHeight) =>
										onSectionChange({ ...appearance, proseLineHeight }),
									)
								}
							/>
						</span>
					</SettingsRow>
					<SettingsRow
						label="Letter spacing"
						hint={`${resolved.proseLetterSpacing === 0 ? "normal" : `${resolved.proseLetterSpacing}em`} (${PROSE_LETTER_SPACING_MIN}–${PROSE_LETTER_SPACING_MAX}em)`}
						testid="row-prose-letter-spacing"
					>
						<CommitInput
							type="number"
							unit="em"
							value={String(appearance?.proseLetterSpacing ?? "")}
							placeholder="0"
							min={PROSE_LETTER_SPACING_MIN}
							max={PROSE_LETTER_SPACING_MAX}
							step={0.01}
							ariaLabel="letter spacing"
							testid="input-prose-letter-spacing"
							onCommit={(v) =>
								commitBoundedDecimal(v, PROSE_LETTER_SPACING_MIN, PROSE_LETTER_SPACING_MAX, (proseLetterSpacing) =>
									onSectionChange({ ...appearance, proseLetterSpacing }),
								)
							}
						/>
					</SettingsRow>
					<SettingsRow
						label="Word spacing"
						hint={`${resolved.proseWordSpacing === 0 ? "normal" : `${resolved.proseWordSpacing}em`} (${PROSE_WORD_SPACING_MIN}–${PROSE_WORD_SPACING_MAX}em)`}
						testid="row-prose-word-spacing"
					>
						<CommitInput
							type="number"
							unit="em"
							value={String(appearance?.proseWordSpacing ?? "")}
							placeholder="0"
							min={PROSE_WORD_SPACING_MIN}
							max={PROSE_WORD_SPACING_MAX}
							step={0.01}
							ariaLabel="word spacing"
							testid="input-prose-word-spacing"
							onCommit={(v) =>
								commitBoundedDecimal(v, PROSE_WORD_SPACING_MIN, PROSE_WORD_SPACING_MAX, (proseWordSpacing) =>
									onSectionChange({ ...appearance, proseWordSpacing }),
								)
							}
						/>
					</SettingsRow>
					<SettingsRow label="Code ligatures" testid="row-code-ligatures">
						<Toggle
							checked={resolved.codeLigatures}
							label="Code ligatures"
							onChange={(on) => onSectionChange({ ...appearance, codeLigatures: on })}
						/>
					</SettingsRow>
					<SettingsRow label="Session names in serif" testid="row-session-serif">
						<Toggle
							checked={appearance?.sessionNameSerif ?? true}
							label="session names serif"
							onChange={(on) => onSectionChange({ ...appearance, sessionNameSerif: on })}
						/>
					</SettingsRow>
					<SettingsRow label="Compact session list" testid="row-compact-session-list">
						<Toggle
							checked={resolved.compactSessionList}
							label="Compact session list"
							onChange={(on) => onSectionChange({ ...appearance, compactSessionList: on })}
						/>
					</SettingsRow>
					<SettingsRow label="Heading weight" hint={`${resolved.mdRendering.headingWeight}`} testid="row-heading-weight">
						<span className="flex items-center gap-2.5">
							<input
								type="range"
								aria-label="Heading weight slider"
								min={400}
								max={900}
								step={100}
								value={resolved.mdRendering.headingWeight}
								onChange={(e) =>
									void onSectionChange({
										...appearance,
										mdRendering: { ...md, headingWeight: Number(e.target.value) },
									})
								}
								className="h-1.5 w-24 accent-primary"
							/>
							<CommitInput
								type="number"
								value={String(md?.headingWeight ?? "")}
								placeholder="900"
								ariaLabel="heading weight"
								testid="input-heading-weight"
								className="w-24"
								onCommit={(v) => {
									if (v === "") {
										return onSectionChange({ ...appearance, mdRendering: { ...md, headingWeight: undefined } });
									}
									const n = Number(v);
									if (!Number.isFinite(n)) return false;
									return onSectionChange({
										...appearance,
										mdRendering: { ...md, headingWeight: Math.min(900, Math.max(100, Math.round(n))) },
									});
								}}
							/>
						</span>
					</SettingsRow>
					<SettingsRow label="Transcript width" testid="row-transcript-width">
						<TranscriptWidthSlider
							value={resolved.transcriptMaxWidth}
							onCommit={(rem) => { void onSectionChange({ ...appearance, transcriptMaxWidth: rem ?? undefined }); }}
						/>
					</SettingsRow>
					<SettingsRow label="Adapt question layout" testid="row-adaptive-questions">
						<Toggle
							checked={resolved.adaptiveQuestions}
							label="Adapt question layout"
							onChange={(on) => onSectionChange({ ...appearance, adaptiveQuestions: on })}
						/>
					</SettingsRow>
				</SettingsCard>
			</SettingsGroup>
		</>
	);
}

export function StartExpandedSwitches({ onToggle }: { onToggle: (kind: DisclosureKind) => void }) {
	const { appearance } = useAppearance();
	return (
		<SettingsGroup label="Start expanded" card>
			{DISCLOSURE_KINDS.map((kind) => (
				<SettingsRow key={kind} label={DISCLOSURES[kind].label} testid={`row-expand-${kind}`}>
					<Toggle
						checked={appearance.expandByDefault[kind]}
						label={DISCLOSURES[kind].label}
						onChange={() => onToggle(kind)}
					/>
				</SettingsRow>
			))}
		</SettingsGroup>
	);
}

export function GraphSection({
	graph,
	onSectionChange,
}: {
	graph: GraphSettings | undefined;
	onSectionChange: (next: GraphSettings) => boolean | Promise<boolean>;
}) {
	const resolved = resolveSettings(graph === undefined ? null : { version: 1, graph }).graph;
	return (
		<SettingsCard>
			<SettingsRow label="Extraction" hint="Off = the graph stops growing" testid="graph-row-enabled">
				<Toggle
					checked={graph?.enabled ?? true}
					label="extraction enabled"
					onChange={(on) => onSectionChange({ ...graph, enabled: on })}
				/>
			</SettingsRow>
			<SettingsRow label="Graph rendering" hint="Off = home shows the chains view" testid="graph-row-rendering">
				<Toggle
					checked={graph?.rendering ?? true}
					label="graph rendering enabled"
					onChange={(on) => onSectionChange({ ...graph, rendering: on })}
				/>
			</SettingsRow>
			<SettingsRow
				label="Extraction chunk budget"
				hint={`${resolved.extractionChunkTokens} tok`}
				testid="graph-row-chunk-tokens"
			>
				<CommitInput
					type="number"
					unit="tok"
					value={String(graph?.extractionChunkTokens ?? "")}
					placeholder={String(resolved.extractionChunkTokens)}
					ariaLabel="extraction chunk budget"
					testid="input-chunk-tokens"
					onCommit={(v) => {
						if (v === "") {
							return onSectionChange({ ...graph, extractionChunkTokens: undefined });
						}
						const n = Number(v);
						if (!Number.isFinite(n) || n <= 0) return false;
						return onSectionChange({
							...graph,
							extractionChunkTokens: Math.max(EXTRACTION_CHUNK_TOKENS_FLOOR, Math.round(n)),
						});
					}}
				/>
			</SettingsRow>
		</SettingsCard>
	);
}
