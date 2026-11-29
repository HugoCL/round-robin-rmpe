import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");

export const HARNESS_URL = "http://mcp-apps-harness.localhost/";

const PAGE_STYLES = `
:root { color-scheme: light; --page: #f4f4f1; --frame: #ffffff; --edge: rgba(31, 30, 29, 0.15);
  --ink: #1f1e1d; --soft: #5e5d59; --bubble: #e9e8e3; --width: 640px; }
:root[data-theme="dark"] { color-scheme: dark; --page: #1f1e1d; --frame: #262624;
  --edge: rgba(222, 220, 209, 0.15); --ink: #f5f4ef; --soft: #b7b5a9; --bubble: #33322f; }
body { margin: 0; background: var(--page); color: var(--ink);
  font: 15px/1.55 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
#chat { box-sizing: border-box; width: calc(var(--width) + 48px); margin: 0 auto; padding: 24px; }
#prompt, #reply { display: none; }
body.conversation #prompt { display: block; width: fit-content; max-width: 80%; margin: 0 0 20px auto;
  padding: 10px 16px; border-radius: 18px; background: var(--bubble); }
body.conversation #reply { display: block; margin: 0 0 12px; color: var(--soft); }
#frame { overflow: hidden; border: 1px solid var(--edge); border-radius: 12px; background: var(--frame); }
#frame iframe { display: block; width: 100%; height: 96px; border: 0; }
`;

/**
 * Builds the card exactly as the server ships it, then the host page that
 * renders it through the real `AppBridge`.
 */
export async function buildHarnessPage() {
	execFileSync("node", [path.join(root, "scripts", "build-mcp-apps.mjs")], {
		stdio: "ignore",
	});
	const bundle = await build({
		entryPoints: [path.join(here, "host.ts")],
		bundle: true,
		write: false,
		format: "iife",
		platform: "browser",
		target: "es2022",
		define: { "process.env.NODE_ENV": '"production"' },
		logLevel: "silent",
	});
	const script = bundle.outputFiles[0].text.replace(
		/<\/script/gi,
		"<\\/script",
	);
	return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>MCP Apps harness</title>
<style>${PAGE_STYLES}</style></head><body>
<div id="chat"><p id="prompt"></p><p id="reply"></p><div id="frame"></div></div>
<script>${script}</script></body></html>`;
}

/**
 * Serves the harness page and refuses every other request, so the card can
 * reach no server, Convex or Google Chat. `stray` collects what was refused.
 */
export async function openHarness(context, html) {
	const stray = [];
	await context.route("**/*", (route) => {
		const url = route.request().url();
		if (url === HARNESS_URL) {
			return route.fulfill({ contentType: "text/html", body: html });
		}
		stray.push(url);
		return route.abort();
	});
	const page = await context.newPage();
	await page.goto(HARNESS_URL);
	return { page, stray };
}
