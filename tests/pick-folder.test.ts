import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
	normalizePickedFolder,
	pickerCandidates,
	pickFolder,
	parseSystemdEnvironment,
	POST,
} from "../src/server/routes/attachments/pick-folder.ts";

const tempDirs: string[] = [];
afterEach(async () => {
	for (const dir of tempDirs.splice(0)) await fs.rm(dir, { recursive: true, force: true });
});

async function fakeBinDir(scripts: Record<string, string>): Promise<string> {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "lh-pick-folder-test-"));
	tempDirs.push(dir);
	for (const [name, body] of Object.entries(scripts)) {
		const file = path.join(dir, name);
		await fs.writeFile(file, `#!/bin/sh\n${body}\n`);
		await fs.chmod(file, 0o755);
	}
	return dir;
}

function linuxDeps(dir: string, extra: NodeJS.ProcessEnv = {}): NonNullable<Parameters<typeof pickFolder>[0]> {
	return {
		platform: "linux",
		homeDir: "/home/tester",
		env: { PATH: dir, DISPLAY: ":0", ...extra },
		guiEnv: async () => ({}),
	};
}

describe("pickerCandidates", () => {
	it("orders Linux pickers zenity, kdialog, yad, then the python3 Gtk fallback, with the expanded home for kdialog", () => {
		const candidates = pickerCandidates("linux", "/home/tester");
		assert.deepEqual(candidates.map((c) => c.file), ["zenity", "kdialog", "yad", "python3"]);
		assert.deepEqual(candidates[0]!.args, ["--file-selection", "--directory", "--title=Reference folder"]);
		assert.deepEqual(candidates[1]!.args, ["--getexistingdirectory", "/home/tester"]);
		assert.equal(candidates[3]!.args[0], "-c");
		assert.match(candidates[3]!.args[1]!, /FileChooserNative/);
		assert.match(candidates[3]!.args[1]!, /SELECT_FOLDER/);
	});

	it("uses osascript with the Reference folder prompt on macOS and nothing elsewhere", () => {
		assert.deepEqual(pickerCandidates("darwin", "/Users/tester"), [
			{ file: "osascript", args: ["-e", 'POSIX path of (choose folder with prompt "Reference folder")'] },
		]);
		assert.deepEqual(pickerCandidates("win32", "C:\\Users\\tester"), []);
	});
});

describe("normalizePickedFolder", () => {
	it("trims, expands ~, and appends the directory marker", () => {
		assert.equal(normalizePickedFolder("  /tmp/course notes  \n", "/home/tester"), "/tmp/course notes/");
		assert.equal(normalizePickedFolder("~/projects/lh", "/home/tester"), "/home/tester/projects/lh/");
		assert.equal(normalizePickedFolder("~", "/home/tester"), "/home/tester/");
		assert.equal(normalizePickedFolder("/already/", "/home/tester"), "/already/");
	});

	it("rejects empty and relative output", () => {
		assert.equal(normalizePickedFolder("", "/home/tester"), null);
		assert.equal(normalizePickedFolder("  \n", "/home/tester"), null);
		assert.equal(normalizePickedFolder("relative/path", "/home/tester"), null);
	});
});

describe("parseSystemdEnvironment", () => {
	it("extracts GUI vars from show-environment output", () => {
		const parsed = parseSystemdEnvironment("DISPLAY=:0\nWAYLAND_DISPLAY=wayland-1\nXDG_RUNTIME_DIR=/run/user/1000\nOTHER=x=y\n");
		assert.equal(parsed.DISPLAY, ":0");
		assert.equal(parsed.WAYLAND_DISPLAY, "wayland-1");
		assert.equal(parsed.XDG_RUNTIME_DIR, "/run/user/1000");
	});
});

describe("pickFolder", () => {
	it("returns the zenity choice normalized as a directory reference", async () => {
		const dir = await fakeBinDir({ zenity: "printf '%s\\n' '/tmp/picked folder'" });
		assert.deepEqual(await pickFolder(linuxDeps(dir)), { ok: true, path: "/tmp/picked folder/" });
	});

	it("falls through a missing zenity to kdialog", async () => {
		const dir = await fakeBinDir({ kdialog: "printf '%s\\n' '/srv/kdialog-pick'" });
		assert.deepEqual(await pickFolder(linuxDeps(dir)), { ok: true, path: "/srv/kdialog-pick/" });
	});

	it("falls through missing zenity/kdialog/yad to the python3 Gtk picker", async () => {
		const dir = await fakeBinDir({ python3: "printf '%s\\n' '/srv/gtk-pick'" });
		assert.deepEqual(await pickFolder(linuxDeps(dir)), { ok: true, path: "/srv/gtk-pick/" });
	});

	it("reports unavailable when the Gtk picker reports its toolkit unavailable", async () => {
		const dir = await fakeBinDir({ python3: "echo 'lh-picker-unavailable: Gtk3 unavailable' >&2; exit 3" });
		assert.deepEqual(await pickFolder(linuxDeps(dir)), { ok: false, unavailable: true });
	});

	it("treats zenity cancel (non-zero, empty output) as cancelled without trying later pickers", async () => {
		const dir = await fakeBinDir({
			zenity: "exit 1",
			kdialog: "printf '%s\\n' '/should/not/run'",
		});
		assert.deepEqual(await pickFolder(linuxDeps(dir)), { ok: false, cancelled: true });
	});

	it("reports unavailable when the only picker cannot open a display", async () => {
		const dir = await fakeBinDir({ zenity: "echo 'cannot open display: :9' >&2; exit 1" });
		assert.deepEqual(await pickFolder(linuxDeps(dir)), { ok: false, unavailable: true });
	});

	it("reports unavailable when no picker binary is on PATH", async () => {
		const dir = await fakeBinDir({});
		assert.deepEqual(await pickFolder(linuxDeps(dir)), { ok: false, unavailable: true });
	});

	it("reports unavailable on Linux without DISPLAY or WAYLAND_DISPLAY even if a picker exists", async () => {
		const dir = await fakeBinDir({ zenity: "printf '%s\\n' '/tmp/never/shown'" });
		const deps = linuxDeps(dir);
		deps.env = { PATH: dir };
		assert.deepEqual(await pickFolder(deps), { ok: false, unavailable: true });
	});

	it("borrows missing GUI vars from the injected environment resolver", async () => {
		const dir = await fakeBinDir({ zenity: "printf '%s\\n' '/tmp/borrowed/display'" });
		const result = await pickFolder({
			platform: "linux",
			homeDir: "/home/tester",
			env: { PATH: dir },
			guiEnv: async () => ({ DISPLAY: ":0", WAYLAND_DISPLAY: "wayland-1" }),
		});
		assert.deepEqual(result, { ok: true, path: "/tmp/borrowed/display/" });
	});

	it("uses osascript on macOS without any display env", async () => {
		const dir = await fakeBinDir({ osascript: "printf '%s\\n' '/Users/tester/Documents'" });
		const result = await pickFolder({
			platform: "darwin",
			homeDir: "/Users/tester",
			env: { PATH: dir },
		});
		assert.deepEqual(result, { ok: true, path: "/Users/tester/Documents/" });
	});
});

describe("POST /api/attachments/pick-folder", () => {
	it("returns 200 { ok: true, path } for a selection", async () => {
		const dir = await fakeBinDir({ zenity: "printf '%s\\n' '/tmp/via/post'" });
		const res = await POST(new Request("http://localhost/api/attachments/pick-folder", { method: "POST" }), linuxDeps(dir));
		assert.equal(res.status, 200);
		assert.deepEqual(await res.json(), { ok: true, path: "/tmp/via/post/" });
	});

	it("returns 200 { ok: false, unavailable: true } when no picker is available", async () => {
		const dir = await fakeBinDir({});
		const res = await POST(new Request("http://localhost/api/attachments/pick-folder", { method: "POST" }), linuxDeps(dir));
		assert.equal(res.status, 200);
		assert.deepEqual(await res.json(), { ok: false, unavailable: true });
	});

	it("returns 200 { ok: false, cancelled: true } when the user cancels", async () => {
		const dir = await fakeBinDir({ zenity: "exit 1" });
		const res = await POST(new Request("http://localhost/api/attachments/pick-folder", { method: "POST" }), linuxDeps(dir));
		assert.equal(res.status, 200);
		assert.deepEqual(await res.json(), { ok: false, cancelled: true });
	});
});
