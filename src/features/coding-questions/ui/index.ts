import type { ClientFeature } from "../../client-types.ts";
import { CodingProblemDock, type CodingProblemDockProps } from "./CodingProblemDock.tsx";
import { CodingProblemSubmitted, type CodingProblemSubmittedProps } from "./CodingProblemSubmitted.tsx";
import { CodingQuestionAnswered, type CodingQuestionAnsweredProps } from "./CodingQuestionAnswered.tsx";
import { CodingQuestionDock, type CodingQuestionDockProps } from "./CodingQuestionDock.tsx";

export { CodingProblemDock, type CodingProblemDockProps };
export { CodingProblemSubmitted, type CodingProblemSubmittedProps };
export { CodingQuestionAnswered, type CodingQuestionAnsweredProps };
export { CodingQuestionDock, type CodingQuestionDockProps };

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
