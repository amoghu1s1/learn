import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { parseHTML } from "linkedom";
import { renderToStaticMarkup } from "react-dom/server";
import { Composer } from "../components/composer.tsx";
import { attachmentPopupPlacement } from "../components/attach-files-button.tsx";
import { restorePathSelection } from "../components/path-input-dom.ts";
import { quoteFilePath } from "../src/core/file-paths.ts";
import { InteractionLayersProvider } from "../components/interaction-layers.tsx";

let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => { await cleanup?.(); cleanup = undefined; });

async function fixture({
	upload = async (files: File[]) => files.map((file, i) => `/data/attachments/id${i}/${file.name}`),
	pickFolderResponse = async () => Response.json({ ok: false, unavailable: true }),
}: {
	upload?: (files: File[]) => Promise<string[]>;
	pickFolderResponse?: () => Promise<Response>;
} = {}) {
	const { window: win, document: doc } = parseHTML("<html><body><div id='root'></div></body></html>");
	let active: Element = doc.body;
	Object.defineProperty(doc, "activeElement", { get: () => active });
	const selection = {
		anchorNode: null as Node | null, anchorOffset: 0, focusNode: null as Node | null, focusOffset: 0,
		setBaseAndExtent(anchorNode: Node, anchorOffset: number, focusNode: Node, focusOffset: number) {
			Object.assign(this, { anchorNode, anchorOffset, focusNode, focusOffset });
		},
	};
	Object.assign(doc, { getSelection: () => selection, oninput: null });
	win.HTMLElement.prototype.focus = function () { active = this; };
	win.HTMLElement.prototype.getBoundingClientRect = () => ({ x: 200, y: 600, left: 200, right: 240, top: 600, bottom: 640, width: 40, height: 40, toJSON() {} });
	const uploads: File[][] = [];
	let pickerClicks = 0;
	let sends = 0;
	let value = "readthis";
	const previous = new Map<string, PropertyDescriptor | undefined>();
	for (const [name, next] of Object.entries({
		React, window: win, document: doc, Node: win.Node, HTMLElement: win.HTMLElement, Element: win.Element,
		Event: win.Event, CustomEvent: win.CustomEvent, IS_REACT_ACT_ENVIRONMENT: true, innerWidth: 1000, innerHeight: 800,
		fetch: async (url: string | URL | Request, init?: RequestInit) => {
			assert.equal(init?.method, "POST");
			if (String(url) === "/api/attachments/pick-folder") return pickFolderResponse();
			assert.equal(String(url), "/api/attachments");
			const form = init?.body as FormData;
			const files = form.getAll("files").filter((entry): entry is File => entry instanceof File);
			uploads.push(files);
			const paths = await upload(files);
			return Response.json({ paths });
		},
	})) {
		previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
		Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: next });
	}
	const { createRoot } = await import("react-dom/client");
	const root = createRoot(doc.getElementById("root")!);
	function Harness() {
		return <div data-testid="clipping-dock" data-attachment-composer="" style={{ overflow: "hidden" }}><Composer busy={false} value={value} onChange={(next) => { value = next; draw(); }} onSend={() => { sends++; }} onStop={() => {}} canSend /></div>;
	}
	function draw() { root.render(<InteractionLayersProvider><Harness /></InteractionLayersProvider>); }
	await act(async () => { draw(); });
	const picker = doc.querySelector<HTMLInputElement>('[data-testid="attach-files-input"]')!;
	picker.click = () => { pickerClicks++; };
	cleanup = async () => {
		await act(async () => { root.unmount(); });
		for (const [name, descriptor] of previous) {
			if (descriptor) Object.defineProperty(globalThis, name, descriptor);
			else delete (globalThis as Record<string, unknown>)[name];
		}
	};
	const editor = doc.querySelector<HTMLElement>("[data-file-path-input]")!;
	return {
		button: doc.querySelector<HTMLButtonElement>('[data-testid="attach-files"]')!,
		get value() { return value; },
		doc,
		win,
		uploads,
		get pickerClicks() { return pickerClicks; },
		get sends() { return sends; },
		file(name: string) {
			return new File(["synthetic bytes"], name, { type: "application/pdf" });
		},
		caret(offset: number) {
			editor.focus();
			restorePathSelection(editor, { anchor: offset, focus: offset });
			doc.dispatchEvent(new win.Event("selectionchange"));
		},
		async clickMenu(testid: string) {
			const el = doc.querySelector<HTMLElement>(`[data-testid="${testid}"]`)!;
			assert.ok(el, `menu item ${testid} is rendered`);
			await act(async () => { el.click(); });
		},
		async pick(files: File[]) {
			Object.defineProperty(picker, "files", { configurable: true, value: files });
			await act(async () => {
				picker.dispatchEvent(new win.Event("change", { bubbles: true }));
				await Promise.resolve();
				await Promise.resolve();
			});
		},
	};
}

describe("attachment popup placement", () => {
	it("centers content-sized choices over the paperclip and leaves 4px above the entire short/multiline composer", () => {
		for (const top of [540, 420]) {
			const placed = attachmentPopupPlacement({ left: 680, right: 720 }, { top }, 58, { width: 1000, height: 800 });
			assert.equal(placed.left + 58 / 2, 700);
			assert.equal(800 - placed.bottom, top - 4);
		}
	});
	it("contains choices and wider error notices at both viewport edges", () => {
		for (const width of [58, 256]) {
			for (const left of [0, 980]) {
				const placed = attachmentPopupPlacement({ left, right: left + 40 }, { top: 540 }, width, { width: 1000, height: 800 });
				assert.ok(placed.left >= 8 && placed.left + width <= 992);
			}
		}
	});
	it("caps to the room above the composer instead of flipping across it", () => {
		const placed = attachmentPopupPlacement({ left: 120, right: 160 }, { top: 70 }, 58, { width: 300, height: 800 });
		assert.equal(placed.maxHeight, 58);
		assert.equal(placed.bottom, 734);
		assert.equal(placed.maxWidth, 284);
	});
});

describe("composer attach button", () => {
	it("server render exposes an enabled multi-file attach button between the input and Send", () => {
		const html = renderToStaticMarkup(<Composer busy={false} value="" onChange={() => {}} onSend={() => {}} onStop={() => {}} canSend={false} />);
		assert.doesNotMatch(html, /aria-disabled="true"/);
		const editor = html.indexOf("data-file-path-input");
		const attach = html.indexOf('data-testid="attach-files"');
		const send = html.indexOf('aria-label="Send"');
		assert.ok(editor >= 0 && editor < attach && attach < send, "the paperclip follows the input and precedes Send");
		assert.ok(html.includes('type="file"') && !html.includes("accept="), "any file type");
	});

	it("clicking the button opens the popover; Upload files opens the file picker and uploads to /api/attachments", async () => {
		const f = await fixture({
			upload: async () => ["/data/attachments/abc/week 3.pdf", "/data/attachments/def/board.jpg"],
		});
		f.caret(4);
		await act(async () => { f.button.click(); });
		assert.equal(f.pickerClicks, 0, "the paperclip opens the popover, not the picker directly");
		const popup = f.doc.querySelector('[data-testid="attachment-popup"]')!;
		assert.ok(popup, "popover is rendered");
		assert.match(popup.textContent ?? "", /Upload files/);
		assert.match(popup.textContent ?? "", /Reference folder…/);
		assert.match(popup.textContent ?? "", /Type path…/);
		await f.clickMenu("attachment-upload");
		assert.equal(f.pickerClicks, 1);
		await f.pick([f.file("week 3.pdf"), f.file("board.jpg")]);
		assert.equal(f.uploads.length, 1);
		const expected = ["/data/attachments/abc/week 3.pdf", "/data/attachments/def/board.jpg"].map(quoteFilePath).join(" ");
		assert.equal(f.value, `read ${expected} this`);
		assert.equal(f.sends, 0);
	});

	it("cancelled selection skips upload and preserves the draft", async () => {
		const f = await fixture();
		await f.pick([]);
		assert.equal(f.uploads.length, 0);
		assert.equal(f.value, "readthis");
		assert.equal(f.sends, 0);
	});

	it("upload error portals a status notice outside the clipping dock without altering the draft", async () => {
		const f = await fixture({ upload: async () => { throw new Error("Too large"); } });
		const dock = f.doc.querySelector('[data-testid="clipping-dock"]')!;
		await f.pick([f.file("huge.pdf")]);
		const notice = f.doc.querySelector<HTMLElement>('[role="status"]')!;
		assert.match(notice.textContent ?? "", /Too large/);
		assert.equal(notice.parentElement, f.doc.body);
		assert.equal(dock.contains(notice), false);
		assert.equal(f.value, "readthis");
	});

	it("Reference folder inserts the picked directory path as a folder chip and closes the popover", async () => {
		const f = await fixture({
			pickFolderResponse: async () => Response.json({ ok: true, path: "/home/amogh/course/" }),
		});
		f.caret(4);
		await act(async () => { f.button.click(); });
		await f.clickMenu("attachment-reference-folder");
		assert.equal(f.doc.querySelector('[data-testid="attachment-popup"]') === null, true);
		assert.ok(f.value.includes(quoteFilePath("/home/amogh/course/")), f.value);
	});

	it("Reference folder unavailable switches to the inline folder path input (Insert inserts)", async () => {
		const f = await fixture();
		f.caret(4);
		await act(async () => { f.button.click(); });
		await f.clickMenu("attachment-reference-folder");
		const input = f.doc.querySelector<HTMLInputElement>('[data-testid="attachment-folder-path-input"]')!;
		assert.ok(input, "inline folder input appears");
		assert.equal(input.getAttribute("placeholder"), "/path/to/folder or ~/folder");
		assert.match(f.doc.querySelector('[data-testid="attachment-popup"]')!.textContent ?? "", /Settings → File access/);
		assert.match(f.doc.querySelector('[data-testid="attachment-popup"]')!.textContent ?? "", /No folder picker available/);
		input.value = "~/projects/lh";
		await f.clickMenu("attachment-folder-insert");
		assert.ok(f.value.includes(quoteFilePath("~/projects/lh/")), f.value);
		assert.equal(f.doc.querySelector('[data-testid="attachment-popup"]') === null, true);
	});

	it("Reference folder cancelled closes quietly without changing the draft", async () => {
		const f = await fixture({
			pickFolderResponse: async () => Response.json({ ok: false, cancelled: true }),
		});
		await act(async () => { f.button.click(); });
		await f.clickMenu("attachment-reference-folder");
		assert.equal(f.doc.querySelector('[data-testid="attachment-popup"]') === null, true);
		assert.equal(f.doc.querySelector('[data-testid="attachment-folder-path-input"]') === null, true);
		assert.equal(f.value, "readthis");
	});

	it("Type path… always offers the inline input; a relative path is rejected with an alert", async () => {
		const f = await fixture();
		await act(async () => { f.button.click(); });
		await f.clickMenu("attachment-type-path");
		const input = f.doc.querySelector<HTMLInputElement>('[data-testid="attachment-folder-path-input"]')!;
		assert.ok(input);
		input.value = "relative/path";
		await f.clickMenu("attachment-folder-insert");
		const alert = f.doc.querySelector('[role="alert"]')!;
		assert.match(alert.textContent ?? "", /absolute folder path/);
		assert.equal(f.value, "readthis");
		assert.ok(f.doc.querySelector('[data-testid="attachment-folder-path-input"]'), "inline input stays open after a rejected path");
	});
});
