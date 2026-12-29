import type { ReactNode } from "react";
import type { QuestionRendererEntry as ClientQuestionRendererEntry } from "@/src/features/client-types";
import { FEATURE_QUESTION_RENDERERS } from "@/src/features/client-registry";
import type {
	CodingProblemDockProps,
	CodingProblemSubmittedProps,
	CodingQuestionAnsweredProps,
	CodingQuestionDockProps,
} from "@/src/features/coding-questions/ui";

export type QuestionRendererKey = "coding_question" | "code";

export interface QuestionRendererEntry
	extends ClientQuestionRendererEntry<
		CodingQuestionDockProps,
		CodingQuestionAnsweredProps,
		CodingProblemDockProps,
		CodingProblemSubmittedProps
	> {
	id: QuestionRendererKey;
	questionDock: (props: CodingQuestionDockProps) => ReactNode;
	questionAnswered: (props: CodingQuestionAnsweredProps) => ReactNode;
	problemDock: (props: CodingProblemDockProps) => ReactNode;
	problemSubmitted: (props: CodingProblemSubmittedProps) => ReactNode;
}

const QUESTION_RENDERER_KEYS: readonly QuestionRendererKey[] = ["coding_question", "code"];

/** Direct question/problem renderer registry, populated from feature clients. */
export const QUESTION_RENDERERS: Readonly<Record<QuestionRendererKey, QuestionRendererEntry>> = {
	coding_question: FEATURE_QUESTION_RENDERERS.coding_question as unknown as QuestionRendererEntry,
	code: FEATURE_QUESTION_RENDERERS.code as unknown as QuestionRendererEntry,
};

export function getQuestionRenderer(typeId: string | undefined): QuestionRendererEntry | undefined {
	if (!typeId) return undefined;
	if (!QUESTION_RENDERER_KEYS.includes(typeId as QuestionRendererKey)) return undefined;
	return QUESTION_RENDERERS[typeId as QuestionRendererKey];
}
