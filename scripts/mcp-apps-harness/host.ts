import {
	AppBridge,
	type McpUiHostContext,
	type McpUiStyles,
	PostMessageTransport,
} from "@modelcontextprotocol/ext-apps/app-bridge";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { LA_LISTA_CARD_HTML } from "../../lib/mcp-apps/generated/card-view";
import {
	ASSIGN_FAILED,
	ASSIGNED,
	ASSIGNED_CROSS_TEAM,
	ASSIGNED_TWO,
	CALLS,
	HOST_STYLES,
	PREVIEW_OTHER_TEAM,
	PREVIEW_TWO,
	TEAM_CONTEXT,
	type ToolCall,
} from "./fixtures";

/**
 * A policy as strict as the one the MCP Apps spec describes for a resource
 * that declares no domains: inline code only, no network, no nested frames.
 */
const DEFAULT_CSP =
	"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:; connect-src 'none'; frame-src 'none'; base-uri 'none'";

export type MountOptions = {
	call: keyof typeof CALLS;
	theme: "light" | "dark";
	locale: string;
	/** Stop after the tool input, or cancel there, instead of sending the result. */
	stopAt?: "input" | "cancel";
	safeAreaInsets?: McpUiHostContext["safeAreaInsets"];
	hostStyles?: boolean;
};

export type LoggedRequest = { method: string; params: unknown };

type PendingCall = {
	resolve: (result: CallToolResult) => void;
	reject: (error: Error) => void;
};

const log: LoggedRequest[] = [];
const pending: PendingCall[] = [];
let bridge: AppBridge | undefined;

function hostContext(options: MountOptions, call: ToolCall): McpUiHostContext {
	return {
		theme: options.theme,
		locale: options.locale,
		timeZone: "America/Santiago",
		platform: "web",
		displayMode: "inline",
		availableDisplayModes: ["inline"],
		toolInfo: {
			id: 1,
			tool: { name: call.tool, inputSchema: { type: "object" } },
		},
		safeAreaInsets: options.safeAreaInsets,
		styles:
			options.hostStyles === false
				? undefined
				: { variables: HOST_STYLES[options.theme] as McpUiStyles },
	};
}

async function mount(options: MountOptions): Promise<void> {
	await bridge?.close().catch(() => undefined);
	log.length = 0;
	pending.length = 0;
	const call = CALLS[options.call];
	document.documentElement.dataset.theme = options.theme;

	const frame = document.getElementById("frame") as HTMLElement;
	const iframe = document.createElement("iframe");
	iframe.title = "La Lista";
	iframe.setAttribute("sandbox", "allow-scripts");
	frame.replaceChildren(iframe);

	const next = new AppBridge(
		null,
		{ name: "mcp-apps-harness", version: "1.0.0" },
		{
			openLinks: {},
			serverTools: {},
			logging: {},
			updateModelContext: { text: {} },
		},
		{ hostContext: hostContext(options, call) },
	);
	bridge = next;
	next.oncalltool = (params) => {
		log.push({
			method: "tools/call",
			params: { name: params.name, arguments: params.arguments },
		});
		return new Promise((resolve, reject) => pending.push({ resolve, reject }));
	};
	next.onupdatemodelcontext = async (params) => {
		log.push({ method: "ui/update-model-context", params });
		return {};
	};
	next.onopenlink = async (params) => {
		log.push({ method: "ui/open-link", params });
		return {};
	};
	next.onsizechange = ({ height }) => {
		if (height !== undefined) iframe.style.height = `${height}px`;
	};
	const initialized = new Promise<void>((resolve) =>
		next.addEventListener("initialized", () => resolve()),
	);

	await next.connect(
		new PostMessageTransport(
			iframe.contentWindow as Window,
			iframe.contentWindow as Window,
		),
	);
	iframe.srcdoc = LA_LISTA_CARD_HTML.replace(
		"<head>",
		`<head><meta http-equiv="Content-Security-Policy" content="${DEFAULT_CSP}">`,
	);
	await initialized;

	await next.sendToolInput({ arguments: call.input });
	if (options.stopAt === "input") return;
	if (options.stopAt === "cancel") {
		await next.sendToolCancelled({ reason: "user action" });
		return;
	}
	await next.sendToolResult(call.result);
}

const RESPONSES = {
	assigned: ASSIGNED,
	assignedCrossTeam: ASSIGNED_CROSS_TEAM,
	assignedTwo: ASSIGNED_TWO,
	blocked: ASSIGN_FAILED,
	previewTwo: PREVIEW_TWO,
	previewOtherTeam: PREVIEW_OTHER_TEAM,
	context: TEAM_CONTEXT,
};

/**
 * Answers a `tools/call` the card is waiting on, once it arrives: the oldest,
 * or the one at `index` to answer out of order.
 */
async function respond(
	response: keyof typeof RESPONSES | { throw: string },
	index = 0,
) {
	for (let waited = 0; pending.length <= index && waited < 2000; waited += 20) {
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
	const [call] = pending.splice(index, 1);
	if (!call) throw new Error("No tools/call is waiting for an answer");
	if (typeof response === "object") call.reject(new Error(response.throw));
	else call.resolve(RESPONSES[response]);
}

function setTheme(theme: "light" | "dark") {
	document.documentElement.dataset.theme = theme;
	return bridge?.sendHostContextChange({
		theme,
		styles: { variables: HOST_STYLES[theme] as McpUiStyles },
	});
}

/** Sends a tool result: the mounted call's after `stopAt: "input"`, or any call's again. */
function sendResult(call: keyof typeof CALLS) {
	return bridge?.sendToolResult(CALLS[call].result);
}

const harness = {
	mount,
	respond: (
		response: keyof typeof RESPONSES | { throw: string },
		index?: number,
	) => respond(response, index),
	setTheme,
	sendResult,
	log,
};
export type Harness = typeof harness;
(window as unknown as { harness: Harness }).harness = harness;
