#!/usr/bin/env node
/**
 * Side-by-side headless Chromium inspection & diff harness (puppeteer-core + system Chromium).
 * Captures screenshots, console/network errors, computed typography/layout metrics,
 * and optional Learn-vs-Twig diffs across all major surfaces.
 *
 * Usage:
 *   node scripts/ui-diff-twig.mjs [--learn-url http://127.0.0.1:3042] [--twig-url http://127.0.0.1:3000] [--out /tmp/ui-diff]
 */

import fs from "node:fs";
import path from "node:path";
import puppeteer from "puppeteer-core";

function parseArgs(argv) {
	const opts = {
		learnUrl: "http://127.0.0.1:3042",
		twigUrl: null,
		outDir: "/tmp/learn-ui-diff",
		chromium: "/usr/bin/chromium",
		width: 1440,
		height: 900,
	};
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === "--learn-url" && argv[i + 1]) opts.learnUrl = argv[++i];
		else if (a === "--twig-url" && argv[i + 1]) opts.twigUrl = argv[++i];
		else if (a === "--out" && argv[i + 1]) opts.outDir = argv[++i];
		else if (a === "--chromium" && argv[i + 1]) opts.chromium = argv[++i];
	}
	return opts;
}

async function discoverRoutes(baseUrl) {
	const routes = [
		{ name: "home", path: "/" },
		{ name: "practice-new", path: "/chat/new?mode=practice" },
		{ name: "mistakes", path: "/mistakes" },
		{ name: "readings", path: "/readings" },
		{ name: "paths", path: "/paths" },
	];
	try {
		const chatsRes = await fetch(`${baseUrl}/api/chats`);
		if (chatsRes.ok) {
			const data = await chatsRes.json();
			const first = data?.chats?.[0];
			if (first?.id) routes.push({ name: "chat-latest", path: `/chat/${first.id}` });
		}
	} catch { /* ignore */ }
	try {
		const pathsRes = await fetch(`${baseUrl}/api/learning-paths`);
		if (pathsRes.ok) {
			const data = await pathsRes.json();
			const first = data?.paths?.[0];
			if (first?.id) routes.push({ name: "path-studio", path: `/paths/${first.id}` });
		}
	} catch { /* ignore */ }
	return routes;
}

async function auditSurface(browser, label, baseUrl, routes, outDir, viewport) {
	const dir = path.join(outDir, label);
	fs.mkdirSync(dir, { recursive: true });
	const results = [];

	for (const route of routes) {
		const page = await browser.newPage();
		await page.setViewport(viewport);
		const consoleErrors = [];
		const pageErrors = [];
		const failedRequests = [];

		page.on("console", (msg) => {
			if (msg.type() === "error") consoleErrors.push(msg.text());
		});
		page.on("pageerror", (err) => {
			pageErrors.push(String(err));
		});
		page.on("response", (res) => {
			if (res.status() >= 400 && !res.url().includes("favicon")) {
				failedRequests.push(`${res.status()} ${res.url()}`);
			}
		});

		const url = `${baseUrl}${route.path}`;
		const t0 = performance.now();
		await page.goto(url, { waitUntil: "networkidle2", timeout: 20000 }).catch(() => {});
		await new Promise((r) => setTimeout(r, 450));
		const loadMs = Math.round(performance.now() - t0);

		const metrics = await page.evaluate(() => {
			const cs = (el) => (el ? getComputedStyle(el) : null);
			const bodyCs = cs(document.body);
			const h1 = document.querySelector("h1, h2");
			const h1Cs = cs(h1);
			const prose = document.querySelector(".lh-prose");
			const proseCs = cs(prose);
			const glassCount = document.querySelectorAll(".lh-glass").length;
			const brokenImages = [...document.querySelectorAll("img")].filter((img) => !img.complete || img.naturalWidth === 0).length;
			const overflowX = document.documentElement.scrollWidth > window.innerWidth + 2;
			const rootStyle = getComputedStyle(document.documentElement);
			return {
				title: document.title,
				themeClass: document.documentElement.className,
				bodyFont: bodyCs?.fontFamily ?? null,
				bodySize: bodyCs?.fontSize ?? null,
				headingFont: h1Cs?.fontFamily ?? null,
				headingText: h1?.textContent?.trim().slice(0, 60) ?? null,
				proseFont: proseCs?.fontFamily ?? null,
				proseSize: proseCs?.fontSize ?? null,
				proseLineHeight: proseCs?.lineHeight ?? null,
				proseWidthVar: rootStyle.getPropertyValue("--lh-prose-width").trim(),
				glassCount,
				brokenImages,
				overflowX,
				sideAskButtons: document.querySelectorAll('[data-testid="side-ask"]').length,
			};
		});

		const shotPath = path.join(dir, `${route.name}.png`);
		await page.screenshot({ path: shotPath, fullPage: false });
		await page.close();

		results.push({
			name: route.name,
			path: route.path,
			loadMs,
			screenshot: shotPath,
			consoleErrors,
			pageErrors,
			failedRequests,
			metrics,
		});
	}
	return results;
}

function diffResults(learnResults, twigResults) {
	const twigByName = new Map(twigResults.map((r) => [r.name, r]));
	const diffs = [];
	for (const l of learnResults) {
		const t = twigByName.get(l.name);
		if (!t) continue;
		const metricDiffs = {};
		for (const key of ["bodyFont", "headingFont", "proseFont", "proseSize", "proseLineHeight", "glassCount", "overflowX"]) {
			if (l.metrics[key] !== t.metrics[key]) {
				metricDiffs[key] = { learn: l.metrics[key], twig: t.metrics[key] };
			}
		}
		if (Object.keys(metricDiffs).length > 0) {
			diffs.push({ route: l.name, metricDiffs });
		}
	}
	return diffs;
}

async function main() {
	const opts = parseArgs(process.argv.slice(2));
	fs.mkdirSync(opts.outDir, { recursive: true });
	const routes = await discoverRoutes(opts.learnUrl);

	const browser = await puppeteer.launch({
		executablePath: opts.chromium,
		headless: true,
		args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu"],
	});

	try {
		const learnResults = await auditSurface(
			browser,
			"learn",
			opts.learnUrl,
			routes,
			opts.outDir,
			{ width: opts.width, height: opts.height },
		);

		let twigResults = null;
		let diffs = null;
		if (opts.twigUrl) {
			twigResults = await auditSurface(
				browser,
				"twig",
				opts.twigUrl,
				routes,
				opts.outDir,
				{ width: opts.width, height: opts.height },
			);
			diffs = diffResults(learnResults, twigResults);
		}

		const report = { generatedAt: new Date().toISOString(), learnUrl: opts.learnUrl, twigUrl: opts.twigUrl, learnResults, twigResults, diffs };
		const reportPath = path.join(opts.outDir, "report.json");
		fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));

		console.log(`UI DIFF HARNESS (${routes.length} routes) — report: ${reportPath}`);
		for (const r of learnResults) {
			const errs = r.consoleErrors.length + r.pageErrors.length + r.failedRequests.length;
			const status = errs === 0 && !r.metrics.overflowX && r.metrics.brokenImages === 0 ? "PASS" : "WARN";
			console.log(
				`  [${status}] ${r.name.padEnd(14)} ${String(r.loadMs).padStart(4)}ms | errs=${errs} overflowX=${r.metrics.overflowX} glass=${r.metrics.glassCount} sideAsk=${r.metrics.sideAskButtons} | ${r.screenshot}`,
			);
			for (const e of [...r.consoleErrors, ...r.pageErrors, ...r.failedRequests]) {
				console.log(`         ! ${e}`);
			}
		}
		if (diffs) {
			console.log(`\nLEARN vs TWIG METRIC DIFFS (${diffs.length} routes):`);
			console.log(JSON.stringify(diffs, null, 2));
		}
	} finally {
		await browser.close();
	}
}

main().catch((err) => {
	console.error(err);
	process.exitCode = 1;
});
