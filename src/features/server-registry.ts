import type { ServerFeature } from "./server-types.ts";
import { codingQuestionsServer } from "./coding-questions/index.ts";
import { sessionNotesServer } from "./session-notes/index.ts";
import { mistakesServer } from "./mistakes/index.ts";
import { readingsServer } from "./readings/index.ts";
import { learningPathServer } from "./learning-path/index.ts";
import { sentenceReaderServer } from "./sentence-reader/index.ts";
import { sideChatsServer } from "./side-chats/index.ts";
import { discordPresenceServer } from "./discord-presence/index.ts";

/**
 * Static server-side feature registry.
 * Adding a new server feature is 1 import + 1 entry here.
 */
export const SERVER_FEATURES: readonly ServerFeature[] = [
	codingQuestionsServer,
	sessionNotesServer,
	mistakesServer,
	readingsServer,
	learningPathServer,
	sideChatsServer,
	sentenceReaderServer,
	discordPresenceServer,
];
