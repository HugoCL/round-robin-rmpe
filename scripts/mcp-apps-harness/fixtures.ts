import type { McpUiStyles } from "@modelcontextprotocol/ext-apps";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

/**
 * Demo data only. The repository is public, so none of these teams, people
 * or repositories may be real.
 */
export const PR_URL = "https://github.com/demo-org/checkout/pull/482";
const TEAM = { id: "team-pagos", name: "Demo Pagos", slug: "demo-pagos" };

const request = {
	teamSlug: TEAM.slug,
	additionalTeamSlugs: [] as string[],
	crossTeamReview: false,
	excludeTeammates: false,
	prUrl: PR_URL,
	urgent: false,
	forceDuplicate: false,
	notify: true,
	slots: [{ strategy: "random" }],
};

function result(structuredContent: Record<string, unknown>): CallToolResult {
	return {
		content: [{ type: "text", text: JSON.stringify(structuredContent) }],
		structuredContent,
	};
}

function reviewer(id: string, name: string) {
	return { _id: id, name, email: `${id}@demo.example` };
}

const preview = (overrides: Record<string, unknown> = {}) =>
	result({
		normalizedRequest: request,
		mode: "regular",
		resolved: [
			{
				slotIndex: 0,
				reviewer: reviewer("catalina", "Catalina Reyes"),
				teamSlug: TEAM.slug,
			},
		],
		failed: [],
		duplicate: null,
		tags: [],
		warnings: [],
		canExecute: true,
		selectedTeam: TEAM,
		...overrides,
	});

const crossTeamRequest = {
	...request,
	additionalTeamSlugs: ["demo-plataforma"],
	crossTeamReview: true,
	urgent: true,
	slots: [{ strategy: "random" }, { strategy: "random" }],
};

export const ASSIGNED = result({
	normalizedRequest: { ...request, forceDuplicate: false },
	selectedTeam: TEAM,
	assigned: [
		{
			slotIndex: 0,
			reviewer: {
				id: "catalina",
				name: "Catalina Reyes",
				email: "catalina@demo.example",
				teamSlug: TEAM.slug,
			},
		},
	],
	warnings: [],
	duplicate: null,
	forced: false,
	source: "agent",
	notificationQueued: true,
	notifiedTeamSlugs: [TEAM.slug],
});

/** What the card gets after assigning two reviewers, marked urgent. */
export const ASSIGNED_TWO = result({
	normalizedRequest: {
		...request,
		urgent: true,
		slots: [{ strategy: "random" }, { strategy: "random" }],
	},
	selectedTeam: TEAM,
	assigned: [
		{
			slotIndex: 0,
			reviewer: {
				id: "catalina",
				name: "Catalina Reyes",
				email: "catalina@demo.example",
				teamSlug: TEAM.slug,
			},
		},
		{
			slotIndex: 1,
			reviewer: {
				id: "joaquin",
				name: "Joaquín Soto",
				email: "joaquin@demo.example",
				teamSlug: TEAM.slug,
			},
		},
	],
	warnings: [],
	duplicate: null,
	forced: false,
	source: "agent",
	notificationQueued: true,
	notifiedTeamSlugs: [TEAM.slug],
});

export const ASSIGNED_CROSS_TEAM = result({
	normalizedRequest: crossTeamRequest,
	selectedTeam: TEAM,
	assigned: [
		{
			slotIndex: 0,
			reviewer: {
				id: "joaquin",
				name: "Joaquín Soto",
				email: "joaquin@demo.example",
				teamSlug: TEAM.slug,
			},
		},
		{
			slotIndex: 1,
			reviewer: {
				id: "sofia",
				name: "Sofía Méndez",
				email: "sofia@demo.example",
				teamSlug: "demo-plataforma",
			},
		},
	],
	warnings: [],
	duplicate: null,
	forced: false,
	source: "agent",
	notificationQueued: true,
	notifiedTeamSlugs: [TEAM.slug, "demo-plataforma"],
});

export const ASSIGN_FAILED: CallToolResult = {
	isError: true,
	content: [
		{
			type: "text",
			text: '{"error":{"code":"assignment_blocked","message":"Assignment could not be executed from the current preview state."}}',
		},
	],
	structuredContent: {
		error: {
			code: "assignment_blocked",
			message:
				"Assignment could not be executed from the current preview state.",
		},
	},
};

/** The preview the card asks for after the person picks two reviewers. */
export const PREVIEW_TWO = preview({
	normalizedRequest: {
		...request,
		slots: [{ strategy: "random" }, { strategy: "random" }],
	},
	resolved: [
		{
			slotIndex: 0,
			reviewer: reviewer("catalina", "Catalina Reyes"),
			teamSlug: TEAM.slug,
		},
		{
			slotIndex: 1,
			reviewer: reviewer("joaquin", "Joaquín Soto"),
			teamSlug: TEAM.slug,
		},
	],
});

/** The preview after the person adds Demo Plataforma. */
export const PREVIEW_OTHER_TEAM = preview({
	normalizedRequest: {
		...request,
		additionalTeamSlugs: ["demo-plataforma"],
		crossTeamReview: true,
	},
	resolved: [
		{
			slotIndex: 0,
			reviewer: reviewer("sofia", "Sofía Méndez"),
			teamSlug: "demo-plataforma",
		},
	],
});

const HOUR = 60 * 60 * 1000;

function contextReviewer(
	id: string,
	name: string,
	assignmentCount: number,
	extra: Record<string, unknown> = {},
) {
	return {
		id,
		name,
		email: `${id}@demo.example`,
		assignmentCount,
		effectiveIsAbsent: false,
		tags: [],
		...extra,
	};
}

const contextBody = {
	accessibleTeams: [TEAM],
	defaultTeamSlug: TEAM.slug,
	selectedTeam: TEAM,
	crossTeamTargets: [
		{ id: "team-plataforma", name: "Demo Plataforma", slug: "demo-plataforma" },
		{ id: "team-datos", name: "Demo Datos", slug: "demo-datos" },
	],
	reviewers: [
		contextReviewer("catalina", "Catalina Reyes", 11),
		contextReviewer("joaquin", "Joaquín Soto", 12),
		contextReviewer("martina", "Martina Lagos", 12),
		contextReviewer("tomas", "Tomás Vidal", 14),
		contextReviewer("ignacia", "Ignacia Rojas", 9, { effectiveIsAbsent: true }),
		contextReviewer("benjamin", "Benjamín Fuentes", 15),
	],
	tags: [],
	nextReviewerHints: {
		regular: contextReviewer("catalina", "Catalina Reyes", 11),
		byTag: [],
	},
	recentAssignments: [
		{
			prUrl: "https://github.com/demo-org/checkout/pull/479",
			reviewerName: "Tomás Vidal",
			timestamp: Date.now() - 2 * HOUR,
			urgent: true,
			source: "agent",
		},
		{
			prUrl: "https://github.com/demo-org/wallet/pull/88",
			reviewerName: "Martina Lagos",
			timestamp: Date.now() - 5 * HOUR,
			urgent: false,
			source: "ui",
		},
		{
			prUrl: "https://github.com/demo-org/checkout/pull/475",
			reviewerName: "Joaquín Soto",
			timestamp: Date.now() - 28 * HOUR,
			urgent: false,
			source: "ui",
		},
	],
	duplicate: null,
	warnings: [],
};

export const TEAM_CONTEXT = result(contextBody);

/** One tool call as the host sees it: what the model sent and what came back. */
export type ToolCall = {
	tool:
		| "la_lista_get_context"
		| "la_lista_preview_assignment"
		| "la_lista_assign_pr";
	input: Record<string, unknown>;
	result: CallToolResult;
};

export const CALLS = {
	preview: {
		tool: "la_lista_preview_assignment",
		input: { prUrl: PR_URL, slots: [{ strategy: "random" }] },
		result: preview(),
	},
	crossTeam: {
		tool: "la_lista_preview_assignment",
		input: {
			prUrl: PR_URL,
			crossTeamReview: true,
			additionalTeamSlugs: ["demo-plataforma"],
			urgent: true,
			slots: crossTeamRequest.slots,
		},
		result: preview({
			normalizedRequest: crossTeamRequest,
			resolved: [
				{
					slotIndex: 0,
					reviewer: reviewer("joaquin", "Joaquín Soto"),
					teamSlug: TEAM.slug,
				},
				{
					slotIndex: 1,
					reviewer: reviewer("sofia", "Sofía Méndez"),
					teamSlug: "demo-plataforma",
				},
			],
			warnings: [
				{
					code: "inferred_pr_url",
					message:
						"Using a PR URL inferred from conversation context because prUrl was not provided explicitly.",
				},
			],
		}),
	},
	duplicate: {
		tool: "la_lista_preview_assignment",
		input: { prUrl: PR_URL, slots: [{ strategy: "random" }] },
		result: preview({
			duplicate: {
				reviewerName: "Martina Lagos",
				timestamp: Date.now() - 26 * 60 * 60 * 1000,
			},
			canExecute: false,
			warnings: [
				{
					code: "duplicate_pr",
					message:
						"This PR already appears in the assignment feed. Confirm forceDuplicate before executing.",
				},
			],
		}),
	},
	nothingAssignable: {
		tool: "la_lista_preview_assignment",
		input: { prUrl: PR_URL, slots: [{ strategy: "random" }] },
		result: preview({
			resolved: [],
			failed: [{ slotIndex: 0, reason: "no_candidates" }],
			canExecute: false,
			warnings: [
				{
					code: "no_candidates",
					message:
						"No valid reviewer candidates were available for one of the requested slots.",
					slotIndex: 0,
				},
			],
		}),
	},
	noPrUrl: {
		tool: "la_lista_preview_assignment",
		input: { slots: [{ strategy: "random" }] },
		result: preview({ normalizedRequest: { ...request, prUrl: undefined } }),
	},
	partial: {
		tool: "la_lista_preview_assignment",
		input: {
			prUrl: PR_URL,
			slots: [{ strategy: "random" }, { strategy: "specific" }],
		},
		result: preview({
			normalizedRequest: {
				...request,
				slots: [
					{ strategy: "random" },
					{ strategy: "specific", reviewerId: "martina" },
				],
			},
			failed: [{ slotIndex: 1, reason: "reviewer_absent" }],
			warnings: [
				{
					code: "reviewer_absent",
					message:
						"A specifically requested reviewer is currently unavailable.",
					slotIndex: 1,
				},
			],
		}),
	},
	assignedByModel: {
		tool: "la_lista_assign_pr",
		input: { prUrl: PR_URL, slots: [{ strategy: "random" }] },
		result: ASSIGNED,
	},
	previewError: {
		tool: "la_lista_preview_assignment",
		input: { teamSlug: "demo-ventas", slots: [{ strategy: "random" }] },
		result: {
			isError: true,
			content: [{ type: "text", text: '{"error":{"code":"forbidden_team"}}' }],
			structuredContent: {
				error: {
					code: "forbidden_team",
					message:
						"The requested team is not available for this personal agent token.",
				},
			},
		},
	},
	team: {
		tool: "la_lista_get_context",
		input: {},
		result: TEAM_CONTEXT,
	},
	severalTeams: {
		tool: "la_lista_get_context",
		input: {},
		result: result({
			...contextBody,
			accessibleTeams: [
				TEAM,
				{ id: "team-datos", name: "Demo Datos", slug: "demo-datos" },
			],
			defaultTeamSlug: undefined,
			selectedTeam: null,
			crossTeamTargets: [],
			reviewers: [],
			nextReviewerHints: { regular: null, byTag: [] },
			recentAssignments: [],
		}),
	},
	unrecognized: {
		tool: "la_lista_preview_assignment",
		input: { prUrl: PR_URL, slots: [{ strategy: "random" }] },
		result: result({ something: "else" }),
	},
} satisfies Record<string, ToolCall>;

/** The assign arguments the card must send for `CALLS.preview`. */
export const EXPECTED_ASSIGN_ARGS = {
	teamSlug: TEAM.slug,
	additionalTeamSlugs: [],
	crossTeamReview: false,
	excludeTeammates: false,
	prUrl: PR_URL,
	urgent: false,
	forceDuplicate: false,
	slots: [{ strategy: "random" }],
};

/** Style variables shaped like the ones a chat host sends, in both themes. */
export const HOST_STYLES: Record<"light" | "dark", Partial<McpUiStyles>> = {
	light: {
		"--color-background-primary": "#ffffff",
		"--color-background-secondary": "#f5f5f3",
		"--color-text-primary": "#1f1e1d",
		"--color-text-secondary": "#5e5d59",
		"--color-text-danger": "#b42318",
		"--color-border-primary": "rgba(31, 30, 29, 0.3)",
		"--color-border-tertiary": "rgba(31, 30, 29, 0.15)",
		"--font-sans":
			'ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif',
		"--font-mono": 'ui-monospace, "SF Mono", Menlo, monospace',
		"--font-text-sm-size": "14px",
		"--border-radius-md": "8px",
		"--border-radius-lg": "12px",
	},
	dark: {
		"--color-background-primary": "#262624",
		"--color-background-secondary": "#1f1e1d",
		"--color-text-primary": "#f5f4ef",
		"--color-text-secondary": "#b7b5a9",
		"--color-text-danger": "#fda29b",
		"--color-border-primary": "rgba(222, 220, 209, 0.3)",
		"--color-border-tertiary": "rgba(222, 220, 209, 0.15)",
		"--font-sans":
			'ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif',
		"--font-mono": 'ui-monospace, "SF Mono", Menlo, monospace',
		"--font-text-sm-size": "14px",
		"--border-radius-md": "8px",
		"--border-radius-lg": "12px",
	},
};
