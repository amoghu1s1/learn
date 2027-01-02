import { lazy } from "react";
import type { ClientFeature } from "../../client-types.ts";
import {
	appendParagraph,
	appendToSessionNotes,
	AUTOSAVE_MS,
	CONFLICT_MESSAGE,
	createDocuments,
	disposeSharedSessionNotesDocuments,
	getSessionNotesDocuments,
	NoteDocument,
	type DocumentState,
} from "./documents.ts";
import type { MountEditorOptions } from "./editor.ts";
import { codeHighlighting, type CodeHighlighter, type CodeHighlightRange, type CodeHighlightResult, type CodeSource } from "./highlighting.ts";
import { projectMarkdown, renderSpans, type CaretText, type RenderSpan } from "./markdown.ts";
import type { SessionNotesPanelProps } from "./SessionNotesPanel.tsx";
import type { SessionNotesTabProps } from "./SessionNotesTab.tsx";
import { createHttpNoteStorage, type NoteSnapshot, type NoteStorage, type SaveResult } from "./storage.ts";

const SessionNotesTab = lazy(() =>
	import("./SessionNotesTab.tsx").then((m) => ({ default: m.SessionNotesTab })),
);

export type { SessionNotesPanelProps, SessionNotesTabProps, MountEditorOptions };
export {
	appendParagraph,
	appendToSessionNotes,
	AUTOSAVE_MS,
	CONFLICT_MESSAGE,
	createDocuments,
	disposeSharedSessionNotesDocuments,
	getSessionNotesDocuments,
	NoteDocument,
	type DocumentState,
};
export { createHttpNoteStorage, type NoteSnapshot, type NoteStorage, type SaveResult };
export { codeHighlighting, type CodeHighlighter, type CodeHighlightRange, type CodeHighlightResult, type CodeSource };
export { projectMarkdown, renderSpans, type CaretText, type RenderSpan };

/** Browser-safe session-notes feature client registration. */
export const sessionNotesClient: ClientFeature = {
	id: "session-notes",
	rightPanelTabs: [
		{
			id: "notes",
			label: "Notes",
			shortcut: "mod+shift+n",
			Component: SessionNotesTab,
		},
	],
	selectionActions: [
		{
			id: "add-to-notes",
			label: "Add to Notes",
			run: ({ chatId, text, markdown }) => appendToSessionNotes(chatId, markdown ?? text),
		},
	],
	shortcuts: [
		{
			id: "open-notes",
			label: "Open Notes",
			binding: "mod+shift+n",
			run: ({ openRightTab }) => openRightTab("notes", { focus: true }),
		},
	],
};
