import {
	buildHarnessPage,
	HARNESS_URL,
	openHarness,
} from "../mcp-apps-harness/harness.mjs";
import { recordVideo } from "./recorder.mjs";

const html = await buildHarnessPage();

await recordVideo({
	output: "public/changelog/mcp-apps-card.mp4",
	posterAtSeconds: 9,
	drivePointer: true,
	open: async (context) => {
		const { page } = await openHarness(context, html);
		await page.evaluate(() => {
			document.body.classList.add("conversation");
			document.documentElement.style.setProperty("--width", "560px");
			document.getElementById("prompt").textContent =
				"Busca revisor para demo-org/checkout#482";
			document.getElementById("reply").textContent = "Esto propone La Lista:";
		});
		return { page, baseUrl: HARNESS_URL };
	},
	scenario: async ({ page, clickOn, zoomOn, caption, wait, startCapture }) => {
		const card = page.frameLocator("#frame iframe");
		const frame = page.locator("#frame");

		await page.evaluate(() =>
			window.harness.mount({
				call: "preview",
				theme: "light",
				locale: "es-CL",
				stopAt: "input",
			}),
		);
		await card.locator('[data-state="waiting"]').waitFor();
		await wait(400);
		await startCapture();
		caption("Tu agente ahora te muestra la asignación");
		await wait(1400);
		await page.evaluate(() => window.harness.sendResult("preview"));
		await card.locator("button.primary").waitFor();
		await wait(600);
		await zoomOn(frame);
		await wait(2200);

		caption("Un clic asigna y avisa en Google Chat");
		await wait(900);
		await clickOn(card.locator("button.primary"));
		await card.locator('[aria-disabled="true"]').waitFor();
		await wait(1300);
		await page.evaluate(() => window.harness.respond("assigned"));
		await card.locator('[data-state="assigned"]').waitFor();
		await wait(1800);

		await zoomOn();
		caption("Y el agente sabe que ya está asignado");
		await wait(2800);
	},
});
