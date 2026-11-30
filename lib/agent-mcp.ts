import {
	RESOURCE_MIME_TYPE,
	registerAppResource,
	registerAppTool,
} from "@modelcontextprotocol/ext-apps/server";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { fetchMutation } from "convex/nextjs";
import { z } from "zod";
import { api } from "@/convex/_generated/api";
import {
	type AuthenticatedAgent,
	agentAssignmentRequestSchema,
	buildAgentContextResponse,
	executeAgentAssignment,
	previewAgentAssignment,
} from "@/lib/agent-api";
import { LA_LISTA_CARD_HTML } from "@/lib/mcp-apps/generated/card-view";

const CARD_URI = "ui://la-lista/card.html";
const CARD_META = { ui: { prefersBorder: true } };

const slotInputSchema = z.object({
	strategy: z
		.enum(["random", "specific", "tag_random_selected", "tag_random_other"])
		.describe(
			"How this reviewer slot should be resolved. Use random by default to follow round-robin. Use specific only when the user explicitly requests a reviewer; it is recorded as a forced assignment.",
		),
	reviewerId: z
		.string()
		.optional()
		.describe("Required when strategy is specific."),
	tagId: z
		.string()
		.optional()
		.describe("Required when strategy is tag_random_other."),
});

const assignmentInputSchema = {
	teamSlug: z
		.string()
		.trim()
		.min(1)
		.optional()
		.describe(
			"Team slug. Defaults to the token owner's default team when set.",
		),
	additionalTeamSlugs: z
		.array(z.string().trim().min(1))
		.optional()
		.describe(
			"Other team slugs whose reviewers can take this PR. Requires crossTeamReview. The Google Chat message is sent to the requesting team's channel and to the channel of every team a reviewer is assigned from. Use la_lista_get_context crossTeamTargets to discover slugs.",
		),
	crossTeamReview: z
		.boolean()
		.optional()
		.describe(
			"Set to true when the PR should be reviewed by another team. Must be paired with additionalTeamSlugs.",
		),
	excludeTeammates: z
		.boolean()
		.optional()
		.describe(
			"With crossTeamReview, restrict the reviewer pool to the teams in additionalTeamSlugs, excluding the requesting team's own members.",
		),
	selectedTagId: z
		.string()
		.trim()
		.min(1)
		.optional()
		.describe("Tag used by tag_random_selected slots."),
	prUrl: z
		.string()
		.trim()
		.min(1)
		.optional()
		.describe("Pull request URL to assign."),
	contextUrl: z
		.string()
		.trim()
		.min(1)
		.optional()
		.describe(
			"Optional source URL used to infer a PR URL when prUrl is absent.",
		),
	contextText: z
		.string()
		.trim()
		.min(1)
		.optional()
		.describe(
			"Optional conversation text used to infer a PR URL when prUrl is absent.",
		),
	urgent: z.boolean().optional().describe("Whether the assignment is urgent."),
	forceDuplicate: z
		.boolean()
		.optional()
		.describe("Required to execute when this PR already appears assigned."),
	notify: z
		.boolean()
		.optional()
		.describe(
			"Ignored. Agent assignments always send Google Chat when a PR URL is present.",
		),
	slots: z
		.array(slotInputSchema)
		.min(1)
		.describe(
			"Reviewer slots to resolve and assign. For a normal assignment with no reviewer preference, send one random slot.",
		),
};

const contextInputSchema = {
	teamSlug: z
		.string()
		.trim()
		.min(1)
		.optional()
		.describe(
			"Team slug. Defaults to the token owner's default team when set.",
		),
	prUrl: z
		.string()
		.trim()
		.min(1)
		.optional()
		.describe("Optional PR URL for duplicate detection."),
};

function toolResult(body: unknown): CallToolResult {
	return {
		content: [
			{
				type: "text",
				text: JSON.stringify(body, null, 2),
			},
		],
		structuredContent: body as Record<string, unknown>,
	};
}

async function errorResult(response: Response): Promise<CallToolResult> {
	const body = await response.json().catch(() => ({
		error: {
			code: "request_failed",
			message: response.statusText || "Request failed.",
		},
	}));

	return {
		isError: true,
		content: [
			{
				type: "text",
				text: JSON.stringify(body, null, 2),
			},
		],
		structuredContent:
			body && typeof body === "object" ? (body as Record<string, unknown>) : {},
	};
}

export function createLaListaMcpServer(auth: AuthenticatedAgent) {
	const server = new McpServer({
		name: "la-lista",
		version: "1.2.0",
	});

	// The route builds a stateless server per request, so client capabilities
	// are unknown here. Always advertise the card; hosts without MCP Apps
	// support ignore the metadata and read the same text and structured result.
	registerAppResource(
		server,
		"La Lista card",
		CARD_URI,
		{
			description:
				"Interactive card for La Lista: who is next on the team, and a PR assignment preview the user can adjust and confirm.",
			mimeType: RESOURCE_MIME_TYPE,
			_meta: CARD_META,
		},
		async (uri) => ({
			contents: [
				{
					uri: uri.href,
					mimeType: RESOURCE_MIME_TYPE,
					text: LA_LISTA_CARD_HTML,
					_meta: CARD_META,
				},
			],
		}),
	);

	registerAppTool(
		server,
		"la_lista_get_context",
		{
			title: "Get La Lista assignment context",
			description:
				"Load accessible teams, selected/default team, cross-team targets, reviewers, tags, next-reviewer hints, recent assignments, and duplicate information. Hosts that show the La Lista card render who is next, the rotation and recent assignments for the user.",
			inputSchema: contextInputSchema,
			_meta: { ui: { resourceUri: CARD_URI } },
		},
		async (input) => {
			const result = await buildAgentContextResponse(auth, input);
			if ("error" in result) return errorResult(result.error);

			await fetchMutation(api.agent.markAgentTokenUsed, {
				tokenId: result.tokenId,
			});

			return toolResult(result.body);
		},
	);

	registerAppTool(
		server,
		"la_lista_preview_assignment",
		{
			title: "Preview La Lista PR assignment",
			description:
				"Resolve reviewer slots and warnings without mutating assignment counts or history. If this host shows the La Lista card for this result, the user can change urgency, the context link, the reviewer count and other teams there, and confirms with the card's button: wait for them instead of calling la_lista_assign_pr yourself, and do not call it after the card reports the assignment.",
			inputSchema: assignmentInputSchema,
			_meta: { ui: { resourceUri: CARD_URI } },
		},
		async (input) => {
			const payload = agentAssignmentRequestSchema.parse(input);
			const result = await previewAgentAssignment(auth, payload);
			if ("error" in result) return errorResult(result.error);

			await fetchMutation(api.agent.markAgentTokenUsed, {
				tokenId: result.tokenId,
			});

			const {
				actionByReviewerId: _actionByReviewerId,
				selectedTeam,
				...publicBody
			} = result.body;

			return toolResult({
				...publicBody,
				selectedTeam,
			});
		},
	);

	registerAppTool(
		server,
		"la_lista_assign_pr",
		{
			title: "Assign a PR in La Lista",
			description:
				"Execute a La Lista PR assignment after previewing. Duplicate PRs are blocked unless forceDuplicate is true. Always sends the Google Chat assignment message when a PR URL is present; for cross-team assignments it reaches both the requesting team's channel and every receiving team's channel (see notifiedTeamSlugs in the result).",
			inputSchema: assignmentInputSchema,
			annotations: {
				destructiveHint: false,
				idempotentHint: false,
				openWorldHint: true,
				readOnlyHint: false,
			},
			_meta: { ui: { resourceUri: CARD_URI } },
		},
		async (input) => {
			const payload = agentAssignmentRequestSchema.parse({
				...input,
				notify: true,
			});
			const result = await executeAgentAssignment(auth, payload);
			if ("error" in result) return errorResult(result.error);

			return toolResult(result.body);
		},
	);

	return server;
}
