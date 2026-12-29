import { defineConfig, globalIgnores } from "eslint/config";
import tsParser from "@typescript-eslint/parser";
import importPlugin from "eslint-plugin-import";

/**
 * ESLint with one job here: ENFORCE THE IMPORT LAW (the shell/core
 * architecture, docs/architecture.md). Everything else stays out of the
 * way — this is not a style linter.
 *
 *   components/**  →  "@/src/core"  (the pure core barrel) — ONLY
 *   client/**      →  "@/src/core"  (the pure core barrel) — ONLY
 *   src/core/**    →  never imports src/agent, src/server, src/store (pure
 *                    core: adapters implement core/ports.ts, never the reverse)
 *   src/agent/**   →  never imports src/server, src/store (dependencies —
 *                    the storage ports, the composition — arrive via
 *                    factories/closures from the chat-handler)
 *
 * tests/ and scripts/ are internal — unrestricted.
 */

export default defineConfig([
	globalIgnores(["node_modules/**", "data/**", "scripts/**", "dist/**"]),
	{
		files: ["**/*.{js,mjs,ts,tsx}"],
		languageOptions: {
			parser: tsParser,
			parserOptions: { ecmaVersion: "latest", sourceType: "module" },
		},
		plugins: { import: importPlugin },
		settings: {
			"import/resolver": { typescript: { alwaysTryTypes: true } },
		},
		rules: {
			"import/no-restricted-paths": [
				"error",
				{
					zones: [
						{
							target: "./components",
							// Glob `from` makes the plugin minimatch `except` against absolute
							// resolved import paths — the only form that supports wildcard
							// feature UI exceptions.
							from: ["./src/**"],
							except: [
								"**/src/core/index.ts",
								"**/src/features/client-registry.ts",
								"**/src/features/client-types.ts",
								"**/src/features/*/contract.ts",
								"**/src/features/*/test-result.ts",
								"**/src/features/*/ui",
								"**/src/features/*/ui/**",
							],
							message:
								"Browser shell imports ONLY the pure core barrel (`@/src/core`) or browser-safe feature UI/contracts (architecture: docs/architecture.md).",
						},
						{
							target: "./client",
							from: ["./src/**"],
							except: [
								"**/src/core/index.ts",
								"**/src/features/client-registry.ts",
								"**/src/features/client-types.ts",
								"**/src/features/*/contract.ts",
								"**/src/features/*/test-result.ts",
								"**/src/features/*/ui",
								"**/src/features/*/ui/**",
							],
							message:
								"Browser shell imports ONLY the pure core barrel (`@/src/core`) or browser-safe feature UI/contracts (architecture: docs/architecture.md).",
						},
						{
							target: "./src/core",
							from: ["./src/agent", "./src/server", "./src/store"],
							message:
								"Pure core never imports IO layers (agent/server/store): adapters implement core/ports.ts, and the composition root (src/server/stores.ts) passes them in (architecture: docs/architecture.md).",
						},
						{
							target: "./src/agent",
							from: ["./src/server", "./src/store"],
							message:
								"The agent layer receives its dependencies (storage ports via factories/closures) — it never imports the server layer or store adapters (architecture: docs/architecture.md).",
						},
					],
				},
			],
		},
	},
	{
		files: ["src/features/*/ui/**/*.{ts,tsx}"],
		rules: {
			"no-restricted-imports": [
				"error",
				{
					patterns: [
						{
							group: ["../store", "../store.*", "../routes", "../routes.*", "../runner", "../runner.*", "../tool", "../tool.*", "../index", "../index.*", "node:*"],
							message: "Feature UI modules must remain browser-safe and never import server/Node feature files.",
						},
					],
				},
			],
		},
	},
]);
