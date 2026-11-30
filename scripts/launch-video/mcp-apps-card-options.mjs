import {
	buildHarnessPage,
	HARNESS_URL,
	openHarness,
} from "../mcp-apps-harness/harness.mjs";
import { recordVideo } from "./recorder.mjs";

const html = await buildHarnessPage();

await recordVideo({
	output: "public/changelog/mcp-apps-card-options.mp4",
	posterAtSeconds: 7,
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
		caption("Tu agente te muestra a quién le toca");
		await wait(1400);
		await page.evaluate(() => window.harness.sendResult("preview"));
		await card.locator("button.primary").waitFor();
		await wait(600);
		await zoomOn(frame);
		await wait(1600);

		caption("Márcala urgente o suma revisores ahí mismo");
		await wait(700);
		await clickOn(card.locator('[data-focus="urgent"]'));
		await wait(900);
		await clickOn(card.locator('[data-focus="more"]'));
		await card.locator('.result[aria-busy="true"]').waitFor();
		await wait(700);
		await page.evaluate(() => window.harness.respond("previewTwo"));
		await card.locator('button.primary:not([aria-disabled="true"])').waitFor();
		await wait(1600);

		caption("Un clic asigna y avisa en Google Chat");
		await wait(700);
		await clickOn(card.locator("button.primary"));
		await card.locator('button.primary[aria-disabled="true"]').waitFor();
		await wait(1100);
		await page.evaluate(() => window.harness.respond("assignedTwo"));
		await card.locator('[data-state="assigned"]').waitFor();
		await wait(1600);

		await zoomOn();
		caption("Y el agente sabe que ya está asignado");
		await wait(2600);
	},
});
