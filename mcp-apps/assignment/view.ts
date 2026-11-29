import {
	App,
	applyDocumentTheme,
	applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import {
	type AssignmentView,
	buildAssignArgs,
	canAssign,
	describeAssignmentForModel,
	type PreviewView,
	parseAssignmentView,
	type ViewReviewer,
} from "./model";

const root = document.getElementById("root") as HTMLElement;
const app = new App({ name: "la-lista-assignment", version: "1.0.0" }, {});

function line(text: string): HTMLParagraphElement {
	const paragraph = document.createElement("p");
	paragraph.textContent = text;
	return paragraph;
}

function reviewerLine(reviewers: ViewReviewer[]) {
	return reviewers
		.map((reviewer) =>
			reviewer.teamSlug
				? `${reviewer.name} (${reviewer.teamSlug})`
				: reviewer.name,
		)
		.join(", ");
}

function render(view: AssignmentView) {
	const nodes: HTMLElement[] = [];
	switch (view.kind) {
		case "preview":
			nodes.push(line(`Vista previa${view.prUrl ? `: ${view.prUrl}` : ""}`));
			nodes.push(
				line(`Revisores: ${reviewerLine(view.reviewers) || "ninguno"}`),
			);
			if (view.duplicate) nodes.push(line("Este PR ya aparece asignado."));
			for (const failed of view.failedSlots) {
				nodes.push(line(`Slot ${failed.slotIndex + 1}: ${failed.reason}`));
			}
			for (const warning of view.warnings) nodes.push(line(warning.message));
			if (canAssign(view)) nodes.push(assignButton(view));
			break;
		case "assigned":
			nodes.push(line(`Asignado${view.prUrl ? `: ${view.prUrl}` : ""}`));
			nodes.push(
				line(`Revisores: ${reviewerLine(view.reviewers) || "ninguno"}`),
			);
			if (view.notificationQueued) {
				nodes.push(line(`Google Chat: ${view.notifiedTeamSlugs.join(", ")}`));
			}
			for (const warning of view.warnings) nodes.push(line(warning.message));
			break;
		case "error":
			nodes.push(line(`Error (${view.code}): ${view.message}`));
			break;
		case "unrecognized":
			nodes.push(line("Resultado no reconocido."));
			break;
	}
	root.replaceChildren(...nodes);
}

function assignButton(view: PreviewView): HTMLButtonElement {
	const button = document.createElement("button");
	button.type = "button";
	button.textContent = view.duplicate ? "Asignar de todos modos" : "Asignar";
	button.addEventListener("click", async () => {
		button.disabled = true;
		try {
			const result = await app.callServerTool({
				name: "la_lista_assign_pr",
				arguments: buildAssignArgs(view, { forceDuplicate: view.duplicate }),
			});
			const next = parseAssignmentView(result);
			render(next);
			if (next.kind === "assigned") {
				await app.updateModelContext({
					content: [{ type: "text", text: describeAssignmentForModel(next) }],
				});
			}
		} catch (error) {
			render({
				kind: "error",
				code: "request_failed",
				message: error instanceof Error ? error.message : "Request failed.",
			});
		}
	});
	return button;
}

function applyHostContext(context: ReturnType<App["getHostContext"]>) {
	if (context?.theme) applyDocumentTheme(context.theme);
	if (context?.styles?.variables)
		applyHostStyleVariables(context.styles.variables);
}

app.ontoolresult = (params) =>
	render(parseAssignmentView(params as CallToolResult));
app.onhostcontextchanged = () => applyHostContext(app.getHostContext());

app.connect().then(() => applyHostContext(app.getHostContext()));
