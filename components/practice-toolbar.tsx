"use client";

import { useEffect, useRef, useState } from "react";
import { CheckSquareIcon, ChevronDownIcon, ShieldCheckIcon, SlidersHorizontalIcon } from "@/components/icons";
import { SegmentedControl } from "@/components/ui/segmented-control";
import {
	PRACTICE_COACHING_LEVELS,
	PRACTICE_DEPTHS,
	PRACTICE_PRESENTATIONS,
	type PracticeCoachingLevel,
	type PracticeDepth,
	type PracticePresentation,
	type PracticeSessionMeta,
} from "@/src/core";
import { cn } from "@/lib/utils";
import { notifyMistakesChanged } from "@/src/features/mistakes/ui/mistake-events";

const COACHING_LABELS: Record<PracticeCoachingLevel, { label: string; title: string }> = {
	socratic: { label: "Socratic", title: "Strict tiny hints; never auto-ends on failure" },
	balanced: { label: "Balanced", title: "Escalates smoothly; offers reveal or step-down after 2–3 stuck tries" },
	direct: { label: "Direct", title: "Immediate correction and solution reveal after a miss" },
};

const DEPTH_LABELS: Record<PracticeDepth, { label: string; title: string }> = {
	recall: { label: "Quick", title: "Fast 1–2 decision-point recall and discrimination checks" },
	adaptive: { label: "Adaptive", title: "Warm-up, interleaving, and difficulty stepping" },
	deep: { label: "Deep", title: "Rich multi-step composition, derivations, and code challenges" },
};

const PRESENTATION_LABELS: Record<PracticePresentation, { label: string; title: string }> = {
	auto: { label: "Auto", title: "Vary between abstract theory and concrete applied framing" },
	theory: { label: "Theory", title: "Formal and conceptual problem framing" },
	applied: { label: "Applied", title: "Concrete scenarios, calculations, and debugging" },
};

function dialOptions<T extends string>(
	testIdPrefix: string,
	options: readonly T[],
	labels: Record<T, { label: string; title: string }>,
) {
	return options.map((opt) => ({
		value: opt,
		label: labels[opt].label,
		title: labels[opt].title,
		testId: `${testIdPrefix}-${opt}`,
	}));
}

/**
 * Quiet Practice v2 session sub-bar mounted below the session header.
 * At rest it is a single borderless `min-h-8` line: one chip summarizing the
 * four dials (Coaching · Depth · Style · Verify) plus Wrap up. The dials
 * themselves live in an opaque popover, mounted but hidden until opened so
 * their testids stay in the DOM.
 */
export function PracticeToolbar({
	meta,
	onChange,
	onWrapUp,
	wrapUpDisabled,
	disabled,
}: {
	meta: PracticeSessionMeta;
	onChange: (patch: Partial<PracticeSessionMeta>) => void;
	onWrapUp: () => void;
	wrapUpDisabled?: boolean;
	disabled?: boolean;
}) {
	const [dialsOpen, setDialsOpen] = useState(false);
	const dialsRef = useRef<HTMLDivElement | null>(null);
	const toggleRef = useRef<HTMLButtonElement | null>(null);
	const linkedMistakeIds = meta.mistakeIds ?? [];
	const linkedKey = linkedMistakeIds.join(",");
	const [addressedKey, setAddressedKey] = useState<string | null>(null);
	const [addressing, setAddressing] = useState(false);
	const [addressError, setAddressError] = useState(false);
	const addressed = addressedKey !== null && addressedKey === linkedKey;

	const markLinkedMistakesAddressed = async () => {
		if (addressing || addressed || linkedMistakeIds.length === 0) return;
		setAddressing(true);
		setAddressError(false);
		// "dismissed" is the terminal non-open status (pending/saved stay watchpoints).
		const results = await Promise.allSettled(
			linkedMistakeIds.map((id) =>
				fetch(`/api/mistakes/${encodeURIComponent(id)}`, {
					method: "PATCH",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ status: "dismissed" }),
				}).then((res) => {
					if (!res.ok) throw new Error(`PATCH mistake ${id} failed: ${res.status}`);
					return res.json().catch(() => ({}));
				}),
			),
		);
		setAddressing(false);
		if (results.some((r) => r.status === "fulfilled")) notifyMistakesChanged();
		if (results.every((r) => r.status === "fulfilled")) {
			setAddressedKey(linkedKey);
		} else {
			setAddressError(true);
		}
	};

	useEffect(() => {
		if (!dialsOpen) return;
		const onPointerDown = (event: PointerEvent) => {
			if (dialsRef.current && !dialsRef.current.contains(event.target as Node)) setDialsOpen(false);
		};
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				setDialsOpen(false);
				toggleRef.current?.focus({ preventScroll: true });
			}
		};
		document.addEventListener("pointerdown", onPointerDown);
		document.addEventListener("keydown", onKeyDown);
		return () => {
			document.removeEventListener("pointerdown", onPointerDown);
			document.removeEventListener("keydown", onKeyDown);
		};
	}, [dialsOpen]);

	const summary = [
		COACHING_LABELS[meta.coaching].label,
		DEPTH_LABELS[meta.depth].label,
		PRESENTATION_LABELS[meta.presentation].label,
		...(meta.verifySolutions ? ["Verify"] : []),
	].join(" · ");

	return (
		<div
			data-testid="practice-toolbar"
			className="flex min-h-8 flex-wrap items-center gap-1.5 px-4 py-0.5"
		>
			<div className="mx-auto flex min-h-8 w-full max-w-[46rem] flex-wrap items-center gap-1.5">
				<div ref={dialsRef} className="relative">
					<button
						ref={toggleRef}
						type="button"
						data-testid="practice-dials-toggle"
						aria-expanded={dialsOpen}
						aria-haspopup="dialog"
						disabled={disabled}
						title="Practice settings: coaching, depth, style, and verification"
						onClick={() => setDialsOpen((open) => !open)}
						className="flex h-6 cursor-pointer items-center gap-1.5 rounded-md border border-transparent px-2 font-ui text-xs font-medium whitespace-nowrap text-muted-foreground transition-colors outline-none hover:border-border hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-50 aria-expanded:border-border aria-expanded:bg-accent aria-expanded:text-foreground"
					>
						<SlidersHorizontalIcon className="size-3.5 shrink-0" aria-hidden />
						<span>{summary}</span>
						<ChevronDownIcon
							className={cn("size-3.5 shrink-0 transition-transform", dialsOpen && "rotate-180")}
							aria-hidden
						/>
					</button>
					<div
						data-testid="practice-dials-popover"
						hidden={!dialsOpen}
						className={cn(
							"lh-surface-pop absolute top-full left-0 z-30 mt-1 w-max max-w-[calc(100vw-2rem)] flex-col gap-2 rounded-xl border bg-card p-3",
							dialsOpen ? "flex" : "hidden",
						)}
					>
						<div className="flex flex-wrap items-center gap-2">
							<span className="w-16 shrink-0 font-ui text-xs text-muted-foreground">Coaching</span>
							<SegmentedControl
								size="sm"
								ariaLabel="Coaching level"
								options={dialOptions("practice-dial-coaching", PRACTICE_COACHING_LEVELS, COACHING_LABELS)}
								value={meta.coaching}
								disabled={disabled}
								onChange={(coaching) => onChange({ coaching })}
							/>
						</div>
						<div className="flex flex-wrap items-center gap-2">
							<span className="w-16 shrink-0 font-ui text-xs text-muted-foreground">Depth</span>
							<SegmentedControl
								size="sm"
								ariaLabel="Difficulty and depth"
								options={dialOptions("practice-dial-depth", PRACTICE_DEPTHS, DEPTH_LABELS)}
								value={meta.depth}
								disabled={disabled}
								onChange={(depth) => onChange({ depth })}
							/>
						</div>
						<div className="flex flex-wrap items-center gap-2">
							<span className="w-16 shrink-0 font-ui text-xs text-muted-foreground">Style</span>
							<SegmentedControl
								size="sm"
								ariaLabel="Presentation style"
								options={dialOptions("practice-dial-style", PRACTICE_PRESENTATIONS, PRESENTATION_LABELS)}
								value={meta.presentation}
								disabled={disabled}
								onChange={(presentation) => onChange({ presentation })}
							/>
						</div>
						<div className="flex flex-wrap items-center gap-2">
							<span className="w-16 shrink-0 font-ui text-xs text-muted-foreground">Verify</span>
							<button
								type="button"
								data-testid="practice-dial-verify"
								aria-pressed={meta.verifySolutions}
								disabled={disabled}
								title="Sanity-check posed problems with your Cheap model before displaying them"
								onClick={() => onChange({ verifySolutions: !meta.verifySolutions })}
								className={cn(
									"flex h-6 cursor-pointer items-center gap-1 rounded-md border px-2 font-ui text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50",
									meta.verifySolutions
										? "border-(--lh-border-subtle) bg-accent/60 text-foreground"
										: "border-transparent text-muted-foreground hover:bg-accent/50 hover:text-foreground",
								)}
							>
								<ShieldCheckIcon className="size-3.5" aria-hidden />
								Verify
							</button>
						</div>
					</div>
				</div>
				{linkedMistakeIds.length > 0 && (
					addressed ? (
						<span
							data-testid="practice-mistakes-addressed"
							role="status"
							className="flex h-6 items-center px-2.5 font-ui text-xs font-medium whitespace-nowrap text-muted-foreground"
						>
							Mistakes addressed
						</span>
					) : (
						<>
							<button
								type="button"
								data-testid="practice-mark-mistakes-addressed"
								disabled={disabled || addressing}
								title="Mark every mistake linked to this drill as addressed"
								onClick={() => void markLinkedMistakesAddressed()}
								className="flex h-6 cursor-pointer items-center rounded-md border border-transparent px-2.5 font-ui text-xs font-medium whitespace-nowrap text-muted-foreground transition-colors hover:border-border hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
							>
								{addressing ? "Marking…" : `Mark ${linkedMistakeIds.length} mistake${linkedMistakeIds.length === 1 ? "" : "s"} addressed`}
							</button>
							{addressError && (
								<span role="alert" className="font-ui text-xs text-destructive">
									Could not mark all addressed.
								</span>
							)}
						</>
					)
				)}
				<button
					type="button"
					data-testid="practice-wrap-up"
					disabled={wrapUpDisabled}
					title={wrapUpDisabled ? "Conclude the active problem and wait for the turn to finish before wrapping up" : "Generate a session recap and remedial Teach recommendations"}
					onClick={onWrapUp}
					className="ml-auto flex h-6 cursor-pointer items-center gap-1.5 rounded-md border border-transparent px-2.5 font-ui text-xs font-medium whitespace-nowrap text-muted-foreground transition-colors hover:border-border hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
				>
					<CheckSquareIcon className="size-3.5" aria-hidden />
					Wrap up
				</button>
			</div>
		</div>
	);
}

/** Compact initial dial selector shown on /chat/new?mode=practice above the draft composer. */
export function PracticeDraftDials({
	meta,
	onChange,
	disabled,
}: {
	meta: PracticeSessionMeta;
	onChange: (next: PracticeSessionMeta) => void;
	disabled?: boolean;
}) {
	return (
		<div
			data-testid="practice-draft-dials"
			className="pointer-events-auto mb-2 flex flex-wrap items-center gap-1.5"
		>
			<SegmentedControl
				size="sm"
				ariaLabel="Coaching level"
				options={dialOptions("practice-draft-coaching", PRACTICE_COACHING_LEVELS, COACHING_LABELS)}
				value={meta.coaching}
				disabled={disabled}
				onChange={(coaching) => onChange({ ...meta, coaching })}
			/>
			<SegmentedControl
				size="sm"
				ariaLabel="Difficulty and depth"
				options={dialOptions("practice-draft-depth", PRACTICE_DEPTHS, DEPTH_LABELS)}
				value={meta.depth}
				disabled={disabled}
				onChange={(depth) => onChange({ ...meta, depth })}
			/>
			<SegmentedControl
				size="sm"
				ariaLabel="Presentation style"
				options={dialOptions("practice-draft-style", PRACTICE_PRESENTATIONS, PRESENTATION_LABELS)}
				value={meta.presentation}
				disabled={disabled}
				onChange={(presentation) => onChange({ ...meta, presentation })}
			/>
			<button
				type="button"
				data-testid="practice-draft-verify"
				aria-pressed={meta.verifySolutions}
				disabled={disabled}
				title="Sanity-check posed problems with your Cheap model before displaying them"
				onClick={() => onChange({ ...meta, verifySolutions: !meta.verifySolutions })}
				className={cn(
					"flex cursor-pointer items-center gap-1 rounded-md border px-2 py-0.5 font-ui text-xs font-medium transition-colors disabled:opacity-50",
					meta.verifySolutions
						? "border-(--lh-border-subtle) bg-accent/60 text-foreground"
						: "border-(--lh-border-subtle) text-muted-foreground hover:bg-accent/50 hover:text-foreground",
				)}
			>
				<ShieldCheckIcon className="size-3.5" aria-hidden />
				Verify
			</button>
		</div>
	);
}
