import type { ServerFeature } from "./server-types.ts";
import { codingQuestionsServer } from "./coding-questions/index.ts";
import { sessionNotesServer } from "./session-notes/index.ts";

/**
 * Static server-side feature registry.
 * Adding a new server feature is 1 import + 1 entry here.
 */
export const SERVER_FEATURES: readonly ServerFeature[] = [
	codingQuestionsServer,
	sessionNotesServer,
];
