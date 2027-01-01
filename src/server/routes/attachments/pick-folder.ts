/**
 * POST /api/attachments/pick-folder — native OS folder picker.
 *
 * Spawns the platform folder dialog with execFile (never a shell) and
 * returns ONLY the chosen directory path, normalized with
 * directoryReferencePath. Nothing inside the folder is read, copied, or
 * enumerated; the returned path enters the draft as a folder chip and the
 * agent reads it subject to Settings → File access.
 *
 *   200 { ok: true, path }          dialog confirmed
 *   200 { ok: false, cancelled: true }  user cancelled
 *   200 { ok: false, unavailable: true } no picker binary / no GUI display
 */
import { execFile } from "node:child_process";
import { accessSync, constants } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { directoryReferencePath } from "../../../core/file-paths.ts";

export type PickFolderResult =
	| { ok: true; path: string }
	| { ok: false; cancelled: true }
	| { ok: false; unavailable: true };

export interface PickerCandidate {
	file: string;
	args: string[];
}

interface RunOutcome {
	stdout: string;
	stderr: string;
	code: number | null;
	errorCode?: string;
}

type PickerRunner = (file: string, args: readonly string[], env: NodeJS.ProcessEnv) => Promise<RunOutcome>;

export interface PickFolderDeps {
	platform?: string;
	env?: NodeJS.ProcessEnv;
	homeDir?: string;
	run?: PickerRunner;
	/** Test seam: supplies extra GUI env vars when the process env lacks them. */
	guiEnv?: () => Promise<NodeJS.ProcessEnv>;
}

const DISPLAY_FAILURE = /cannot open display|failed to (?:open|start)[^\n]*display|can(?:not|'t) open display|no protocol specified|unable to (?:open|initialise|initialize)[^\n]*display/i;
const GUI_ENV_KEYS = ["DISPLAY", "WAYLAND_DISPLAY", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS"] as const;

/** Last-resort Linux picker for systems with python3+Gtk but none of
 *  zenity/kdialog/yad: a Gtk3 folder chooser printing the chosen path.
 *  Gtk import/display failures print `lh-picker-unavailable` to stderr so
 *  pickFolder falls through to { unavailable: true } (typed-path fallback)
 *  instead of mistaking the failure for a user cancel. */
export const GTK_PICKER_SCRIPT = [
	"import sys",
	"try:",
	"    import gi",
	"    gi.require_version('Gtk', '3.0')",
	"    from gi.repository import Gtk",
	"except Exception:",
	"    print('lh-picker-unavailable: Gtk3 unavailable', file=sys.stderr)",
	"    sys.exit(3)",
	"dialog = Gtk.FileChooserNative.new('Reference folder', None, Gtk.FileChooserAction.SELECT_FOLDER, '_Select', None)",
	"if dialog.run() == Gtk.ResponseType.ACCEPT:",
	"    selected = dialog.get_filename()",
	"    if selected:",
	"        print(selected)",
	"        sys.exit(0)",
	"sys.exit(1)",
].join("\n");

const PICKER_UNAVAILABLE = /lh-picker-unavailable/;

/** Ordered native pickers per platform. kdialog gets the expanded home
 *  dir: execFile never expands "~". */
export function pickerCandidates(platform: string, homeDir: string = os.homedir()): PickerCandidate[] {
	if (platform === "darwin") {
		return [{ file: "osascript", args: ["-e", 'POSIX path of (choose folder with prompt "Reference folder")'] }];
	}
	if (platform === "linux") {
		return [
			{ file: "zenity", args: ["--file-selection", "--directory", "--title=Reference folder"] },
			{ file: "kdialog", args: ["--getexistingdirectory", homeDir] },
			{ file: "yad", args: ["--file", "--directory"] },
			{ file: "python3", args: ["-c", GTK_PICKER_SCRIPT] },
		];
	}
	return [];
}

/** Trim picker output, expand a leading "~", and mark it as a directory.
 *  Returns null for empty, relative, or otherwise unquotable output. */
export function normalizePickedFolder(raw: string, homeDir: string = os.homedir()): string | null {
	const trimmed = raw.trim();
	if (!trimmed) return null;
	const expanded = trimmed === "~"
		? homeDir
		: trimmed.startsWith("~/")
			? path.join(homeDir, trimmed.slice(2))
			: trimmed;
	try {
		return directoryReferencePath(expanded);
	} catch {
		return null;
	}
}

/** PATH lookup without a shell (execFile would search PATH itself, but the
 *  located absolute path keeps candidate probing explicit and testable). */
export function locateBinary(file: string, env: NodeJS.ProcessEnv): string | null {
	const executable = (candidate: string) => {
		try {
			accessSync(candidate, constants.X_OK);
			return candidate;
		} catch {
			return null;
		}
	};
	if (file.includes("/")) return executable(file);
	for (const dir of (env.PATH ?? "").split(path.delimiter).filter(Boolean)) {
		const found = executable(path.join(dir, file));
		if (found) return found;
	}
	return null;
}

/** Parse `systemctl --user show-environment` output (KEY=value per line). */
export function parseSystemdEnvironment(output: string): Record<string, string> {
	const parsed: Record<string, string> = {};
	for (const line of output.split("\n")) {
		const eq = line.indexOf("=");
		if (eq <= 0) continue;
		const key = line.slice(0, eq).trim();
		let value = line.slice(eq + 1).trim();
		if (value.startsWith("$'") && value.endsWith("'") && value.length >= 3) value = value.slice(2, -1);
		parsed[key] = value;
	}
	return parsed;
}

function runPicker(file: string, args: readonly string[], env: NodeJS.ProcessEnv): Promise<RunOutcome> {
	return new Promise((resolve) => {
		execFile(file, [...args], { encoding: "utf8", env, timeout: 120_000 }, (error, stdout, stderr) => {
			const code = typeof (error as { code?: unknown } | null)?.code === "number" ? (error as { code: number }).code : null;
			resolve({
				stdout: String(stdout ?? ""),
				stderr: String(stderr ?? ""),
				code: error ? code : 0,
				errorCode: error && typeof (error as { code?: unknown }).code === "string" ? (error as { code: string }).code : undefined,
			});
		});
	});
}

let cachedSystemdEnv: Promise<Record<string, string>> | null = null;

/** A user service started before the session imported DISPLAY /
 *  WAYLAND_DISPLAY inherits neither; the user manager's environment (via
 *  systemd itself, no shell) still has them, so borrow what is missing. */
function systemdUserEnvironment(env: NodeJS.ProcessEnv): Promise<Record<string, string>> {
	cachedSystemdEnv ??= new Promise((resolve) => {
		execFile("systemctl", ["--user", "show-environment"], { encoding: "utf8", timeout: 2000, env }, (error, stdout) => {
			resolve(error ? {} : parseSystemdEnvironment(String(stdout ?? "")));
		});
	});
	return cachedSystemdEnv;
}

async function resolveLinuxGuiEnv(env: NodeJS.ProcessEnv, deps: PickFolderDeps): Promise<NodeJS.ProcessEnv> {
	const merged: NodeJS.ProcessEnv = { ...env };
	if (GUI_ENV_KEYS.every((key) => merged[key])) return merged;
	const extra = deps.guiEnv ? await deps.guiEnv() : await systemdUserEnvironment(env);
	for (const key of GUI_ENV_KEYS) {
		if (!merged[key] && extra[key]) merged[key] = extra[key];
	}
	return merged;
}

export async function pickFolder(deps: PickFolderDeps = {}): Promise<PickFolderResult> {
	const platform = deps.platform ?? process.platform;
	const homeDir = deps.homeDir ?? os.homedir();
	const candidates = pickerCandidates(platform, homeDir);
	if (candidates.length === 0) return { ok: false, unavailable: true };

	let env: NodeJS.ProcessEnv = deps.env ?? process.env;
	if (platform === "linux") {
		env = await resolveLinuxGuiEnv(env, deps);
		if (!env.DISPLAY && !env.WAYLAND_DISPLAY) return { ok: false, unavailable: true };
	}

	const run = deps.run ?? runPicker;
	for (const candidate of candidates) {
		const located = locateBinary(candidate.file, env);
		if (!located) continue;
		const outcome = await run(located, candidate.args, env);
		const picked = outcome.stdout.trim() ? normalizePickedFolder(outcome.stdout, homeDir) : null;
		if (picked) return { ok: true, path: picked };
		if (outcome.stdout.trim()) continue; // Unusable output: try the next picker.
		if (outcome.errorCode === "ENOENT") continue;
		if (PICKER_UNAVAILABLE.test(outcome.stderr)) continue; // Picker binary ran but its toolkit/display is unusable: try next, else unavailable.
		if (outcome.code === 0) return { ok: false, cancelled: true };
		if (DISPLAY_FAILURE.test(outcome.stderr)) continue; // Picker ran, but no display: try next, else unavailable.
		return { ok: false, cancelled: true }; // Non-zero + empty output is every picker's cancel convention.
	}
	return { ok: false, unavailable: true };
}

export async function POST(_request: Request, deps: PickFolderDeps = {}) {
	return Response.json(await pickFolder(deps));
}
