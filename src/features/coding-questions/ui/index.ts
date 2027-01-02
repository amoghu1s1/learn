import { lazy } from "react";
import type { ClientFeature } from "../../client-types.ts";
import type { CodingProblemDockProps } from "./CodingProblemDock.tsx";
import type { CodingProblemSubmittedProps } from "./CodingProblemSubmitted.tsx";
import type { CodingQuestionAnsweredProps } from "./CodingQuestionAnswered.tsx";
import type { CodingQuestionDockProps } from "./CodingQuestionDock.tsx";

const CodingProblemDock = lazy(() =>
	import("./CodingProblemDock.tsx").then((m) => ({ default: m.CodingProblemDock })),
);
const CodingProblemSubmitted = lazy(() =>
	import("./CodingProblemSubmitted.tsx").then((m) => ({ default: m.CodingProblemSubmitted })),
);
const CodingQuestionAnswered = lazy(() =>
	import("./CodingQuestionAnswered.tsx").then((m) => ({ default: m.CodingQuestionAnswered })),
);
const CodingQuestionDock = lazy(() =>
	import("./CodingQuestionDock.tsx").then((m) => ({ default: m.CodingQuestionDock })),
);

export type {
	CodingProblemDockProps,
	CodingProblemSubmittedProps,
	CodingQuestionAnsweredProps,
	CodingQuestionDockProps,
};

const codingQuestionRenderer = {
	id: "coding_question",
	questionDock: CodingQuestionDock,
	questionAnswered: CodingQuestionAnswered,
	problemDock: CodingProblemDock,
	problemSubmitted: CodingProblemSubmitted,
};

/** Browser-safe coding-questions feature client registration. */
export const codingQuestionsClient: ClientFeature = {
	id: "coding-questions",
	questionRenderers: {
		coding_question: codingQuestionRenderer,
		code: { ...codingQuestionRenderer, id: "code" },
	},
};
