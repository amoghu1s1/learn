/** Current optional learner-source preferences, wired by the server
 * composition root into the #157 policy seam. Mandatory #421 protection
 * stays in fs-shared; do NOT add a whole data/userData denial here. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getActiveAttachmentsDir } from "../../config.ts";
import {
	guardSourcePath,
	realSourcePath,
	resolvePolicy,
	type FileAccessPolicy,
} from "../agent/tools/file-access.ts";
import { readFileAccessSettings } from "../store/sqlite/index.ts";

export function expandFolder(folder: string, home: string = os.homedir()): string {
	if (folder === "~") return home;
	if (folder.startsWith("~/")) return path.join(home, folder.slice(2));
	if (!path.isAbsolute(folder)) throw new Error("Invalid file-access folder for this server filesystem");
	return path.resolve(folder);
}

/** Uploaded hybrid attachments live here and are always readable by tools
 * (read / show_image / pdf / visual) without manual allowlist friction. */
export function attachmentsDirectory(): string {
	return path.resolve(/* turbopackIgnore: true */ getActiveAttachmentsDir());
}

export function fileAccessPolicy(): FileAccessPolicy {
	const result = readFileAccessSettings();
	if (!result.ok) return { restricted: true, folders: [], error: result.error };
	const folders = result.settings.folders.map((folder) => expandFolder(folder));
	if (result.settings.restricted) {
		const attachmentsDir = attachmentsDirectory();
		if (fs.existsSync(/* turbopackIgnore: true */ attachmentsDir) && !folders.includes(attachmentsDir)) {
			folders.push(attachmentsDir);
		}
	}
	return { restricted: result.settings.restricted, folders };
}

export interface PathAccessCheck {
	readonly refId: string;
	/** True when the agent may read this path under the current policy. */
	readonly readable: boolean;
	/** True only while file-access restriction is active. */
	readonly restricted: boolean;
	/** Parent folder to grant when not readable; null when readable. */
	readonly grantFolder: string | null;
}

/** UI-facing readability check for a linked source path, evaluated with the
 *  same policy snapshot the agent tools enforce (guardSourcePath). A path
 *  that cannot be expanded/checked is reported unreadable (never silently
 *  readable) while restriction is on. */
export function checkPathAccess(
	candidate: string,
	policy: FileAccessPolicy = fileAccessPolicy(),
): PathAccessCheck {
	const refId = candidate.trim().replace(/`/g, "");
	let absolute: string | null = null;
	try {
		absolute = expandFolder(refId);
	} catch {
		absolute = null;
	}
	const grantFolderFor = (abs: string | null): string | null => {
		if (!abs) return null;
		try {
			return path.dirname(realSourcePath(abs));
		} catch {
			return path.dirname(abs);
		}
	};
	if (policy.error) return { refId, readable: false, restricted: true, grantFolder: grantFolderFor(absolute) };
	if (!policy.restricted) return { refId, readable: true, restricted: false, grantFolder: null };
	if (!absolute) return { refId, readable: false, restricted: true, grantFolder: null };
	try {
		guardSourcePath(absolute, resolvePolicy(policy));
		return { refId, readable: true, restricted: true, grantFolder: null };
	} catch {
		return { refId, readable: false, restricted: true, grantFolder: grantFolderFor(absolute) };
	}
}

/** Safe UI diagnostic, no raw JSON/file contents. A corrupt record must
 * not make the restriction toggle appear safely OFF while reads are blocked. */
export function fileAccessConfigurationError(): string | null {
	const result = readFileAccessSettings();
	return result.ok ? null : result.error;
}
