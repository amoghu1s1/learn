import { serve } from "@hono/node-server";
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

function shutdown(signal: string) {
	console.log(`Received ${signal}, shutting down...`);
	void stopDiscordPresence().catch(() => undefined);
	server.close((err) => {
		if (err) {
			console.error("Error during shutdown:", err);
			process.exit(1);
		}
		process.exit(0);
	});
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
