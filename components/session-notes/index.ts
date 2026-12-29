export { SessionNotesPanel, type SessionNotesPanelProps } from "./SessionNotesPanel.tsx";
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
} from "./documents.ts";
export { createHttpNoteStorage, type NoteSnapshot, type NoteStorage, type SaveResult } from "./storage.ts";
export { mountEditor, type MountEditorOptions } from "./editor.ts";
export { codeHighlighting, type CodeHighlighter, type CodeHighlightRange, type CodeHighlightResult, type CodeSource } from "./highlighting.ts";
export { projectMarkdown, renderSpans, type CaretText, type RenderSpan } from "./markdown.ts";
