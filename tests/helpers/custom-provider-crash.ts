/** Child-process fixture: owned profile only; every upstream fetch is synthetic. */
import fs from "node:fs";
import { createRequire } from "node:module";
import { AUTH_FILE } from "../../config.ts";
import { getDb } from "../../src/store/sqlite/index.ts";
const [mode, action = "key", fault = "none"] = process.argv.slice(2);
const requests: { url: string; authorization: string | null }[] = [];
globalThis.fetch = async (url, init) => {
	requests.push({ url: String(url), authorization: new Headers(init?.headers).get("authorization") });
	if (String(url).endsWith("/models")) return Response.json({ data: [{ id: "m" }] });
	return new Response('data: {"choices":[{"index":0,"delta":{"role":"assistant","content":"ok"},"finish_reason":null}]}\n\ndata: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', { headers: { "content-type": "text/event-stream" } });
};
const rename = fs.renameSync;
const read = fs.readFileSync;
let authRenames = 0;
fs.renameSync = (...args: Parameters<typeof rename>) => {
	if (args[1] === AUTH_FILE) {
		authRenames++;
		if (fault === "auth-before-rename" || (fault === "double-io" && authRenames > 1)) throw new Error("fixture auth I/O failure");
		rename(...args);
		if (fault === "after-auth") process.exit(77);
		return;
	}
	return rename(...args);
};
if (fault === "double-io" || fault === "settings-landed") {
	const db = getDb();
	const realPrepare = db.prepare.bind(db);
	db.prepare = ((sql: string) => {
		const stmt = realPrepare(sql);
		if (sql.includes("INSERT INTO kv_documents")) {
			const realRun = stmt.run.bind(stmt);
			stmt.run = ((...runArgs: unknown[]) => {
				if (fault === "double-io") throw new Error("fixture settings I/O failure");
				realRun(...(runArgs as Parameters<typeof realRun>));
				throw new Error("fixture ambiguous settings completion");
			}) as typeof stmt.run;
		}
		return stmt;
	}) as typeof db.prepare;
}
fs.readFileSync = ((...args: Parameters<typeof read>) => {
	if (args[0] === AUTH_FILE && fault === "unreadable") throw Object.assign(new Error("fixture unreadable auth"), { code: "EACCES" });
	return read(...args);
}) as typeof read;
void createRequire;
await import("../../src/server/keys.ts");
if (mode === "inspect") {
	const { piModels, piEngineForSpec } = await import("../../src/agent/models.ts");
	const { normalizeContext } = await import("@earendil-works/pi-ai");
	const enabled = Boolean(piModels().getProvider("custom"));
	let reason: string | undefined;
	try {
		const engine = piEngineForSpec({ provider: "custom", id: "m" });
		reason = (await engine.streamFn(engine.model, normalizeContext({ messages: [{ role: "user", content: "fixture", timestamp: 0 }] }), {}).result()).stopReason;
	} catch { reason = "refused"; }
	const { keyStatuses } = await import("../../src/server/keys.ts");
	console.log(JSON.stringify({ enabled, reason, requests, statusIds: keyStatuses().map(row => row.id), metadataInEnv: process.env.__learnharness_custom_provider_binding !== undefined }));
} else {
	const route = await import("../../src/server/routes/custom-provider/route.ts");
	const get = route.GET(new Request("http://localhost/api/custom-provider"));
	const payload = action === "keyless" ? { baseUrl: "http://second.invalid/v1", authMode: "keyless" }
		: action === "envMove" ? { baseUrl: "http://second.invalid/v1", authMode: "apiKey", reuseKey: true }
		: action === "reuse" ? { baseUrl: "http://first.invalid/v1", authMode: "apiKey", reuseKey: true }
		: { baseUrl: "http://second.invalid/v1", authMode: "apiKey", key: "fixture-new-key" };
	const request = new Request("http://localhost/api/custom-provider", { method: action === "disconnect" ? "DELETE" : "POST", headers: { origin: "http://localhost", "content-type": "application/json", "if-match": get.headers.get("etag")! }, body: JSON.stringify(payload) });
	const result = await route.POST(request);
	console.log(JSON.stringify({ status: result.status, body: await result.json(), requests }));
}
