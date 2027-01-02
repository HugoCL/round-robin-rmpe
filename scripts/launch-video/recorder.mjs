import { execFileSync } from "node:child_process";
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { chromium } from "@playwright/test";

/** Every video comes out this wide, whatever viewport the scenario asks for. */
const OUTPUT_WIDTH = 1728;
const OUTPUT_CAPTION_STRIP = 128;
const OUTPUT_CAPTION_FONT = 42;
const DEFAULT_VIEWPORT = { width: 864, height: 540 };
/**
 * A full-resolution frame takes ~75 ms to capture, so the session runs this
 * many times slower than the final video and every timestamp is compressed
 * back. CSS animations are slowed by the same factor to stay in sync.
 */
const SLOWDOWN = 2.5;
const FPS = 30;
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const FULL_VIEW = { x: 0, y: 0, zoom: 1 };

const easeInOut = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);

const pointerOverlay = () => {
	// Child frames get this script too; the pointer lives in the top page only.
	if (window.top !== window) return;
	const install = () => {
		if (document.getElementById("launch-video-overlay")) return;
		const root = document.createElement("div");
		root.id = "launch-video-overlay";
		root.innerHTML = `
<style>
  nextjs-portal { display: none !important; }
  #launch-video-cursor { position: fixed; left: 0; top: 0; z-index: 2147483647;
    pointer-events: none; width: 22px; height: 22px; }
  #launch-video-ripple { position: fixed; left: 0; top: 0; z-index: 2147483646;
    pointer-events: none; width: 34px; height: 34px; margin: -17px 0 0 -17px;
    border-radius: 9999px; background: oklch(0.52 0.19 258 / 0.28); opacity: 0; }
  #launch-video-ripple.on { animation: launch-video-ripple 420ms cubic-bezier(0.22, 1, 0.36, 1); }
  @keyframes launch-video-ripple {
    from { opacity: 1; transform: translate(var(--x), var(--y)) scale(0.4); }
    to { opacity: 0; transform: translate(var(--x), var(--y)) scale(1.25); } }
</style>
<div id="launch-video-ripple"></div>
<svg id="launch-video-cursor" viewBox="0 0 22 22" fill="none"><path d="M4 2.5v15.2l4.1-3.6 2.7 6 2.6-1.1-2.7-6 5.4-.4L4 2.5Z" fill="#111827" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg>`;
		document.documentElement.appendChild(root);
		const cursor = root.querySelector("#launch-video-cursor");
		const ripple = root.querySelector("#launch-video-ripple");
		let x = 0;
		let y = 0;
		const move = (toX, toY) => {
			x = toX;
			y = toY;
			cursor.style.transform = `translate(${x - 4}px, ${y - 2}px)`;
		};
		const press = () => {
			ripple.style.setProperty("--x", `${x}px`);
			ripple.style.setProperty("--y", `${y}px`);
			ripple.classList.remove("on");
			void ripple.offsetWidth;
			ripple.classList.add("on");
		};
		// Events over an iframe never reach this page, so a recorder that
		// drives the pointer itself moves it through these.
		window.__launchVideoPointer = { move, press };
		// A native drag fires `dragover` in place of `mousemove`.
		for (const type of ["mousemove", "dragover"]) {
			window.addEventListener(
				type,
				(event) => move(event.clientX, event.clientY),
				true,
			);
		}
		window.addEventListener("mousedown", press, true);
	};
	if (document.readyState === "loading") {
		document.addEventListener("DOMContentLoaded", install);
	} else {
		install();
	}
};

const LOCAL_BACKEND_STATE = ".convex/local/default/config.json";

/**
 * Launch videos show seeded demo teams only, and recording one writes to the
 * backend. The backend comes from the state `convex dev` keeps for this
 * checkout's local deployment, never from the environment, where a deploy key
 * or a cloud URL would point the same commands somewhere else.
 */
function localBackend() {
	let state;
	try {
		state = JSON.parse(readFileSync(LOCAL_BACKEND_STATE, "utf8"));
	} catch {
		throw new Error(
			`No local Convex backend in ${LOCAL_BACKEND_STATE}. See AGENTS.md.`,
		);
	}
	return {
		url: `http://127.0.0.1:${state.ports.cloud}`,
		adminKey: state.adminKey,
	};
}

/**
 * `--url` with `--admin-key` makes the CLI skip every deployment variable.
 * The team switcher lists every team in the backend, so one that holds
 * anything besides the teams just seeded would put its names in the video.
 */
async function seedDemoTeams(backend) {
	const seeded = JSON.parse(
		execFileSync(
			"pnpm",
			[
				"exec",
				"convex",
				"run",
				"seed:seed",
				"{}",
				"--url",
				backend.url,
				"--admin-key",
				backend.adminKey,
			],
			{ encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
		),
	).map((team) => team.slug);
	const response = await fetch(`${backend.url}/api/query`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({
			path: "queries:getTeams",
			args: {},
			format: "json",
		}),
	});
	const { value: teams } = await response.json();
	const others = teams
		.map((team) => team.slug)
		.filter((slug) => !seeded.includes(slug));
	if (others.length > 0) {
		throw new Error(
			`The local Convex backend also holds ${others.join(", ")}. Record against one that holds only the seeded demo teams.`,
		);
	}
}

/**
 * The app runs as its own process with its own Convex URL, so the recording
 * browser gets no route to any backend other than the seeded local one.
 */
async function allowOnlyLocalBackend(context, { baseUrl, backend }) {
	const app = new URL(baseUrl);
	const convex = new URL(backend.url);
	const refuse = (url) => {
		console.error(
			`The app at ${baseUrl} reached ${url}, not the local Convex backend at ${backend.url}. Start it with the .env.local that \`convex dev\` wrote.`,
		);
		process.exit(1);
	};
	await context.routeWebSocket(
		(url) =>
			url.host !== app.host &&
			!(LOOPBACK_HOSTS.has(url.hostname) && url.port === convex.port),
		(socket) => refuse(socket.url()),
	);
	await context.route(
		(url) => /\.convex\.(cloud|site)$/.test(url.hostname),
		(route) => refuse(route.request().url()),
	);
}

/**
 * The sign-in page makes no Convex call on the server, so the socket its
 * client opens shows which backend the app process uses before any page that
 * reads or writes through it.
 */
async function assertAppUsesBackend(page, { baseUrl, backend }) {
	const { port } = new URL(backend.url);
	const socket = page.waitForEvent(
		"websocket",
		(candidate) => new URL(candidate.url()).port === port,
	);
	await page.goto(`${baseUrl}/es/sign-in`);
	await socket.catch(() => {
		throw new Error(
			`The app at ${baseUrl} never connected to the local Convex backend at ${backend.url}.`,
		);
	});
}

/** Signs in the Clerk test user without the hosted sign-in form. */
async function signIn(page, baseUrl) {
	const email = process.env.LAUNCH_VIDEO_EMAIL ?? "";
	if (!email.includes("+clerk_test@")) {
		throw new Error(
			"Set LAUNCH_VIDEO_EMAIL to a Clerk test user (a +clerk_test address). Its profile name appears in the video.",
		);
	}
	const clerk = async (path, init) => {
		const response = await fetch(`https://api.clerk.com/v1${path}`, {
			...init,
			headers: {
				Authorization: `Bearer ${process.env.CLERK_SECRET_KEY}`,
				"Content-Type": "application/json",
			},
		});
		if (!response.ok) {
			throw new Error(`Clerk ${path} answered ${response.status}`);
		}
		return response.json();
	};
	const users = await clerk(
		`/users?email_address=${encodeURIComponent(email)}`,
	);
	const user = users.length === 1 ? users[0] : undefined;
	const primaryEmail = user?.email_addresses.find(
		(address) => address.id === user.primary_email_address_id,
	)?.email_address;
	if (primaryEmail !== email) {
		throw new Error(
			`Expected one Clerk user whose primary email is ${email}, got ${users.length}`,
		);
	}
	const { token } = await clerk("/sign_in_tokens", {
		method: "POST",
		body: JSON.stringify({ user_id: user.id, expires_in_seconds: 120 }),
	});
	await page.goto(`${baseUrl}/es/sign-in?__clerk_ticket=${token}`);
	await page.waitForURL((url) => !url.pathname.includes("sign-in"));
}

/**
 * Records `scenario` into an MP4 with burned-in captions and a poster frame.
 *
 * Seeds the demo teams and signs in the test user first. `prepare` then runs
 * off camera in the same context. `scenario` gets `clickOn(locator)` to move
 * the visible pointer and click, `dragTo(source, target)` to drag one element
 * onto the top of another, `caption(text)` to change the line under the
 * app, `zoomOn(locator)` to ease the camera in on what matters (no locator
 * eases back to the full view), and `wait(ms)` in video time.
 */
export async function recordLaunchVideo({ prepare, ...options }) {
	const baseUrl = `http://localhost:${process.env.E2E_PORT ?? "3000"}`;
	const backend = localBackend();
	await seedDemoTeams(backend);
	await recordVideo({
		...options,
		open: async (context) => {
			await allowOnlyLocalBackend(context, { baseUrl, backend });
			const page = await context.newPage();
			await assertAppUsesBackend(page, { baseUrl, backend });
			await signIn(page, baseUrl);
			await prepare({ page, baseUrl });
			return { page, baseUrl };
		},
	});
}

/**
 * The camera, pointer, captions and encoding of `recordLaunchVideo`, for a
 * page that is not the app. `open(context)` returns `{ page, baseUrl }`
 * ready to record. Set `drivePointer` when the scenario clicks inside an
 * iframe, whose events never reach the pointer overlay.
 */
export async function recordVideo({
	output,
	posterAtSeconds,
	// A layout that only shows on a wide screen needs a wider viewport; the
	// frame is scaled so the video keeps its size.
	viewport: VIEWPORT = DEFAULT_VIEWPORT,
	open,
	scenario,
	drivePointer = false,
}) {
	const SCALE = OUTPUT_WIDTH / VIEWPORT.width;
	const CAPTION_STRIP = OUTPUT_CAPTION_STRIP / SCALE;

	const workDir = mkdtempSync(join(tmpdir(), "launch-video-"));
	// The new headless mode: the old one (the default) paints a white frame
	// when a view transition starts at the end of a drag.
	const browser = await chromium.launch({ channel: "chromium" });
	const context = await browser.newContext({
		viewport: VIEWPORT,
		deviceScaleFactor: SCALE,
	});
	const { page, baseUrl } = await open(context);
	await context.addInitScript(pointerOverlay);
	if (drivePointer) await page.evaluate(pointerOverlay);
	const drawPointer = (method, ...args) =>
		drivePointer
			? page.evaluate(
					({ method, args }) => window.__launchVideoPointer?.[method](...args),
					{ method, args },
				)
			: undefined;

	const now = () => Date.now() / 1000 / SLOWDOWN;
	const wait = (ms) => page.waitForTimeout(ms * SLOWDOWN);

	const captions = [];
	const caption = (text) => {
		const at = now();
		const last = captions.at(-1);
		if (last && last.end === undefined) last.end = at;
		if (text) captions.push({ text, start: at });
	};

	let pointer = { x: VIEWPORT.width / 2, y: VIEWPORT.height / 2 };
	const glideTo = async (target, travelMs) => {
		const steps = Math.round((travelMs * SLOWDOWN) / 16);
		for (let step = 1; step <= steps; step++) {
			const eased = easeInOut(step / steps);
			const x = pointer.x + (target.x - pointer.x) * eased;
			const y = pointer.y + (target.y - pointer.y) * eased;
			await page.mouse.move(x, y);
			await drawPointer("move", x, y);
			await page.waitForTimeout(14);
		}
		pointer = target;
	};
	const clickOn = async (locator, travelMs = 650) => {
		await locator.waitFor();
		const box = await locator.boundingBox();
		await glideTo(
			{ x: box.x + box.width / 2, y: box.y + box.height / 2 },
			travelMs,
		);
		await wait(260);
		await drawPointer("press");
		// In testing, a click into an iframe was lost while clipped captures
		// kept running, and landed once they paused for 100 ms around it.
		if (drivePointer) {
			captureHeld = true;
			await frameInFlight;
			await page.waitForTimeout(100);
		}
		await page.mouse.down();
		await wait(80);
		await page.mouse.up();
		captureHeld = false;
	};
	/** Picks `source` up by its top-left corner and drops it on the top edge of `target`. */
	const dragTo = async (source, target, travelMs = 1100) => {
		await source.waitFor();
		const from = await source.boundingBox();
		await glideTo({ x: from.x + 72, y: from.y + 20 }, 650);
		await wait(260);
		await page.mouse.down();
		// The browser starts a drag only once the pointer has moved a little.
		await glideTo({ x: pointer.x + 12, y: pointer.y + 8 }, 120);
		const onto = await target.boundingBox();
		await glideTo({ x: onto.x + onto.width / 2, y: onto.y + 10 }, travelMs);
		await glideTo({ x: pointer.x + 3, y: pointer.y + 2 }, 80);
		await wait(450);
		await page.mouse.up();
	};

	// A zoomed frame is a smaller clip captured at a higher scale, so it comes
	// out at the same size as a full one and just as sharp.
	let cameraMove = { from: FULL_VIEW, to: FULL_VIEW, at: 0, seconds: 1 };
	const cameraAt = (at) => {
		const { from, to } = cameraMove;
		const progress = (at - cameraMove.at) / cameraMove.seconds;
		const eased = easeInOut(Math.min(Math.max(progress, 0), 1));
		const mix = (key) => from[key] + (to[key] - from[key]) * eased;
		return { x: mix("x"), y: mix("y"), zoom: mix("zoom") };
	};
	const zoomOn = async (locator, zoom = 1.35, travelMs = 900) => {
		let to = FULL_VIEW;
		if (locator) {
			const box = await locator.boundingBox();
			const corner = (center, size) =>
				Math.min(Math.max(center - size / zoom / 2, 0), size - size / zoom);
			to = {
				zoom,
				x: corner(box.x + box.width / 2, VIEWPORT.width),
				y: corner(box.y + box.height / 2, VIEWPORT.height),
			};
		}
		const at = now();
		cameraMove = { from: cameraAt(at), to, at, seconds: travelMs / 1000 };
	};

	const frames = [];
	let capturing = false;
	let captureLoop;
	let captureHeld = false;
	let frameInFlight = Promise.resolve();
	const startCapture = async () => {
		await page.mouse.move(pointer.x, pointer.y);
		await drawPointer("move", pointer.x, pointer.y);
		const cdp = await context.newCDPSession(page);
		await cdp.send("Animation.enable");
		await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 / SLOWDOWN });
		capturing = true;
		captureLoop = (async () => {
			while (capturing) {
				if (captureHeld) {
					await page.waitForTimeout(10);
					continue;
				}
				const at = now();
				const view = cameraAt(at);
				frameInFlight = cdp.send("Page.captureScreenshot", {
					format: "jpeg",
					quality: 92,
					optimizeForSpeed: true,
					clip: {
						x: view.x,
						y: view.y,
						width: VIEWPORT.width / view.zoom,
						height: VIEWPORT.height / view.zoom,
						scale: SCALE * view.zoom,
					},
				});
				const { data } = await frameInFlight;
				const file = join(workDir, `frame-${frames.length}.jpg`);
				writeFileSync(file, Buffer.from(data, "base64"));
				frames.push({ file, at });
			}
		})();
	};

	await scenario({
		page,
		baseUrl,
		clickOn,
		dragTo,
		zoomOn,
		caption,
		wait,
		startCapture,
	});
	caption("");
	capturing = false;
	await captureLoop;
	const endedAt = now();

	const fontFamily = await page.evaluate(
		() =>
			getComputedStyle(document.querySelector("h1") ?? document.body)
				.fontFamily,
	);
	const captionFiles = [];
	for (const [index, { text }] of captions.entries()) {
		await page.evaluate(
			({ text, fontFamily, height, fontSize }) => {
				document.getElementById("launch-video-caption")?.remove();
				const strip = document.createElement("div");
				strip.id = "launch-video-caption";
				strip.textContent = text;
				// A popover, so it paints above any dialog the scenario left open.
				strip.popover = "manual";
				strip.style.cssText = `position:fixed;inset:0 auto auto 0;margin:0;border:0;padding:0;width:100vw;height:${height}px;z-index:2147483647;display:flex;align-items:center;justify-content:center;background:oklch(0.19 0.02 258);color:oklch(0.985 0.004 258);font:600 ${fontSize}px/1 ${fontFamily};letter-spacing:-0.02em;`;
				document.documentElement.appendChild(strip);
				strip.showPopover();
			},
			{
				text,
				fontFamily,
				height: CAPTION_STRIP,
				fontSize: OUTPUT_CAPTION_FONT / SCALE,
			},
		);
		const file = join(workDir, `caption-${index}.png`);
		await page.locator("#launch-video-caption").screenshot({ path: file });
		captionFiles.push(file);
	}
	await browser.close();

	const startedAt = frames[0].at;
	const total = endedAt - startedAt;
	const concat = ["ffconcat version 1.0"];
	frames.forEach((frame, index) => {
		const next = frames[index + 1]?.at ?? endedAt;
		concat.push(
			`file '${frame.file}'`,
			`duration ${Math.max(next - frame.at, 0.001).toFixed(4)}`,
		);
	});
	concat.push(`file '${frames.at(-1).file}'`);
	const concatFile = join(workDir, "frames.ffconcat");
	writeFileSync(concatFile, concat.join("\n"));

	const width = OUTPUT_WIDTH;
	const height = Math.round(VIEWPORT.height * SCALE);
	// Frames differ in size by a pixel or two during a camera move. Without
	// `-reinit_filter 0` ffmpeg rebuilds the filter graph on each change and
	// drops the frames of the move.
	const inputs = [
		"-reinit_filter",
		"0",
		"-f",
		"concat",
		"-safe",
		"0",
		"-i",
		concatFile,
	];
	const filters = [
		`[0:v]scale=${width}:${height}:in_range=full:out_range=tv,setsar=1,fps=${FPS},pad=${width}:${height + OUTPUT_CAPTION_STRIP}:0:0:color=0x14161f[v0]`,
	];
	captions.forEach((item, index) => {
		const start = (item.start - startedAt).toFixed(2);
		const end = ((item.end ?? endedAt) - startedAt).toFixed(2);
		inputs.push(
			"-loop",
			"1",
			"-framerate",
			String(FPS),
			"-t",
			total.toFixed(2),
			"-i",
			captionFiles[index],
		);
		filters.push(
			`[${index + 1}:v]format=rgba,fade=t=in:st=${start}:d=0.3:alpha=1,fade=t=out:st=${(end - 0.3).toFixed(2)}:d=0.3:alpha=1[c${index}]`,
			`[v${index}][c${index}]overlay=0:${height}:enable='between(t,${start},${end})'[v${index + 1}]`,
		);
	});

	mkdirSync(dirname(output), { recursive: true });
	const ffmpeg = (args) =>
		execFileSync("ffmpeg", ["-y", "-v", "error", ...args], {
			stdio: "inherit",
		});
	ffmpeg([
		...inputs,
		"-filter_complex",
		filters.join(";"),
		"-map",
		`[v${captions.length}]`,
		"-t",
		total.toFixed(2),
		"-c:v",
		"libx264",
		"-crf",
		"26",
		"-preset",
		"slow",
		"-pix_fmt",
		"yuv420p",
		"-movflags",
		"+faststart",
		"-an",
		output,
	]);
	ffmpeg([
		"-ss",
		String(posterAtSeconds),
		"-i",
		output,
		"-frames:v",
		"1",
		"-vf",
		`scale=${width / 2}:-2`,
		"-q:v",
		"4",
		output.replace(/\.mp4$/, ".jpg"),
	]);
	rmSync(workDir, { recursive: true, force: true });
	console.log(`${output} (${total.toFixed(1)} s, ${frames.length} frames)`);
}
