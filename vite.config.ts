import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
	plugins: [react(), tailwindcss()],
	resolve: {
		alias: {
			"@": path.resolve(rootDir, "."),
		},
	},
	build: {
		outDir: "dist/client",
	},
	publicDir: "public",
	server: {
		host: "localhost",
		port: 3000,
		proxy: {
			"/api": {
				target: "http://127.0.0.1:3001",
				changeOrigin: false,
			},
		},
	},
});
