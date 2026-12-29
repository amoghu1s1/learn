import { spawn } from "node:child_process";

const children = [
	spawn("npx", ["tsx", "watch", "src/server/http/entry.ts"], {
		stdio: "inherit",
		env: { ...process.env, PORT: process.env.PORT ?? "3001" },
	}),
	spawn("npx", ["vite"], {
		stdio: "inherit",
		env: { ...process.env },
	}),
];

let exiting = false;

function stopAll(code = 0) {
	if (exiting) return;
	exiting = true;
	for (const child of children) {
		if (child.exitCode === null && !child.killed) {
			child.kill("SIGTERM");
		}
	}
	process.exit(code);
}

for (const child of children) {
	child.on("exit", (code) => {
		if (!exiting) {
			stopAll(code ?? 0);
		}
	});
	child.on("error", (err) => {
		console.error("Failed to start child process:", err);
		stopAll(1);
	});
}

process.on("SIGINT", () => stopAll(0));
process.on("SIGTERM", () => stopAll(0));
process.on("exit", () => {
	for (const child of children) {
		if (child.exitCode === null && !child.killed) {
			child.kill("SIGTERM");
		}
	}
});
