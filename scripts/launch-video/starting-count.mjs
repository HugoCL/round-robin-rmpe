import { recordLaunchVideo } from "./recorder.mjs";

await recordLaunchVideo({
	output: "public/changelog/starting-count.mp4",
	posterAtSeconds: 11,
	// Tall enough for the whole dialog, so the question shows without scrolling.
	viewport: { width: 1120, height: 700 },
	prepare: async ({ page, baseUrl }) => {
		await page.goto(`${baseUrl}/es/onboarding`);
		await page.getByRole("combobox").click();
		await page.getByRole("option", { name: "Demo Plataforma" }).click();
		await page.getByRole("button", { name: "Unirme al equipo" }).click();
		await page.waitForURL(`${baseUrl}/es/demo-plataforma`);
		await page.getByRole("button", { name: /Disponible/ }).waitFor();
	},
	scenario: async ({ page, clickOn, zoomOn, caption, wait, startCapture }) => {
		const panel = page.getByRole("dialog", { name: "Revisores" });
		const dialog = page.getByRole("dialog", { name: "Agregar revisor" });
		const type = (placeholder, text) =>
			dialog.getByPlaceholder(placeholder).pressSequentially(text, {
				delay: 90,
			});

		await page.reload();
		await page.getByRole("button", { name: /Disponible/ }).waitFor();
		await wait(600);
		await startCapture();
		await wait(300);
		caption("Suma a alguien sin desordenar la rotación");
		await wait(1500);

		await clickOn(page.getByRole("button", { name: /^Ver revisores/ }));
		await panel.waitFor();
		await wait(700);
		await clickOn(panel.getByRole("button", { name: "Agregar revisor" }));
		await dialog.waitFor();
		await wait(400);
		await type("Nombre y apellido", "Florencia Vidal");
		await clickOn(dialog.getByPlaceholder("correo@equipo.com"), 350);
		await type("correo@equipo.com", "florencia@example.com");

		await zoomOn(dialog.getByRole("radiogroup"), 1.6);
		caption("Ahora eliges con qué contador empieza");
		await wait(2400);
		await clickOn(dialog.getByRole("radio", { name: "En 0" }));
		caption("En 0 recibe los próximos PRs hasta alcanzar al resto");
		await wait(2600);
		await clickOn(dialog.getByRole("radio", { name: /^Al día/ }));
		caption("Al día, recibe PRs al ritmo de los demás");
		await wait(2400);

		await zoomOn();
		await clickOn(dialog.getByRole("button", { name: "Agregar revisor" }), 700);
		await dialog.waitFor({ state: "hidden" });
		await panel.getByText("Florencia Vidal").waitFor();
		caption("Entra con el mismo contador que el equipo");
		await zoomOn(panel.getByText("Florencia Vidal"), 1.35);
		await wait(3000);
		caption("Y cada mes bajamos los contadores de todos");
		await zoomOn();
		await wait(3200);
	},
});
