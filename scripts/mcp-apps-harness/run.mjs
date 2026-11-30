import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";
import { EXPECTED_ASSIGN_ARGS, PR_URL } from "./fixtures.ts";
import { buildHarnessPage, openHarness } from "./harness.mjs";

const shotsArg = process.argv.indexOf("--shots");
const shotsDir =
	shotsArg > 0
		? path.resolve(process.argv[shotsArg + 1])
		: path.join(tmpdir(), "mcp-apps-harness");
mkdirSync(shotsDir, { recursive: true });

const startedAt = Date.now();
const html = await buildHarnessPage();
const browser = await chromium.launch();
const context = await browser.newContext({
	viewport: { width: 720, height: 900 },
	deviceScaleFactor: 2,
});
const { page, stray } = await openHarness(context, html);
const consoleErrors = [];
page.on("console", (message) => {
	if (message.type() === "error") consoleErrors.push(message.text());
});
page.on("pageerror", (error) => consoleErrors.push(error.message));

const card = page.frameLocator("#frame iframe");
const button = card.locator("button.primary");

async function cardFrame() {
	return (await page.$("#frame iframe")).contentFrame();
}

async function mount(options, width = 640) {
	await page.evaluate((value) => {
		document.documentElement.style.setProperty("--width", `${value}px`);
	}, width);
	await page.evaluate((value) => window.harness.mount(value), {
		hostStyles: true,
		...options,
	});
}

const requests = () => page.evaluate(() => structuredClone(window.harness.log));
const respond = (response, index = 0) =>
	page.evaluate(
		([value, at]) => window.harness.respond(value, at),
		[response, index],
	);

/** Waits until the host has applied the card's last reported height. */
async function settle() {
	const frame = await cardFrame();
	let last = -1;
	for (let attempt = 0; attempt < 40; attempt++) {
		const inner = await frame.evaluate(() =>
			Math.ceil(document.documentElement.getBoundingClientRect().height),
		);
		const outer = await page.evaluate(
			() => document.querySelector("#frame iframe").clientHeight,
		);
		if (Math.abs(inner - outer) <= 1 && outer === last) return;
		last = outer;
		await page.waitForTimeout(25);
	}
	throw new Error("The iframe never took the card's height");
}

/**
 * WCAG contrast of every text element in the card against what is under it,
 * down to the host frame's own background.
 */
function measureContrast(hostBackground) {
	const canvas = document.createElement("canvas");
	canvas.width = 1;
	canvas.height = 1;
	const ink = canvas.getContext("2d", { willReadFrequently: true });
	const rgba = (color) => {
		ink.clearRect(0, 0, 1, 1);
		ink.fillStyle = color;
		ink.fillRect(0, 0, 1, 1);
		const [r, g, b, a] = ink.getImageData(0, 0, 1, 1).data;
		return [r, g, b, a / 255];
	};
	const over = (top, base) =>
		top
			.slice(0, 3)
			.map((channel, index) => channel * top[3] + base[index] * (1 - top[3]));
	const luminance = (rgb) => {
		const [r, g, b] = rgb.map((channel) => {
			const c = channel / 255;
			return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
		});
		return 0.2126 * r + 0.7152 * g + 0.0722 * b;
	};
	const backgroundOf = (element) => {
		const chain = [];
		for (let node = element; node; node = node.parentElement)
			chain.unshift(node);
		let base = rgba(hostBackground).slice(0, 3);
		for (const node of chain) {
			const color = rgba(getComputedStyle(node).backgroundColor);
			if (color[3] > 0) base = over(color, base);
		}
		return base;
	};
	const failures = [];
	for (const element of document.querySelectorAll("#root *")) {
		const ownText = [...element.childNodes].some(
			(node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim(),
		);
		if (!ownText) continue;
		const style = getComputedStyle(element);
		const size = Number.parseFloat(style.fontSize);
		const bold = Number(style.fontWeight) >= 600;
		const needed = size >= 24 || (bold && size >= 18.66) ? 3 : 4.5;
		const background = backgroundOf(element);
		const text = over(rgba(style.color), background);
		const [light, dark] = [luminance(text), luminance(background)].sort(
			(a, b) => b - a,
		);
		const ratio = (light + 0.05) / (dark + 0.05);
		if (ratio < needed) {
			failures.push(
				`${element.className || element.tagName} "${element.textContent.trim().slice(0, 30)}" ${ratio.toFixed(2)} < ${needed}`,
			);
		}
	}
	return failures;
}

async function assertLayout(label) {
	const frame = await cardFrame();
	const overflow = await frame.evaluate(
		() =>
			document.documentElement.scrollWidth -
			document.documentElement.clientWidth,
	);
	assert.equal(overflow, 0, `${label}: scrolls sideways by ${overflow}px`);
	const hostBackground = await page
		.locator("#frame")
		.evaluate((node) => getComputedStyle(node).backgroundColor);
	const contrast = await frame.evaluate(measureContrast, hostBackground);
	assert.deepEqual(contrast, [], `${label}: low contrast`);
}

const clickAssign = () => button.click();
const control = (name) => card.locator(`[data-focus="${name}"]`);
const CONTEXT_LINK = "https://demo.example/tickets/42";

const STATES = {
	loading: {
		call: "preview",
		stopAt: "input",
		ready: '[data-state="waiting"]',
	},
	preview: { call: "preview", ready: "button.primary" },
	"cross-team": { call: "crossTeam", ready: "button.primary" },
	duplicate: { call: "duplicate", ready: "button.primary" },
	"nothing-assignable": {
		call: "nothingAssignable",
		ready: ".quiet-state",
	},
	"in-flight": {
		call: "preview",
		ready: "button.primary",
		act: clickAssign,
		after: 'button.primary[aria-disabled="true"]',
	},
	assigned: {
		call: "preview",
		ready: "button.primary",
		act: async () => {
			await clickAssign();
			await respond("assigned");
		},
		after: '[data-state="assigned"]',
	},
	"assigned-cross-team": {
		call: "crossTeam",
		ready: "button.primary",
		act: async () => {
			await clickAssign();
			await respond("assignedCrossTeam");
		},
		after: '[data-state="assigned"]',
	},
	"error-after-click": {
		call: "preview",
		ready: "button.primary",
		act: async () => {
			await clickAssign();
			await respond({ throw: "Request timed out" });
		},
		after: ".notice-danger",
	},
	cancelled: {
		call: "preview",
		stopAt: "cancel",
		ready: '[data-state="cancelled"]',
	},
	options: {
		call: "preview",
		ready: "button.primary",
		act: async () => {
			await control("urgent").click();
			await control("open-teams").click();
			await respond("context");
			await control("team:demo-plataforma").waitFor();
			await control("open-context").click();
			await card.locator("#context-url").fill(CONTEXT_LINK);
			await card.locator("#context-url").blur();
		},
		after: '[data-focus="team:demo-datos"]',
	},
	refreshing: {
		call: "preview",
		ready: "button.primary",
		act: () => control("more").click(),
		after: '.result[aria-busy="true"]',
	},
	"two-reviewers": {
		call: "preview",
		ready: "button.primary",
		act: async () => {
			await control("more").click();
			await respond("previewTwo");
		},
		after: 'button.primary:not([aria-disabled="true"])',
	},
	team: { call: "team", ready: ".roster" },
};

const LOCALES = { es: "es-CL", en: "en-US" };
const THEMES = ["light", "dark"];
const SHOT_WIDTHS = [360, 640];

const shots = [];
for (const [state, spec] of Object.entries(STATES)) {
	for (const [lang, locale] of Object.entries(LOCALES)) {
		for (const theme of THEMES) {
			for (const width of [320, ...SHOT_WIDTHS]) {
				const label = `${state} ${lang} ${theme} ${width}`;
				await mount(
					{ call: spec.call, stopAt: spec.stopAt, theme, locale },
					width,
				);
				await card.locator(spec.ready).waitFor();
				if (spec.act) {
					await spec.act();
					await card.locator(spec.after).waitFor();
				}
				await settle();
				await assertLayout(label);
				if (!SHOT_WIDTHS.includes(width)) continue;
				const file = path.join(
					shotsDir,
					`${state}-${lang}-${theme}-${width}.png`,
				);
				await page
					.locator("#frame")
					.screenshot({ path: file, animations: "disabled" });
				shots.push({ state, lang, theme, width, file });
			}
		}
	}
}

const EXTRA_STATES = {
	"loading-assign": {
		call: "assignedByModel",
		stopAt: "input",
		ready: '[data-state="waiting"]',
		text: "Asignando…",
	},
	"assigned-by-model": {
		call: "assignedByModel",
		ready: '[data-state="assigned"]',
		text: "Asignado a",
	},
	"preview-error": {
		call: "previewError",
		ready: '[data-state="error"]',
		text: "No pudimos preparar la asignación",
	},
	"no-pr-url": {
		call: "noPrUrl",
		ready: "button.primary",
		text: "Sin la URL del PR no avisamos en Google Chat.",
	},
	partial: {
		call: "partial",
		ready: ".failed",
		text: "Esa persona no está disponible.",
	},
	unrecognized: {
		call: "unrecognized",
		ready: '[data-state="unrecognized"]',
		text: "No pudimos leer la respuesta de La Lista.",
	},
	"loading-team": {
		call: "team",
		stopAt: "input",
		ready: '[data-state="waiting"]',
		text: "Cargando tu equipo…",
	},
	"several-teams": {
		call: "severalTeams",
		ready: '[data-state="team"]',
		text: "Tienes varios equipos",
	},
};

for (const [state, spec] of Object.entries(EXTRA_STATES)) {
	for (const [lang, theme, width] of [
		["es", "light", 360],
		["es", "dark", 640],
	]) {
		await mount(
			{
				call: spec.call,
				stopAt: spec.stopAt,
				theme,
				locale: LOCALES[lang],
			},
			width,
		);
		await card.locator(spec.ready).waitFor();
		assert.ok(
			(await card.locator("#root").textContent()).includes(spec.text),
			`${state} says "${spec.text}"`,
		);
		await settle();
		await assertLayout(`${state} ${lang} ${theme} ${width}`);
		const file = path.join(shotsDir, `${state}-${lang}-${theme}-${width}.png`);
		await page
			.locator("#frame")
			.screenshot({ path: file, animations: "disabled" });
		shots.push({ state: "extra", lang: state, theme, width, file });
	}
	const noAction = [
		"loading-assign",
		"assigned-by-model",
		"preview-error",
		"unrecognized",
		"loading-team",
		"several-teams",
	];
	if (noAction.includes(state)) {
		assert.equal(await button.count(), 0, `${state} offers no action`);
	}
	if (state === "assigned-by-model") {
		await page.waitForTimeout(100);
		assert.deepEqual(
			await requests(),
			[],
			"an assignment the model made itself sends nothing back",
		);
	}
}

for (const theme of THEMES) {
	await mount({ call: "preview", theme, locale: "es-CL" }, 360);
	await card.locator(".pr").focus();
	await page.keyboard.press("Tab");
	assert.equal(
		await control("urgent").evaluate(
			(node) => getComputedStyle(node).outlineStyle,
		),
		"solid",
		"the focused option shows a focus ring",
	);
	await control("open-context").focus();
	await page.keyboard.press("Tab");
	const outline = await button.evaluate(
		(node) => getComputedStyle(node).outlineStyle,
	);
	assert.equal(outline, "solid", "the focused action shows a focus ring");
	await settle();
	await page
		.locator("#frame")
		.screenshot({ path: path.join(shotsDir, `focus-es-${theme}-360.png`) });

	await mount(
		{ call: "crossTeam", theme, locale: "es-CL", hostStyles: false },
		360,
	);
	await button.waitFor();
	await settle();
	await assertLayout(`no host styles ${theme}`);
	await page.locator("#frame").screenshot({
		path: path.join(shotsDir, `no-host-styles-es-${theme}-360.png`),
	});
}

await mount({ call: "preview", theme: "light", locale: "es-CL" });
await button.waitFor();
assert.equal(
	await card.locator(".label").textContent(),
	"Asignar y avisar en Chat",
);
await card.locator("a.pr").click();
await button.dblclick();
await card.locator('[aria-disabled="true"]').waitFor();
await button.click({ force: true });
await page.waitForTimeout(100);
let log = await requests();
assert.deepEqual(log, [
	{ method: "ui/open-link", params: { url: PR_URL } },
	{
		method: "tools/call",
		params: { name: "la_lista_assign_pr", arguments: EXPECTED_ASSIGN_ARGS },
	},
]);
await respond("assigned");
await card.locator('[data-state="assigned"]').waitFor();
await page.waitForFunction(() => window.harness.log.length === 3);
log = await requests();
assert.equal(log[2].method, "ui/update-model-context");
assert.match(
	log[2].params.content[0].text,
	/assigned https:\/\/github\.com\/demo-org\/checkout\/pull\/482 .* Catalina Reyes .* Do not call la_lista_assign_pr again/,
);
assert.equal(
	await card.locator('[role="status"]').textContent(),
	"Asignado a Catalina Reyes.",
);
await page.evaluate(() => window.harness.sendResult("preview"));
await page.waitForTimeout(100);
assert.equal(
	await button.count(),
	0,
	"a re-sent preview brings no button back",
);

await mount({ call: "duplicate", theme: "light", locale: "es-CL" });
await button.waitFor();
assert.equal(
	await card.locator(".label").textContent(),
	"Asignar de todos modos y avisar en Chat",
);
assert.match(
	await card.locator(".notice-warn").textContent(),
	/^Este PR ya fue asignado a Martina Lagos ayer a las /,
);
await button.click();
await page.waitForFunction(() => window.harness.log.length === 1);
log = await requests();
assert.equal(log[0].params.arguments.forceDuplicate, true);

for (const [locale, text] of [
	[
		"es-CL",
		"No sabemos si se asignó. Revisa La Lista antes de intentarlo de nuevo.",
	],
	[
		"en-US",
		"We couldn't confirm the assignment. Check La Lista before trying again.",
	],
]) {
	await mount({ call: "preview", theme: "light", locale });
	await button.focus();
	await button.click();
	await respond({ throw: "Request timed out" });
	await card.locator(".notice-danger").waitFor();
	assert.equal(await card.locator(".notice-danger").textContent(), text);
	assert.equal(await button.count(), 0, "a thrown click offers no button");
	assert.ok(
		await card
			.locator('[data-focus="lead"]')
			.evaluate((node) => node === document.activeElement),
		"focus moves to the lead when the action goes away",
	);
	await page.evaluate(() => window.harness.sendResult("preview"));
	await page.waitForTimeout(100);
	assert.equal(
		await button.count(),
		0,
		"a re-sent preview brings no button back",
	);
	log = await requests();
	assert.deepEqual(
		log.map((entry) => entry.method),
		["tools/call", "ui/update-model-context"],
		"a click with an unknown outcome calls once",
	);
	assert.match(
		log[1].params.content[0].text,
		/may or may not be assigned\. Ask the user to check La Lista/,
		"the model learns the outcome is unknown",
	);
}

await mount({ call: "preview", theme: "light", locale: "es-CL" });
await button.click();
await respond("blocked");
await card.locator(".notice-danger").waitFor();
assert.equal(await button.count(), 0, "a blocked assignment offers no button");
assert.match(
	await card.locator(".notice-danger").textContent(),
	/^No pudimos asignar el PR\. La vista previa cambió/,
);
log = await requests();
assert.equal(log.length, 1, "a failed click tells the model nothing");

await mount({ call: "nothingAssignable", theme: "light", locale: "es-CL" });
await card.locator(".quiet-state").waitFor();
assert.equal(await button.count(), 0, "nothing assignable shows no action");
assert.equal(
	await card.locator(".quiet-state").textContent(),
	"No hay nadie disponible para este PR.Prueba sumando otro equipo.",
);

await mount({ call: "preview", theme: "light", locale: "en-US" });
await button.waitFor();
assert.equal(
	await card.locator(".label").textContent(),
	"Assign and post to Chat",
);
assert.equal(await card.locator("html").getAttribute("lang"), "en");
await page.evaluate(() => window.harness.setTheme("dark"));
await card.locator('html[data-theme="dark"]').waitFor();

await mount({
	call: "preview",
	theme: "light",
	locale: "es-CL",
	safeAreaInsets: { top: 20, right: 0, bottom: 12, left: 0 },
});
await button.waitFor();
assert.equal(
	await card
		.locator("body")
		.evaluate((node) => getComputedStyle(node).paddingTop),
	"36px",
);

// Options: urgent and a context link travel with the click; a new reviewer
// count asks for a new preview first, and the button waits for it.
const PREVIEW_ARGS = {
	teamSlug: "demo-pagos",
	additionalTeamSlugs: [],
	crossTeamReview: false,
	excludeTeammates: false,
	prUrl: PR_URL,
	urgent: false,
	forceDuplicate: false,
	slots: [{ strategy: "random" }],
};
const TWO_SLOTS = [{ strategy: "random" }, { strategy: "random" }];

await mount({ call: "preview", theme: "light", locale: "es-CL" });
await button.waitFor();
await control("urgent").click();
assert.equal(await control("urgent").getAttribute("aria-pressed"), "true");
await control("more").click();
await card.locator('button.primary[aria-disabled="true"]').waitFor();
assert.equal(
	await card.locator(".busy").textContent(),
	"Actualizando…",
	"the button says it is updating",
);
await button.click({ force: true });
await page.waitForTimeout(100);
log = await requests();
assert.deepEqual(
	log.filter((entry) => entry.method === "tools/call"),
	[
		{
			method: "tools/call",
			params: {
				name: "la_lista_preview_assignment",
				arguments: { ...PREVIEW_ARGS, urgent: true, slots: TWO_SLOTS },
			},
		},
	],
	"a new reviewer count asks for a preview, and a click while it loads assigns nothing",
);
await respond("previewTwo");
await card.locator('button.primary:not([aria-disabled="true"])').waitFor();
assert.equal(
	await card.locator(".lead .names").textContent(),
	"Catalina Reyes y Joaquín Soto",
);
const modelUpdates = async () =>
	(await requests())
		.filter((entry) => entry.method === "ui/update-model-context")
		.map((entry) => entry.params.content[0].text);
assert.match(
	(await modelUpdates())[0],
	/is changing this assignment .* has not confirmed it/,
	"the model hears at once that the setup is changing",
);
await page.waitForFunction(() =>
	window.harness.log.some(
		(entry) =>
			entry.method === "ui/update-model-context" &&
			entry.params.content[0].text.includes("Up next"),
	),
);
assert.match(
	(await modelUpdates()).at(-1),
	/2 reviewers, only from their own team, marked urgent\. Up next: Catalina Reyes .* and Joaquín Soto/,
	"the model hears about the edits",
);
await control("open-context").click();
assert.ok(
	await card
		.locator("#context-url")
		.evaluate((node) => node === document.activeElement),
	"opening the context link focuses its field",
);
await card.locator("#context-url").pressSequentially(CONTEXT_LINK);
await button.click();
await page.waitForFunction(() =>
	window.harness.log.some(
		(entry) =>
			entry.method === "tools/call" &&
			entry.params.name === "la_lista_assign_pr",
	),
);
log = await requests();
assert.deepEqual(
	log
		.filter((entry) => entry.method === "tools/call")
		.map((entry) => entry.params),
	[
		{
			name: "la_lista_preview_assignment",
			arguments: { ...PREVIEW_ARGS, urgent: true, slots: TWO_SLOTS },
		},
		{
			name: "la_lista_assign_pr",
			arguments: {
				...EXPECTED_ASSIGN_ARGS,
				urgent: true,
				slots: TWO_SLOTS,
				contextUrl: CONTEXT_LINK,
			},
		},
	],
	"the click assigns exactly what the latest preview showed, with urgent and the link",
);
for (const name of ["urgent", "fewer", "more", "context"]) {
	assert.ok(
		await control(name).isDisabled(),
		`${name} is locked while assigning`,
	);
}

// Only the latest preview lands, whatever order the answers come in.
await mount({ call: "preview", theme: "light", locale: "es-CL" });
await button.waitFor();
await control("more").click();
await control("more").click();
await page.waitForFunction(
	() =>
		window.harness.log.filter((entry) => entry.method === "tools/call")
			.length === 2,
);
await respond("previewTwo", 1);
await card.locator('button.primary:not([aria-disabled="true"])').waitFor();
await respond("previewOtherTeam", 0);
await page.waitForTimeout(100);
assert.equal(
	await card.locator(".lead .names").textContent(),
	"Catalina Reyes y Joaquín Soto",
	"a late answer to an older preview is dropped",
);

// Other teams come from get_context, and picking one asks for a new preview.
await mount({ call: "preview", theme: "light", locale: "es-CL" });
await button.waitFor();
await control("open-teams").click();
await page.waitForFunction(
	() =>
		window.harness.log.filter((entry) => entry.method === "tools/call")
			.length === 1,
);
const calls = async () =>
	(await requests()).filter((entry) => entry.method === "tools/call");
assert.deepEqual((await calls())[0].params, {
	name: "la_lista_get_context",
	arguments: { teamSlug: "demo-pagos" },
});
await respond("context");
await control("team:demo-plataforma").click();
await page.waitForFunction(
	() =>
		window.harness.log.filter((entry) => entry.method === "tools/call")
			.length === 2,
);
assert.deepEqual((await calls())[1].params.arguments, {
	...PREVIEW_ARGS,
	additionalTeamSlugs: ["demo-plataforma"],
	crossTeamReview: true,
});
await respond("previewOtherTeam");
await card.locator('button.primary:not([aria-disabled="true"])').waitFor();
assert.match(
	await card.locator("#root").textContent(),
	/Sofía Méndez.*de \/demo-plataforma/,
);
assert.equal(
	await control("team:demo-plataforma").getAttribute("aria-pressed"),
	"true",
);

// A preview that fails to refresh blocks assigning until a retry works.
await mount({ call: "preview", theme: "light", locale: "es-CL" });
await button.waitFor();
await control("more").click();
await respond({ throw: "Request timed out" });
await card.locator(".notice-danger").waitFor();
assert.equal(await button.count(), 0, "no assign button over a stale preview");
await settle();
await page.locator("#frame").screenshot({
	path: path.join(shotsDir, "refresh-failed-es-light-360.png"),
});
await control("retry").click();
await respond("previewTwo");
await button.waitFor();
assert.equal(
	(await requests()).filter(
		(entry) => entry.params?.name === "la_lista_assign_pr",
	).length,
	0,
	"a failed refresh never assigns",
);

// An answer that lands while the button is held down never eats the click.
await mount({ call: "preview", theme: "light", locale: "es-CL" });
await button.waitFor();
await control("open-teams").click();
await page.waitForFunction(
	() =>
		window.harness.log.filter((entry) => entry.method === "tools/call")
			.length === 1,
);
const box = await button.boundingBox();
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
await page.mouse.down();
await respond("context");
await page.waitForTimeout(100);
await page.mouse.up();
await page.waitForFunction(
	() =>
		window.harness.log.filter((entry) => entry.method === "tools/call")
			.length === 2,
);
assert.equal(
	(await calls())[1].params.name,
	"la_lista_assign_pr",
	"the click still assigns",
);
await control("team:demo-plataforma").waitFor();

// Holding the busy button while a new preview lands assigns nothing: the
// button showed the old preview.
await mount({ call: "preview", theme: "light", locale: "es-CL" });
await button.waitFor();
await control("more").click();
await card.locator('button.primary[aria-disabled="true"]').waitFor();
const held = await button.boundingBox();
await page.mouse.move(held.x + held.width / 2, held.y + held.height / 2);
await page.mouse.down();
await respond("previewTwo");
await page.waitForTimeout(100);
await page.mouse.up();
await page.waitForTimeout(150);
assert.deepEqual(
	(await requests())
		.filter((entry) => entry.method === "tools/call")
		.map((entry) => entry.params.name),
	["la_lista_preview_assignment"],
	"a press that began on the busy button assigns nothing",
);
await card.locator('button.primary:not([aria-disabled="true"])').waitFor();

// A link that is not a URL keeps the card from assigning and says why.
await mount({ call: "preview", theme: "light", locale: "es-CL" });
await button.waitFor();
await control("open-context").click();
await card.locator("#context-url").fill("demo.example/tickets");
await button.click();
await card.locator(".field-error:not([hidden])").waitFor();
assert.equal(
	await card.locator(".field-error").textContent(),
	"Pega un enlace que empiece con https://",
);
assert.equal(
	(await requests()).filter((entry) => entry.method === "tools/call").length,
	0,
	"an invalid link assigns nothing",
);

// The team card is read-only.
await mount({ call: "team", theme: "light", locale: "es-CL" });
await card.locator(".roster").waitFor();
const teamText = await card.locator("#root").textContent();
for (const text of [
	"Le toca a",
	"Catalina Reyes",
	"Rotación",
	"Ausentes Ignacia Rojas",
	"Últimas asignaciones",
]) {
	assert.ok(teamText.includes(text), `the team card says "${text}"`);
}
assert.equal(
	await card.locator("button").count(),
	0,
	"the team card offers no action",
);
assert.deepEqual(await requests(), [], "the team card calls nothing");

assert.deepEqual(stray, [], "the harness reached no network");
assert.deepEqual(
	consoleErrors,
	[],
	"no console errors, CSP violations included",
);

const sheet = await context.newPage();
for (const state of [...Object.keys(STATES), "extra"]) {
	const cells = shots
		.filter((shot) => shot.state === state)
		.map(
			(shot) =>
				`<figure><figcaption>${shot.lang} ${shot.theme} ${shot.width}</figcaption><img style="width:${shot.width}px" src="data:image/png;base64,${readFileSync(shot.file).toString("base64")}"></figure>`,
		)
		.join("");
	await sheet.setContent(
		`<body style="margin:0;padding:16px;background:#8a8a85;font:12px system-ui;display:grid;grid-template-columns:repeat(4,max-content);gap:12px;align-items:start">${cells}</body>`,
	);
	await sheet.screenshot({
		path: path.join(shotsDir, `sheet-${state}.png`),
		fullPage: true,
	});
}

await browser.close();
console.log(
	`MCP Apps card: ${shots.length} screenshots and every assertion passed in ${((Date.now() - startedAt) / 1000).toFixed(1)} s. Shots in ${shotsDir}`,
);
