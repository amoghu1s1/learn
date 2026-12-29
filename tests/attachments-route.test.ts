import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { after, beforeEach, describe, it } from "node:test";

const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "lh-attachments-test-")));
const home = path.join(root, "home");
const data = path.join(root, "data");
const other = path.join(root, "other");
const auth = path.join(root, "auth.json");
const prior = Object.fromEntries(["HOME", "USERPROFILE", "LH_AUTH_FILE", "LH_DATA_DIR"].map((k) => [k, process.env[k]]));
Object.assign(process.env, { HOME: home, USERPROFILE: home, LH_AUTH_FILE: auth, LH_DATA_DIR: data });
await fs.mkdir(home, { recursive: true });
await fs.mkdir(data, { recursive: true });
await fs.mkdir(other, { recursive: true });
await fs.writeFile(auth, "{}\n");
await fs.writeFile(path.join(other, "secret.txt"), "outside");

const { SETTINGS_FILE } = await import("../config.ts");
const { POST } = await import("../src/server/routes/attachments/route.ts");
const { attachmentsDirectory, fileAccessPolicy } = await import("../src/server/file-access.ts");
const { setFileAccessPolicy } = await import("../src/agent/tools/file-access.ts");
const { resolveSourcePath } = await import("../src/agent/tools/fs-shared.ts");

beforeEach(async () => {
	await fs.rm(SETTINGS_FILE, { force: true });
	setFileAccessPolicy(fileAccessPolicy);
});

after(async () => {
	setFileAccessPolicy(() => ({ restricted: false, folders: [] }));
	for (const [key, value] of Object.entries(prior)) {
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	await fs.rm(root, { recursive: true, force: true });
});

describe("POST /api/attachments", () => {
	it("rejects empty uploads with 400", async () => {
		const form = new FormData();
		const res = await POST(new Request("http://localhost/api/attachments", { method: "POST", body: form }));
		assert.equal(res.status, 400);
	});

	it("writes uploaded files under <DATA_DIR>/attachments/<id>/<sanitized> and returns absolute paths", async () => {
		const form = new FormData();
		form.append("files", new File(["hello pdf"], "../chapter 1:intro.pdf", { type: "application/pdf" }));
		form.append("files", new File(["png bytes"], "board.png", { type: "image/png" }));
		const res = await POST(new Request("http://localhost/api/attachments", { method: "POST", body: form }));
		assert.equal(res.status, 200);
		const body = (await res.json()) as { paths: string[] };
		assert.equal(body.paths.length, 2);
		for (const p of body.paths) {
			assert.ok(path.isAbsolute(p));
			assert.ok(p.startsWith(attachmentsDirectory() + path.sep));
		}
		assert.equal(path.basename(body.paths[0]!), "chapter 1_intro.pdf");
		assert.equal(await fs.readFile(body.paths[0]!, "utf8"), "hello pdf");
		assert.equal(path.basename(body.paths[1]!), "board.png");
		assert.equal(await fs.readFile(body.paths[1]!, "utf8"), "png bytes");
	});

	it("rejects payloads exceeding 50 MB with 413", async () => {
		const req = new Request("http://localhost/api/attachments", {
			method: "POST",
			headers: { "content-type": "multipart/form-data; boundary=x", "content-length": String(50 * 1024 * 1024 + 1) },
			body: "x",
		});
		const res = await POST(req);
		assert.equal(res.status, 413);
	});

	it("always permits reading uploaded attachments even when file access is restricted to empty folders", async () => {
		const form = new FormData();
		form.append("files", new File(["lecture notes"], "notes.md", { type: "text/markdown" }));
		const res = await POST(new Request("http://localhost/api/attachments", { method: "POST", body: form }));
		const { paths } = (await res.json()) as { paths: string[] };
		const { writeSettings } = await import("../src/store/sqlite/index.ts");
		writeSettings({ version: 1, agent: { fileAccess: { restricted: true, folders: [] } } });
		assert.equal(resolveSourcePath(paths[0]!), paths[0]!);
		assert.throws(() => resolveSourcePath(path.join(other, "secret.txt")), /allowed folders/);
	});
});
