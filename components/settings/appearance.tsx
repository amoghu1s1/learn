"use client";
/**
 * THE APPEARANCE APPLICATION (thin settings wave, 2026-09-19; theme wave,
 * 2026-11-04): the settings record's appearance section — the active
 * theme, the color overrides, the type knobs — applied as RUNTIME CSS
 * variables on <html>, plus the `dark`/`light` class the theme declares.
 *
 * Why variables and not className swaps: every seam the settings touch was
 * built token-first (--background, --font-prose, --lh-ink-strong, …), so
 * application is setProperty and nothing re-renders. First paint is the
 * layout's job: app/layout.tsx server-renders the theme's class and color
 * variables on <html> from the record, so no frame ever shows the wrong
 * theme; this provider owns every live switch after that.
 *
 * The provider is mounted at the ROOT LAYOUT level (like ActivityProvider):
 * every page picks appearance up on load. The settings page writes a
 * section, hands the new appearance here, and the vars move immediately.
 *
 * (The open-settings keyboard chord lives in components/keyboard-shortcuts.tsx
 * with the other navigations — mod+, pushes /settings from anywhere.)
 */

import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useInsertionEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import {
	BUILTIN_THEMES,
	DISCLOSURE_KINDS,
	effectiveColors,
	FACTORY_SETTINGS,
	resolveExpandByDefault,
	resolveRenderedMode,
	resolveTheme,
	themeVars,
	type AppearanceMode,
	type AppearanceSettings,
	type RenderedMode,
	type Theme,
	type ThemeColors,
} from "@/src/core";
import { applyExpandByDefault } from "@/components/disclosure-store";
import { mirrorActiveProfileKeyToLegacy, profileStorageSet } from "@/client/profile-storage";

/** The resolved, fully-concrete appearance view (delta + factory merged). */
export function resolveAppearance(delta: AppearanceSettings | undefined) {
	const f = FACTORY_SETTINGS.appearance;
	return {
		mode: delta?.mode ?? f.mode,
		theme: delta?.theme ?? f.theme,
		background: delta?.background ?? f.background,
		colors: delta?.colors ?? f.colors,
		fontFamily: delta?.fontFamily ?? f.fontFamily,
		proseFontSize: delta?.proseFontSize ?? f.proseFontSize,
		proseWidth: delta?.proseWidth ?? f.proseWidth,
		proseLineHeight: delta?.proseLineHeight ?? f.proseLineHeight,
		proseLetterSpacing: delta?.proseLetterSpacing ?? f.proseLetterSpacing,
		proseWordSpacing: delta?.proseWordSpacing ?? f.proseWordSpacing,
		codeLigatures: delta?.codeLigatures ?? f.codeLigatures,
		sessionNameSerif: delta?.sessionNameSerif ?? f.sessionNameSerif,
		compactSessionList: delta?.compactSessionList ?? f.compactSessionList,
		transcriptMaxWidth: delta?.transcriptMaxWidth ?? f.transcriptMaxWidth,
		adaptiveQuestions: delta?.adaptiveQuestions ?? f.adaptiveQuestions,
		mdRendering: {
			headingWeight: delta?.mdRendering?.headingWeight ?? f.mdRendering.headingWeight,
			boldColor: delta?.mdRendering?.boldColor ?? f.mdRendering.boldColor,
			italicColor: delta?.mdRendering?.italicColor ?? f.mdRendering.italicColor,
		},
		expandByDefault: resolveExpandByDefault(delta?.expandByDefault),
	};
}

/** Reading fonts bundled by the app, by family name → the CSS variable
 *  carrying the bundled face. They work without being installed: an
 *  installed copy wins by name, the bundled one fills in otherwise.
 *  Exported for the font menu and tests. */
export const BUNDLED_READING_FONTS: Readonly<Record<string, string>> = {
	"Atkinson Hyperlegible Next": "var(--font-atkinson)",
	"JetBrains Mono": "var(--font-jetbrains)",
	"Lexend": "var(--font-lexend)",
};

/** Resolve the `--font-prose` CSS font stack for a chosen family name. */
export function proseFontStack(fontFamily: string): string {
	if (fontFamily === "Source Sans 3") {
		return "var(--font-sans3), ui-sans-serif, system-ui, sans-serif";
	}
	const bundled = BUNDLED_READING_FONTS[fontFamily];
	return `"${fontFamily}", ${bundled ? `${bundled}, ` : ""}var(--font-sans3), ui-sans-serif, system-ui, sans-serif`;
}

/** THE mapping: resolved appearance + active theme + rendered variant → the
 *  CSS variables to set on <html>. Colors: the theme with every override
 *  applied (core/themes.ts effectiveColors → themeVars). Type knobs: absent
 *  entries leave the stylesheet value in place. Pure — exported for tests. */
export function appearanceVars(
	a: ReturnType<typeof resolveAppearance>,
	theme: Theme,
	mode: RenderedMode = theme.mode,
): Record<string, string> {
	const vars: Record<string, string> = themeVars(effectiveColors(theme, a), mode);
	if (a.fontFamily !== null) {
		vars["--font-prose"] = proseFontStack(a.fontFamily);
	}
	// The ONE documented reading-size variable (typography round 4): prose,
	// inputs, and session titles all read it, so one setProperty moves them.
	vars["--lh-prose-size"] = `${a.proseFontSize}px`;
	vars["--lh-prose-width"] = `${a.proseWidth}rem`;
	vars["--lh-prose-leading"] = String(a.proseLineHeight);
	vars["--lh-prose-letter-spacing"] = a.proseLetterSpacing === 0 ? "normal" : `${a.proseLetterSpacing}em`;
	vars["--lh-prose-word-spacing"] = a.proseWordSpacing === 0 ? "normal" : `${a.proseWordSpacing}em`;
	// Code surfaces opt in to this token; never change prose or UI shaping.
	// "normal" permits the font's behavior rather than forcing glyph joining.
	vars["--lh-code-ligatures"] = a.codeLigatures ? "normal" : "none";
	// Session names: CMU Serif by default; the toggle swaps the title font
	// to the prose family — covers chat.tsx + new-session.tsx titles with
	// zero component edits (they use the .font-title utility).
	if (!a.sessionNameSerif) vars["--font-title"] = "var(--font-prose)";
	// The session transcript's maximum width (rem). Absent = Full: the
	// stylesheet's `none` returns, exactly today's full-width column.
	if (a.transcriptMaxWidth !== null) vars["--lh-transcript-max"] = `${a.transcriptMaxWidth}rem`;
	// Markdown heading weight (the emphasis inks ride the theme colors).
	vars["--lh-heading-weight"] = String(a.mdRendering.headingWeight);
	return vars;
}

/** Pure: the previously-applied names ABSENT from the next var set —
 *  these get removeProperty so the factory stylesheet value returns.
 *  (Owner repro, fix wave: resets and toggle-backs never reverted because
 *  application only ever SET properties — the removal half was missing.)
 *  Exported for tests. */
export function staleVarNames(
	prevNames: readonly string[],
	nextVars: Record<string, string>,
): string[] {
	return prevNames.filter((n) => !(n in nextVars));
}

interface AppearanceContextValue {
	/** Resolved appearance (the record's delta over the factory). */
	appearance: ReturnType<typeof resolveAppearance>;
	/** The raw record delta — what a section write composes onto. */
	delta: AppearanceSettings | undefined;
	/** The stored display mode (dark | light | system). */
	mode: AppearanceMode;
	/** The active theme's variant (the class on <html>). */
	resolvedMode: RenderedMode;
	/** The active theme (Default when the record's id is gone). */
	activeTheme: Theme;
	/** The active theme with every override applied — what is on screen. */
	colors: ThemeColors;
	/** Presets, then imported customs. */
	themes: Theme[];
	/** Re-read the catalog after an import or a removal. */
	refreshThemes: () => Promise<void>;
	/** Called by the settings page after a successful section PUT. */
	onAppearanceChange: (delta: AppearanceSettings | undefined) => void;
}

const DEFAULT_CONTEXT_THEME = resolveTheme(undefined);

const AppearanceContext = createContext<AppearanceContextValue>({
	appearance: resolveAppearance(undefined),
	delta: undefined,
	mode: "dark",
	resolvedMode: DEFAULT_CONTEXT_THEME.mode,
	activeTheme: DEFAULT_CONTEXT_THEME,
	colors: DEFAULT_CONTEXT_THEME.colors,
	themes: [...BUILTIN_THEMES],
	refreshThemes: async () => {},
	onAppearanceChange: () => {},
});

export function useAppearance() {
	return useContext(AppearanceContext);
}

const DARK_QUERY = "(prefers-color-scheme: dark)";

function prefersDarkQuery(): MediaQueryList | null {
	if (typeof window === "undefined" || typeof window.matchMedia !== "function") return null;
	return window.matchMedia(DARK_QUERY);
}

function subscribePrefersDark(onChange: () => void): () => void {
	const mq = prefersDarkQuery();
	if (!mq) return () => {};
	mq.addEventListener("change", onChange);
	return () => mq.removeEventListener("change", onChange);
}

function usePrefersDark(): boolean {
	return useSyncExternalStore(subscribePrefersDark, () => prefersDarkQuery()?.matches ?? true, () => true);
}

export function AppearanceProvider({
	children,
	initialAppearance,
	initialTheme,
}: {
	children: React.ReactNode;
	/** The record's appearance delta, read server-side by the layout. */
	initialAppearance: AppearanceSettings | undefined;
	/** The active theme the layout resolved (a custom one included). */
	initialTheme: Theme;
}) {
	const [delta, setDelta] = useState<AppearanceSettings | undefined>(initialAppearance);
	const [themes, setThemes] = useState<Theme[]>(() =>
		initialTheme.builtin ? [...BUILTIN_THEMES] : [...BUILTIN_THEMES, initialTheme],
	);
	const appliedRef = useRef<string>("");
	const prefersDark = usePrefersDark();
	const appearance = useMemo(() => resolveAppearance(delta), [delta]);
	const activeTheme = useMemo(
		() => resolveTheme(appearance.theme, themes.filter((t) => !t.builtin)),
		[appearance.theme, themes],
	);
	const mode = delta?.mode ?? activeTheme.mode;
	const resolvedMode = resolveRenderedMode(mode, prefersDark);
	const colors = useMemo(() => effectiveColors(activeTheme, appearance), [activeTheme, appearance]);

	// The mode lives on <html> as a class, for every `.dark`/`.light` rule
	// and variant. A LAYOUT effect (the vars below apply earlier): descendants'
	// passive effects run after it, so anything reading computed tokens
	// (the graph canvas) sees the new mode, and the swap lands before paint.
	useLayoutEffect(() => {
		const root = document.documentElement;
		root.classList.toggle("dark", resolvedMode === "dark");
		root.classList.toggle("light", resolvedMode === "light");
	}, [resolvedMode, initialTheme.mode]);

	// The vars apply on every change — stringified as the change signal.
	const vars = useMemo(() => appearanceVars(appearance, activeTheme, resolvedMode), [appearance, activeTheme, resolvedMode]);
	// A refreshed server layout can rewrite <html>'s class/style while the
	// mounted provider retains a newer local save. Reapply that live state
	// when the server-rendered palette changes, even within the same mode.
	const serverKey = JSON.stringify(themeVars(effectiveColors(initialTheme, initialAppearance), initialTheme.mode));
	const key = useMemo(() => JSON.stringify([vars, serverKey]), [vars, serverKey]);
	// REMOVAL is half the job (owner repro, fix wave): a later write that
	// OMITS a var (empty font = factory, serif toggle back on) must clear
	// the previously-set inline value or the stale one wins forever. Every
	// name this effect has ever set is tracked; names absent from the new
	// set are removed so the stylesheet value returns.
	// An INSERTION effect: it runs before every layout effect of the
	// commit, descendants' included, so a descendant measuring text in a
	// layout effect (the adaptive question layout) already sees the new
	// font and sizes rather than the previous ones.
	const appliedNamesRef = useRef<Set<string>>(new Set());
	useInsertionEffect(() => {
		if (appliedRef.current === key) return;
		appliedRef.current = key;
		const root = document.documentElement;
		for (const name of staleVarNames([...appliedNamesRef.current], vars)) {
			root.style.removeProperty(name);
			appliedNamesRef.current.delete(name);
		}
		for (const [name, value] of Object.entries(vars)) {
			root.style.setProperty(name, value);
			appliedNamesRef.current.add(name);
		}
	}, [key, vars]);

	// Persist the resolved mode and CSS variables so index.html can apply them
	// synchronously before first paint in both Vite dev and prod. Scoped to
	// the active profile; the legacy mirror keeps index.html's pre-React
	// boot script (which reads only `lh:theme-cache`) zero-FOUC and always
	// holding THIS profile's cache — profile switches re-sync it in
	// profile-switcher.tsx before navigating.
	useEffect(() => {
		profileStorageSet("lh:theme-cache", JSON.stringify({ mode: resolvedMode, vars }));
		mirrorActiveProfileKeyToLegacy("lh:theme-cache");
	}, [resolvedMode, vars]);

	// A changed Start expanded switch becomes the state of every block of
	// its kind, replacing any keyboard toggle of that kind.
	const expandByDefault = appearance.expandByDefault;
	const appliedExpandRef = useRef(expandByDefault);
	useEffect(() => {
		for (const kind of DISCLOSURE_KINDS) {
			if (expandByDefault[kind] !== appliedExpandRef.current[kind]) applyExpandByDefault(kind, expandByDefault[kind]);
		}
		appliedExpandRef.current = expandByDefault;
	}, [expandByDefault]);

	const refreshThemes = useCallback(async () => {
		try {
			const res = await fetch("/api/themes");
			if (!res.ok) return;
			const body = (await res.json()) as { themes?: Theme[] };
			if (Array.isArray(body.themes)) setThemes(body.themes);
		} catch {
			/* the presets stay — not worth a crash */
		}
	}, []);

	// One catalog read per app load (the imported customs).
	useEffect(() => {
		void refreshThemes();
	}, [refreshThemes]);

	const onAppearanceChange = useCallback((next: AppearanceSettings | undefined) => {
		// There is no startup settings GET to race this save: the layout
		// seeds the record synchronously into the provider's initial state.
		setDelta(next);
	}, []);

	const value = useMemo(
		() => ({ appearance, delta, mode, resolvedMode, activeTheme, colors, themes, refreshThemes, onAppearanceChange }),
		[appearance, delta, mode, resolvedMode, activeTheme, colors, themes, refreshThemes, onAppearanceChange],
	);
	return <AppearanceContext.Provider value={value}>{children}</AppearanceContext.Provider>;
}
