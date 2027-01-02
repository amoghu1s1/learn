import { lazy, Suspense, useEffect, useState, type ComponentProps } from "react";
import { Redirect, Route, Switch, useSearch } from "wouter";
import { AppShell, SidebarProvider } from "@/components/sidebar";
import { ActivityProvider } from "@/components/activity-dock";
import { ServerEventsProvider } from "@/components/server-events";
import { AppearanceProvider } from "@/components/settings/appearance";
import { ComposerModelDisplay } from "@/components/model-picker";
import { Home } from "@/components/home";
import { Link } from "@/components/navigation";
import { DiscordPresenceReporter } from "@/src/features/discord-presence/ui/DiscordPresenceReporter";
import { OPEN_SENTENCE_READER_EVENT, type SentenceReaderRequest } from "@/src/features/sentence-reader/ui/reader-events";
import { OPEN_LOG_MISTAKE_EVENT, type LogMistakePrefill } from "@/src/features/mistakes/ui/mistake-events";
import { FEATURE_ROUTES } from "@/src/features/client-registry";
import { mirrorActiveProfileKeyToLegacy, setActiveProfileId } from "./profile-storage";
import type { AppearanceSettings, ChatKind, PracticeSessionMeta, Theme } from "@/src/core";

const NewSession = lazy(() => import("@/components/new-session").then((m) => ({ default: m.NewSession })));
const ChatFromSeed = lazy(() => import("@/components/chat").then((m) => ({ default: m.ChatFromSeed })));
const CommandPalette = lazy(() => import("@/components/command-palette").then((m) => ({ default: m.CommandPalette })));
const SentenceReaderOverlay = lazy(() =>
	import("@/src/features/sentence-reader/ui/SentenceReaderOverlay").then((m) => ({ default: m.SentenceReaderOverlay })),
);
const LogMistakeDialog = lazy(() =>
	import("@/src/features/mistakes/ui/LogMistakeDialog").then((m) => ({ default: m.LogMistakeDialog })),
);

function RouteFallback() {
	return (
		<div className="flex flex-1 items-center justify-center p-6 text-sm text-muted-foreground">
			Loading…
		</div>
	);
}

/** Defer fetching SentenceReaderOverlay until the first open event fires. */
function LazySentenceReaderHost() {
	const [initialRequest, setInitialRequest] = useState<SentenceReaderRequest | null>(null);
	useEffect(() => {
		if (initialRequest) return;
		const onOpen = (e: Event) => {
			const detail = (e as CustomEvent<SentenceReaderRequest>).detail;
			if (!detail?.markdown?.trim()) return;
			setInitialRequest(detail);
		};
		window.addEventListener(OPEN_SENTENCE_READER_EVENT, onOpen);
		return () => window.removeEventListener(OPEN_SENTENCE_READER_EVENT, onOpen);
	}, [initialRequest]);
	if (!initialRequest) return null;
	return (
		<Suspense fallback={null}>
			<SentenceReaderOverlay initialRequest={initialRequest} />
		</Suspense>
	);
}

/** Defer fetching LogMistakeDialog until the first open event fires. */
function LazyLogMistakeHost() {
	const [armed, setArmed] = useState(false);
	const [open, setOpen] = useState(false);
	const [prefill, setPrefill] = useState<LogMistakePrefill | undefined>(undefined);
	useEffect(() => {
		const onOpen = (e: Event) => {
			const detail = (e as CustomEvent<LogMistakePrefill>).detail ?? {};
			setPrefill(detail);
			setOpen(true);
			setArmed(true);
		};
		window.addEventListener(OPEN_LOG_MISTAKE_EVENT, onOpen);
		return () => window.removeEventListener(OPEN_LOG_MISTAKE_EVENT, onOpen);
	}, []);
	if (!armed) return null;
	return (
		<Suspense fallback={null}>
			<LogMistakeDialog open={open} onOpenChange={setOpen} initialPrefill={prefill} />
		</Suspense>
	);
}

export interface ThemeBoot {
	appearance: AppearanceSettings | undefined;
	theme: Theme;
	vars: Record<string, string>;
}

export interface BootData {
	activeProfileId?: string;
	themeBoot: ThemeBoot;
	configured: boolean;
	rendering: boolean;
	composerModelSeed: ComponentProps<typeof ComposerModelDisplay>["seed"];
}

interface ChatBootData {
	chatId: string;
	title: string;
	kind: ChatKind;
	hasRecord: boolean;
	practiceMeta?: PracticeSessionMeta;
	seedJson: string;
	initialError: ComponentProps<typeof ChatFromSeed>["initialError"];
	initialConfigured: boolean;
	initiallyInFlight: boolean;
	initiallyCompacting: boolean;
}

declare global {
	interface Window {
		__LH_BOOT__?: BootData;
	}
}

function applyThemeBoot(themeBoot: ThemeBoot) {
	const root = document.documentElement;
	root.classList.remove("light", "dark");
	root.classList.add(themeBoot.theme.mode);
	for (const [key, value] of Object.entries(themeBoot.vars)) {
		root.style.setProperty(key, value);
	}
}

function NotFound() {
	return (
		<div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
			<h1 className="text-lg font-semibold text-foreground">Page not found</h1>
			<p className="text-sm text-muted-foreground">The requested page does not exist.</p>
			<Link
				href="/"
				className="rounded-md border border-border px-3 py-1.5 text-sm text-foreground transition-colors hover:bg-accent"
			>
				Back to Home
			</Link>
		</div>
	);
}

function NewSessionRoute({ boot }: { boot: BootData }) {
	const search = useSearch();
	const mode = new URLSearchParams(search).get("mode") === "practice" ? "practice" : "teach";
	return (
		<ComposerModelDisplay seed={boot.composerModelSeed}>
			<Suspense fallback={<RouteFallback />}>
				<NewSession initialConfigured={boot.configured} mode={mode} />
			</Suspense>
		</ComposerModelDisplay>
	);
}

function ChatRoute({ id }: { id: string }) {
	const search = useSearch();
	const promptFromSearch = new URLSearchParams(search).get("prompt") ?? undefined;
	const [state, setState] = useState<
		| { status: "loading" }
		| { status: "ready"; data: ChatBootData }
		| { status: "not_found" }
		| { status: "error"; message: string }
	>({ status: "loading" });

	useEffect(() => {
		let cancelled = false;
		setState({ status: "loading" });
		fetch(`/api/chats/${encodeURIComponent(id)}/boot`, { cache: "no-store" })
			.then(async (res) => {
				if (cancelled) return;
				if (res.status === 404) {
					setState({ status: "not_found" });
					return;
				}
				if (!res.ok) {
					setState({ status: "error", message: `Failed to load session (${res.status})` });
					return;
				}
				const data = (await res.json()) as ChatBootData;
				if (!cancelled) setState({ status: "ready", data });
			})
			.catch((err: unknown) => {
				if (cancelled) return;
				setState({
					status: "error",
					message: err instanceof Error ? err.message : "Failed to load session",
				});
			});
		return () => {
			cancelled = true;
		};
	}, [id]);

	if (state.status === "loading") {
		return (
			<div className="flex flex-1 items-center justify-center p-6 text-sm text-muted-foreground">
				Loading session…
			</div>
		);
	}
	if (state.status === "not_found") {
		return (
			<div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
				<h1 className="text-lg font-semibold text-foreground">Session not found</h1>
				<p className="text-sm text-muted-foreground">
					This session may have been deleted or does not exist.
				</p>
				<Link
					href="/"
					className="rounded-md border border-border px-3 py-1.5 text-sm text-foreground transition-colors hover:bg-accent"
				>
					Back to Home
				</Link>
			</div>
		);
	}
	if (state.status === "error") {
		return (
			<div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
				<h1 className="text-lg font-semibold text-foreground">Could not load session</h1>
				<p className="text-sm text-muted-foreground">{state.message}</p>
				<Link
					href="/"
					className="rounded-md border border-border px-3 py-1.5 text-sm text-foreground transition-colors hover:bg-accent"
				>
					Back to Home
				</Link>
			</div>
		);
	}

	const { data } = state;
	return (
		<Suspense fallback={<RouteFallback />}>
			<ChatFromSeed
				key={data.chatId}
				chatId={data.chatId}
				title={data.title}
				kind={data.kind}
				hasRecord={data.hasRecord}
				initialPracticeMeta={data.practiceMeta}
				seedJson={data.seedJson}
				initialError={data.initialError}
				initialConfigured={data.initialConfigured}
				initialPrompt={promptFromSearch}
				initiallyInFlight={data.initiallyInFlight}
				initiallyCompacting={data.initiallyCompacting}
			/>
		</Suspense>
	);
}

export function App() {
	const [boot, setBoot] = useState<BootData | null>(() => window.__LH_BOOT__ ?? null);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		if (boot) {
			if (boot.activeProfileId) {
				setActiveProfileId(boot.activeProfileId);
				mirrorActiveProfileKeyToLegacy("lh:theme-cache");
			}
			applyThemeBoot(boot.themeBoot);
			return;
		}
		let cancelled = false;
		fetch("/api/boot", { cache: "no-store" })
			.then(async (res) => {
				if (!res.ok) throw new Error(`Boot failed (${res.status})`);
				return (await res.json()) as BootData;
			})
			.then((data) => {
				if (cancelled) return;
				if (data.activeProfileId) {
					setActiveProfileId(data.activeProfileId);
					mirrorActiveProfileKeyToLegacy("lh:theme-cache");
				}
				applyThemeBoot(data.themeBoot);
				setBoot(data);
			})
			.catch((err: unknown) => {
				if (cancelled) return;
				setError(err instanceof Error ? err.message : "Failed to initialize app");
			});
		return () => {
			cancelled = true;
		};
	}, [boot]);

	if (error) {
		return (
			<div className="flex min-h-dvh flex-col items-center justify-center gap-2 p-6 text-center">
				<h1 className="text-lg font-semibold text-foreground">Failed to start</h1>
				<p className="text-sm text-muted-foreground">{error}</p>
			</div>
		);
	}

	if (!boot) {
		return null;
	}

	return (
		<ServerEventsProvider>
			<AppearanceProvider
				initialAppearance={boot.themeBoot.appearance}
				initialTheme={boot.themeBoot.theme}
			>
				<SidebarProvider>
					<ActivityProvider>
						<AppShell>
							<Switch>
								<Route path="/">
									{() => (
										<ComposerModelDisplay seed={boot.composerModelSeed}>
											<Home initialConfigured={boot.configured} rendering={boot.rendering} />
										</ComposerModelDisplay>
									)}
								</Route>
								<Route path="/chat/new">{() => <NewSessionRoute boot={boot} />}</Route>
								<Route path="/chat/:id">
									{(params) => <ChatRoute id={params.id} />}
								</Route>
								<Route path="/settings">{() => <Redirect to="/chat/new" />}</Route>
							<Route path="/graph">{() => <Redirect to="/" />}</Route>
								{FEATURE_ROUTES.map(({ path, Component }) => (
									<Route key={path} path={path}>
										{(params) => (
											<Suspense fallback={<RouteFallback />}>
												<Component {...params} />
											</Suspense>
										)}
									</Route>
								))}
								<Route>{() => <NotFound />}</Route>
							</Switch>
							<DiscordPresenceReporter />
							<Suspense fallback={null}>
								<CommandPalette />
							</Suspense>
							<LazySentenceReaderHost />
							<LazyLogMistakeHost />
						</AppShell>
					</ActivityProvider>
				</SidebarProvider>
			</AppearanceProvider>
		</ServerEventsProvider>
	);
}
