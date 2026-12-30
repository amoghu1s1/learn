"use client";

import type {
	PracticeCoachingLevel,
	PracticeDepth,
	PracticePresentation,
	PracticeSettings,
} from "@/src/core";
import { SettingsGroup, SettingsRow, ThinSelect, Toggle } from "./controls.tsx";

const COACHING_HINTS: Record<PracticeCoachingLevel, string> = {
	socratic: "Strict tiny hints on misses, never auto-ends the problem",
	balanced: "Escalates hints across tries; offers exit after 2–3 misses",
	direct: "Reveals the full solution after a single miss",
};

const DEPTH_HINTS: Record<PracticeDepth, string> = {
	recall: "Short checks and crisp discrimination prompts",
	adaptive: "Starts with warm-up, then interleaves and retests",
	deep: "Multi-step derivations, proofs, and composition",
};

const STYLE_HINTS: Record<PracticePresentation, string> = {
	auto: "Varies between formal theory and applied scenarios",
	theory: "Formal, conceptual, and definition-focused prompts",
	applied: "Concrete real-world scenarios and debugging",
};

const COACHING_OPTIONS: readonly { value: PracticeCoachingLevel; label: string }[] = [
	{ value: "socratic", label: "Socratic" },
	{ value: "balanced", label: "Balanced" },
	{ value: "direct", label: "Direct" },
];

const DEPTH_OPTIONS: readonly { value: PracticeDepth; label: string }[] = [
	{ value: "recall", label: "Quick recall" },
	{ value: "adaptive", label: "Adaptive" },
	{ value: "deep", label: "Deep multi-step" },
];

const STYLE_OPTIONS: readonly { value: PracticePresentation; label: string }[] = [
	{ value: "auto", label: "Auto" },
	{ value: "theory", label: "Theory" },
	{ value: "applied", label: "Applied" },
];

export function PracticeSettingsRows({
	practice,
	onPracticeChange,
}: {
	practice?: PracticeSettings;
	onPracticeChange: (next: PracticeSettings) => unknown;
}) {
	const coaching: PracticeCoachingLevel = practice?.defaultCoaching ?? "balanced";
	const depth: PracticeDepth = practice?.defaultDepth ?? "adaptive";
	const presentation: PracticePresentation = practice?.defaultPresentation ?? "auto";
	const verify = practice?.defaultVerifySolutions ?? false;

	return (
		<SettingsGroup label="Practice" card testid="group-practice">
			<SettingsRow
				label="Default coaching mode"
				hint={COACHING_HINTS[coaching]}
				testid="row-practice-coaching"
			>
				<ThinSelect<PracticeCoachingLevel>
					value={coaching}
					options={COACHING_OPTIONS}
					ariaLabel="Default Practice coaching mode"
					testid="select-practice-coaching"
					onChange={(next) => {
						void onPracticeChange({ ...practice, defaultCoaching: next });
					}}
				/>
			</SettingsRow>
			<SettingsRow
				label="Default difficulty & depth"
				hint={DEPTH_HINTS[depth]}
				testid="row-practice-depth"
			>
				<ThinSelect<PracticeDepth>
					value={depth}
					options={DEPTH_OPTIONS}
					ariaLabel="Default Practice depth"
					testid="select-practice-depth"
					onChange={(next) => {
						void onPracticeChange({ ...practice, defaultDepth: next });
					}}
				/>
			</SettingsRow>
			<SettingsRow
				label="Default style"
				hint={STYLE_HINTS[presentation]}
				testid="row-practice-style"
			>
				<ThinSelect<PracticePresentation>
					value={presentation}
					options={STYLE_OPTIONS}
					ariaLabel="Default Practice presentation style"
					testid="select-practice-style"
					onChange={(next) => {
						void onPracticeChange({ ...practice, defaultPresentation: next });
					}}
				/>
			</SettingsRow>
			<SettingsRow
				label="Verify solutions by default"
				hint="Sanity-check posed problems with your Cheap model before displaying them"
				testid="row-practice-verify"
			>
				<Toggle
					checked={verify}
					label="Verify Practice solutions by default"
					onChange={(next) => void onPracticeChange({ ...practice, defaultVerifySolutions: next })}
				/>
			</SettingsRow>
		</SettingsGroup>
	);
}
