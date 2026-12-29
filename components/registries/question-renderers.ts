import {
	CodingProblemDock,
	type CodingProblemDockProps,
} from "@/components/coding-questions/CodingProblemDock";
import {
	CodingProblemSubmitted,
	type CodingProblemSubmittedProps,
} from "@/components/coding-questions/CodingProblemSubmitted";
import {
	CodingQuestionAnswered,
	type CodingQuestionAnsweredProps,
} from "@/components/coding-questions/CodingQuestionAnswered";
import {
	CodingQuestionDock,
	type CodingQuestionDockProps,
} from "@/components/coding-questions/CodingQuestionDock";

export type QuestionRendererKey = "coding_question" | "code";

export interface QuestionRendererEntry {
	id: QuestionRendererKey;
	questionDock: (props: CodingQuestionDockProps) => React.ReactNode;
	questionAnswered: (props: CodingQuestionAnsweredProps) => React.ReactNode;
	problemDock: (props: CodingProblemDockProps) => React.ReactNode;
	problemSubmitted: (props: CodingProblemSubmittedProps) => React.ReactNode;
}

const codingRenderer: QuestionRendererEntry = {
	id: "coding_question",
	questionDock: CodingQuestionDock,
	questionAnswered: CodingQuestionAnswered,
	problemDock: CodingProblemDock,
	problemSubmitted: CodingProblemSubmitted,
};

/** Direct question/problem renderer registry (replaces plugin renderer dispatch). */
export const QUESTION_RENDERERS: Readonly<Record<QuestionRendererKey, QuestionRendererEntry>> = {
	coding_question: codingRenderer,
	code: { ...codingRenderer, id: "code" },
};

export function getQuestionRenderer(typeId: string | undefined): QuestionRendererEntry | undefined {
	if (!typeId) return undefined;
	return QUESTION_RENDERERS[typeId as QuestionRendererKey];
}
