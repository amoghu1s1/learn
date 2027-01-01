import { setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";
import { serve } from "@hono/node-server";

// Node's 250 ms per-address default abandons slow IPv4 connects on DNS64 networks with no IPv6 route.
setDefaultAutoSelectFamilyAttemptTimeout(2000);
import { createHonoApp } from "./app.ts";
import { startDiscordPresence, stopDiscordPresence } from "../../features/discord-presence/index.ts";

const hostname = process.env.HOST ?? "localhost";
const port = Number(process.env.PORT ?? (process.env.NODE_ENV === "production" ? 3000 : 3001));

const app = createHonoApp();

const server = serve(
	{
		fetch: app.fetch,
		hostname,
		port,
	},
	(info) => {
		console.log(`LearnHarness server listening on http://${hostname}:${info.port}`);
	},
);

void startDiscordPresence().catch((err) => {
	console.error("Discord Rich Presence failed to start:", err);
});

let shuttingDown = false;

function shutdown(signal: string) {
	if (shuttingDown) return;
	shuttingDown = true;
	console.log(`Received ${signal}, shutting down...`);
	void stopDiscordPresence().catch(() => undefined);

	// Hard fallback: never hang on shutdown (e.g. SSE connections held open).
	const hardTimer = setTimeout(() => process.exit(0), 1500);
	hardTimer.unref();

	server.close((err) => {
		if (err) {
			console.error("Error during shutdown:", err);
			process.exit(1);
		}
		process.exit(0);
	});
	// Stop accepting idle keep-alive sockets immediately, then force-close
	// any remaining (SSE) sockets after a tiny grace so close() can finish.
	// (serve()'s ServerType union lacks these http.Server methods in types.)
	const closable = server as unknown as {
		closeIdleConnections?: () => void;
		closeAllConnections?: () => void;
	};
	closable.closeIdleConnections?.();
	const forceTimer = setTimeout(() => {
		try {
			closable.closeAllConnections?.();
		} catch {
			// ignore — hard fallback above still exits
		}
	}, 150);
	forceTimer.unref();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
