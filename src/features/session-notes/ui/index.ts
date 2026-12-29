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
import { mountEditor, type MountEditorOptions } from "./editor.ts";
import { codeHighlighting, type CodeHighlighter, type CodeHighlightRange, type CodeHighlightResult, type CodeSource } from "./highlighting.ts";
import { projectMarkdown, renderSpans, type CaretText, type RenderSpan } from "./markdown.ts";
import { SessionNotesPanel, type SessionNotesPanelProps } from "./SessionNotesPanel.tsx";
import { SessionNotesTab, type SessionNotesTabProps } from "./SessionNotesTab.tsx";
import { createHttpNoteStorage, type NoteSnapshot, type NoteStorage, type SaveResult } from "./storage.ts";

export { SessionNotesPanel, type SessionNotesPanelProps };
export { SessionNotesTab, type SessionNotesTabProps };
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
export { mountEditor, type MountEditorOptions };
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
