import { DOMParser } from "linkedom";

/**
 * Generated-SVG sanitizer — defense in depth IN FRONT OF the sandboxed
 * rasterizer (headless.ts renderSvg) and inline display path.
 *
 * Uses linkedom (already a repo dependency; zero new packages) to parse the
 * SVG document, reject unsafe document constructs, judge attributes by LOCAL
 * name across every XML namespace (so `<image h:href="/abs/file">` with
 * `xmlns:h` bound to XLink is still caught as `href`), and re-serialize the
 * sanitized root `<svg>`.
 *
 *  - refuse DTDs, entity declarations, and stylesheet processing
 *    instructions outright;
 *  - drop `<script>`, `<foreignObject>`, SMIL animation elements, and every
 *    `on*` handler;
 *  - drop every `href` (any namespace or none) unless it is an inline image
 *    (`data:image/...`) or a same-document fragment (`#id`);
 *  - drop `xml:base`;
 *  - drop CSS that could fetch: attribute or `<style>` text with `url()`
 *    pointing anywhere but `#fragment` / `data:image/`, `@import`, or
 *    backslash escapes.
 */

const SVG_NS = "http://www.w3.org/2000/svg";

export class SvgRejectedError extends Error {}

const SAFE_REF = /^\s*(#|data:image\/)/i;
/** url(...) whose target is not a #fragment or data:image/ URI, @import, or a
 *  CSS escape (which could spell url() / @import past a plain-text filter). */
const UNSAFE_CSS_BLOCK = /@import|\\|url\(\s*(['"]?)\s*(?!#|data:image\/)/i;
const UNSAFE_URL = /@import|url\(\s*(['"]?)\s*(?!#|data:image\/)/i;
const STRIP_ELEMENTS = new Set([
	"script",
	"foreignobject",
	"animate",
	"animatemotion",
	"animatetransform",
	"set",
	"discard",
]);
const CSS_ATTRIBUTES = new Set([
	"style",
	"fill",
	"stroke",
	"filter",
	"clip-path",
	"mask",
	"marker",
	"marker-start",
	"marker-mid",
	"marker-end",
	"cursor",
	"background",
	"color-profile",
]);

function isUnsafeAttrValue(name: string, value: string): boolean {
	return CSS_ATTRIBUTES.has(name) ? UNSAFE_CSS_BLOCK.test(value) : UNSAFE_URL.test(value);
}

/** The local part of an attribute name, prefix or not. */
function attrLocalName(attr: { name: string; localName?: string | null }): string {
	const raw = attr.localName ?? attr.name;
	return (raw.includes(":") ? raw.split(":").pop()! : raw).toLowerCase();
}

function cleanElementAttrs(el: Element): void {
	for (const attr of Array.from(el.attributes)) {
		const name = attrLocalName(attr);
		const drop =
			name.startsWith("on") ||
			attr.name.toLowerCase() === "xml:base" ||
			(name === "href" && !SAFE_REF.test(attr.value)) ||
			isUnsafeAttrValue(name, attr.value);
		if (drop) el.removeAttribute(attr.name);
	}
}

function cleanNode(node: Node): void {
	for (const child of Array.from(node.childNodes)) {
		// Node.PROCESSING_INSTRUCTION_NODE === 7
		if (child.nodeType === 7) {
			const target = (child as { target?: string }).target ?? child.nodeName;
			if (/stylesheet/i.test(target)) {
				throw new SvgRejectedError("stylesheet processing instructions are not allowed");
			}
			node.removeChild(child);
			continue;
		}
		// Node.ELEMENT_NODE === 1
		if (child.nodeType !== 1) continue;
		const el = child as Element;
		const local = (el.localName || el.nodeName).split(":").pop()!.toLowerCase();
		if (STRIP_ELEMENTS.has(local)) {
			node.removeChild(el);
			continue;
		}
		if (local === "style" && UNSAFE_CSS_BLOCK.test(el.textContent ?? "")) {
			node.removeChild(el);
			continue;
		}
		cleanElementAttrs(el);
		cleanNode(el);
	}
}

/** Parse, clean, and re-serialize a generated SVG; throws SvgRejectedError
 *  for documents that must not be rendered at all. */
export function sanitizeSvg(svg: string): string {
	if (/<!DOCTYPE|<!ENTITY/i.test(svg)) {
		throw new SvgRejectedError("SVG documents with a DTD or entity declarations are not allowed");
	}
	if (/<\?xml-stylesheet\b/i.test(svg)) {
		throw new SvgRejectedError("stylesheet processing instructions are not allowed");
	}
	// &nbsp; is an HTML-ism the display path already repairs; normalize it
	// before parsing instead of failing an ordinary figure.
	const source = svg.trim().replace(/&nbsp;/g, "&#160;");
	if (!source) {
		throw new SvgRejectedError("the document root must be an <svg> element in the SVG namespace");
	}
	let doc: Document;
	try {
		doc = new DOMParser().parseFromString(source, "image/svg+xml") as unknown as Document;
	} catch (err) {
		throw new SvgRejectedError(`invalid SVG: ${(err as Error).message}`);
	}
	// Document-level processing instructions sit beside the root, not in it.
	for (const node of Array.from(doc.childNodes)) {
		if (node.nodeType === 7) {
			const target = (node as { target?: string }).target ?? node.nodeName;
			if (/stylesheet/i.test(target)) {
				throw new SvgRejectedError("stylesheet processing instructions are not allowed");
			}
		}
	}
	const root = doc.documentElement;
	if (!root || (root.localName || root.nodeName).toLowerCase() !== "svg") {
		throw new SvgRejectedError("the document root must be an <svg> element in the SVG namespace");
	}
	const declaredNs = root.getAttribute("xmlns");
	if (declaredNs && declaredNs !== SVG_NS) {
		throw new SvgRejectedError("the document root must be an <svg> element in the SVG namespace");
	}
	// A bare <svg> (no xmlns) is legal input here; name the namespace so the
	// renderer parses the re-serialized document as SVG.
	if (!declaredNs) {
		root.setAttribute("xmlns", SVG_NS);
	}
	cleanElementAttrs(root);
	cleanNode(root);
	return root.toString();
}
