import assert from "node:assert/strict";
import test from "node:test";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import {
	type CardState,
	INITIAL_CARD_STATE,
	type PreviewState,
	reduceCard,
} from "../../mcp-apps/card/card";
import {
	type AssignedView,
	buildAssignArgs,
	describeAssignmentForModel,
	describeOptionsForModel,
	type PreviewView,
	parseAssignmentView,
	parseCrossTeamTargets,
	previewAction,
	prReference,
	reviewersByTeam,
} from "../../mcp-apps/card/model";
import {
	parseContextUrl,
	requestWithOptions,
} from "../../mcp-apps/card/options";

function ok(structuredContent: unknown): CallToolResult {
	return {
		content: [{ type: "text", text: JSON.stringify(structuredContent) }],
		structuredContent: structuredContent as Record<string, unknown>,
	};
}

const normalizedRequest = {
	teamSlug: "rmpe",
	additionalTeamSlugs: [],
	crossTeamReview: false,
	excludeTeammates: false,
	prUrl: "https://github.com/acme/app/pull/7",
	urgent: false,
	forceDuplicate: false,
	notify: true,
	slots: [{ strategy: "random" }],
};

const previewBody = {
	normalizedRequest,
	mode: "regular",
	resolved: [
		{
			slotIndex: 0,
			reviewer: { _id: "r1", name: "Ana", email: "ana@acme.dev" },
			teamSlug: "rmpe",
		},
	],
	failed: [],
	duplicate: null,
	tags: [],
	warnings: [],
	canExecute: true,
	selectedTeam: { id: "t1", name: "RMPE", slug: "rmpe" },
};

function preview(result: CallToolResult): PreviewView {
	const view = parseAssignmentView(result);
	assert.equal(view.kind, "preview");
	return view as PreviewView;
}

test("parses a preview into reviewers, team and executable state", () => {
	const view = preview(ok(previewBody));
	assert.deepEqual(view.team, { name: "RMPE", slug: "rmpe" });
	assert.equal(view.prUrl, "https://github.com/acme/app/pull/7");
	assert.deepEqual(view.reviewers, [
		{ slotIndex: 0, name: "Ana", teamSlug: "rmpe" },
	]);
	assert.equal(view.duplicate, null);
	assert.equal(view.canExecute, true);
	assert.deepEqual(previewAction(view), {
		kind: "assign",
		forceDuplicate: false,
		postsToChat: true,
	});
});

test("flags a duplicate preview and still allows assigning it after a force", () => {
	const view = preview(
		ok({
			...previewBody,
			duplicate: { reviewerName: "Luis", timestamp: 1 },
			canExecute: false,
			warnings: [{ code: "duplicate_pr", message: "Already assigned." }],
		}),
	);
	assert.deepEqual(view.duplicate, { reviewerName: "Luis", timestamp: 1 });
	assert.equal(view.canExecute, false);
	assert.deepEqual(previewAction(view), {
		kind: "assign",
		forceDuplicate: true,
		postsToChat: true,
	});
	assert.deepEqual(view.notices, []);
});

test("cannot assign a preview with no resolved reviewer", () => {
	const view = preview(
		ok({
			...previewBody,
			resolved: [],
			failed: [{ slotIndex: 0, reason: "no_available_reviewers" }],
			canExecute: false,
		}),
	);
	assert.deepEqual(view.failedSlots, [{ slotIndex: 0, reason: "unknown" }]);
	assert.deepEqual(previewAction(view), {
		kind: "blocked",
		reason: "no_reviewers",
	});
});

test("cannot assign without a team, and says so instead of a warning", () => {
	const view = preview(
		ok({
			...previewBody,
			selectedTeam: undefined,
			resolved: [],
			canExecute: false,
			warnings: [{ code: "ambiguous_team", message: "Provide teamSlug." }],
		}),
	);
	assert.deepEqual(previewAction(view), { kind: "blocked", reason: "no_team" });
	assert.deepEqual(view.notices, []);
});

test("does not promise Google Chat without a PR URL", () => {
	const view = preview(
		ok({
			...previewBody,
			normalizedRequest: { ...normalizedRequest, prUrl: undefined },
		}),
	);
	assert.deepEqual(previewAction(view), {
		kind: "assign",
		forceDuplicate: false,
		postsToChat: false,
	});
});

test("shows a failed slot once, not again as a warning", () => {
	const view = preview(
		ok({
			...previewBody,
			failed: [{ slotIndex: 1, reason: "no_candidates" }],
			warnings: [
				{
					code: "no_candidates",
					message: "No valid reviewer candidates.",
					slotIndex: 1,
				},
				{ code: "inferred_pr_url", message: "Inferred from contextUrl." },
				{
					code: "unknown_team",
					message: 'Team "demo-ventas" was not found and was excluded.',
				},
				{ code: "brand_new_warning", message: "Something new." },
			],
		}),
	);
	assert.deepEqual(view.failedSlots, [
		{ slotIndex: 1, reason: "no_candidates" },
	]);
	assert.deepEqual(view.notices, [
		{ code: "inferred_pr_url" },
		{ code: "unknown_team", teamSlug: "demo-ventas" },
		{ code: "other", message: "Something new." },
	]);
});

test("keeps the team slug of a cross-team reviewer", () => {
	const view = preview(
		ok({
			...previewBody,
			resolved: [
				{
					slotIndex: 0,
					reviewer: { _id: "r2", name: "Bea", email: "bea@acme.dev" },
					teamSlug: "platform",
				},
			],
		}),
	);
	assert.equal(view.reviewers[0]?.teamSlug, "platform");
});

test("parses an assignment result", () => {
	const view = parseAssignmentView(
		ok({
			normalizedRequest,
			selectedTeam: { id: "t1", name: "RMPE", slug: "rmpe" },
			assigned: [
				{
					slotIndex: 0,
					reviewer: {
						id: "r1",
						name: "Ana",
						email: "ana@acme.dev",
						teamSlug: "rmpe",
					},
				},
			],
			warnings: [],
			forced: false,
			notificationQueued: true,
			notifiedTeamSlugs: ["rmpe"],
		}),
	);
	assert.deepEqual(view, {
		kind: "assigned",
		team: { name: "RMPE", slug: "rmpe" },
		prUrl: "https://github.com/acme/app/pull/7",
		urgent: false,
		reviewers: [{ slotIndex: 0, name: "Ana", teamSlug: "rmpe" }],
		notices: [],
		notificationQueued: true,
		notifiedTeamSlugs: ["rmpe"],
	});
});

test("parses an error result", () => {
	const view = parseAssignmentView({
		isError: true,
		content: [{ type: "text", text: "{}" }],
		structuredContent: {
			error: { code: "assignment_blocked", message: "Could not execute." },
		},
	});
	assert.deepEqual(view, {
		kind: "error",
		code: "assignment_blocked",
		message: "Could not execute.",
	});
});

test("falls back to the text content for an error without a structured body", () => {
	const view = parseAssignmentView({
		isError: true,
		content: [{ type: "text", text: "Boom" }],
	});
	assert.deepEqual(view, {
		kind: "error",
		code: "request_failed",
		message: "Boom",
	});
});

test("never throws on unexpected results", () => {
	const garbage: CallToolResult[] = [
		{ content: [] },
		ok({}),
		ok({ resolved: "nope" }),
		ok({ resolved: [null, 3, { reviewer: "x" }], normalizedRequest: {} }),
		ok({ assigned: [{ reviewer: null }] }),
		ok({ resolved: [] }),
		{ content: [], structuredContent: { assigned: {} } },
	];
	for (const result of garbage) {
		const view = parseAssignmentView(result);
		assert.ok(["unrecognized", "preview", "assigned"].includes(view.kind));
	}
	assert.deepEqual(parseAssignmentView({ content: [] }), {
		kind: "unrecognized",
	});
	assert.deepEqual(parseAssignmentView(ok({ resolved: "nope" })), {
		kind: "unrecognized",
	});
});

test("buildAssignArgs overrides forceDuplicate and drops notify", () => {
	const view = preview(ok(previewBody));
	const args = buildAssignArgs(view, view.options, { forceDuplicate: true });
	assert.equal(args.forceDuplicate, true);
	assert.equal("notify" in args, false);
	assert.equal("contextUrl" in args, false);
	assert.deepEqual(args.slots, normalizedRequest.slots);
	assert.equal(args.prUrl, normalizedRequest.prUrl);
	assert.equal(
		buildAssignArgs(view, view.options, { forceDuplicate: false })
			.forceDuplicate,
		false,
	);
});

test("buildAssignArgs carries urgent and a valid context link", () => {
	const view = preview(ok(previewBody));
	const args = buildAssignArgs(
		view,
		{
			...view.options,
			urgent: true,
			contextUrl: "  https://acme.atlassian.net/browse/APP-12 ",
		},
		{ forceDuplicate: false },
	);
	assert.equal(args.urgent, true);
	assert.equal(args.contextUrl, "https://acme.atlassian.net/browse/APP-12");
});

test("options come from the normalized request", () => {
	const view = preview(
		ok({
			...previewBody,
			normalizedRequest: {
				...normalizedRequest,
				urgent: true,
				contextUrl: "https://acme.dev/thread",
				additionalTeamSlugs: ["plataforma"],
				crossTeamReview: true,
				slots: [{ strategy: "random" }, { strategy: "random" }],
			},
		}),
	);
	assert.deepEqual(view.options, {
		urgent: true,
		contextUrl: "https://acme.dev/thread",
		reviewerCount: 2,
		teamSlugs: ["plataforma"],
	});
});

test("context links must be http(s), and empty means none", () => {
	assert.deepEqual(parseContextUrl(""), { ok: true });
	assert.deepEqual(parseContextUrl("   "), { ok: true });
	assert.deepEqual(parseContextUrl(" https://acme.dev/x "), {
		ok: true,
		url: "https://acme.dev/x",
	});
	assert.deepEqual(parseContextUrl("acme.dev/x"), { ok: false });
	assert.deepEqual(parseContextUrl("javascript:alert(1)"), { ok: false });
});

test("requestWithOptions resizes slots and keeps the ones the agent named", () => {
	const request = {
		...normalizedRequest,
		excludeTeammates: true,
		slots: [{ strategy: "specific", reviewerId: "r9" }],
	};
	const more = requestWithOptions(request, {
		urgent: false,
		contextUrl: "",
		reviewerCount: 3,
		teamSlugs: ["plataforma"],
	});
	assert.deepEqual(more.slots, [
		{ strategy: "specific", reviewerId: "r9" },
		{ strategy: "random" },
		{ strategy: "random" },
	]);
	assert.deepEqual(more.additionalTeamSlugs, ["plataforma"]);
	assert.equal(more.crossTeamReview, true);
	assert.equal(more.excludeTeammates, true);
	const fewer = requestWithOptions(
		{ ...request, slots: more.slots },
		{ urgent: false, contextUrl: "", reviewerCount: 1, teamSlugs: [] },
	);
	assert.deepEqual(fewer.slots, [{ strategy: "specific", reviewerId: "r9" }]);
	assert.equal(fewer.crossTeamReview, false);
	assert.equal(fewer.excludeTeammates, false);
});

const assigned: AssignedView = {
	kind: "assigned",
	team: { name: "RMPE", slug: "rmpe" },
	prUrl: "https://github.com/acme/app/pull/7",
	urgent: false,
	reviewers: [{ slotIndex: 0, name: "Ana", teamSlug: "rmpe" }],
	notices: [],
	notificationQueued: true,
	notifiedTeamSlugs: ["rmpe"],
};

test("describes the assignment for the model", () => {
	assert.equal(
		describeAssignmentForModel(assigned),
		"The user assigned https://github.com/acme/app/pull/7 from the La Lista card to Ana (team rmpe). A Google Chat message was queued for: rmpe. Do not call la_lista_assign_pr again for this PR.",
	);
});

test("describes a cross-team assignment without a Chat notification", () => {
	const text = describeAssignmentForModel({
		...assigned,
		prUrl: undefined,
		reviewers: [
			{ slotIndex: 0, name: "Ana", teamSlug: "rmpe" },
			{ slotIndex: 1, name: "Bea", teamSlug: "platform" },
		],
		notificationQueued: false,
		notifiedTeamSlugs: [],
	});
	assert.match(
		text,
		/a pull request .* Ana \(team rmpe\) and Bea \(team platform\)/,
	);
	assert.match(text, /Google Chat was not notified/);
});

test("labels PR links and refuses to open anything but http(s)", () => {
	assert.deepEqual(prReference("https://github.com/acme/app/pull/482/files"), {
		href: "https://github.com/acme/app/pull/482/files",
		label: "acme/app#482",
	});
	assert.equal(
		prReference("https://gitlab.com/acme/web/app/-/merge_requests/12")?.label,
		"acme/web/app!12",
	);
	assert.equal(
		prReference("https://bitbucket.org/acme/app/pull-requests/9")?.label,
		"acme/app#9",
	);
	assert.equal(
		prReference("https://example.dev/reviews/31")?.label,
		"example.dev/reviews/31",
	);
	assert.equal(prReference("javascript:alert(1)"), undefined);
	assert.equal(prReference("not a url"), undefined);
	assert.equal(prReference(undefined), undefined);
});

test("groups reviewers by team with the requesting team first", () => {
	assert.deepEqual(
		reviewersByTeam(
			[
				{ slotIndex: 0, name: "Sofía", teamSlug: "pagos" },
				{ slotIndex: 1, name: "Ana", teamSlug: "rmpe" },
				{ slotIndex: 2, name: "Luis" },
			],
			"rmpe",
		),
		[
			{ teamSlug: "rmpe", own: true, names: ["Ana", "Luis"] },
			{ teamSlug: "pagos", own: false, names: ["Sofía"] },
		],
	);
});

const assignedBody = {
	normalizedRequest,
	selectedTeam: { id: "t1", name: "RMPE", slug: "rmpe" },
	assigned: [
		{
			slotIndex: 0,
			reviewer: {
				id: "r1",
				name: "Ana",
				email: "ana@acme.dev",
				teamSlug: "rmpe",
			},
		},
	],
	warnings: [],
	forced: false,
	notificationQueued: true,
	notifiedTeamSlugs: ["rmpe"],
};

function previewCard(body: unknown = previewBody): CardState {
	return reduceCard(INITIAL_CARD_STATE, {
		type: "tool-result",
		result: ok(body),
	});
}

test("the card refuses a second submit while one is in flight", () => {
	const submitting = reduceCard(previewCard(), { type: "submit" });
	assert.equal(submitting.kind, "preview");
	assert.deepEqual(submitting.kind === "preview" && submitting.submission, {
		status: "submitting",
	});
	assert.equal(reduceCard(submitting, { type: "submit" }), submitting);
});

test("the card ignores a result the host sends again after a click", () => {
	const submitting = reduceCard(previewCard(), { type: "submit" });
	assert.equal(
		reduceCard(submitting, { type: "tool-result", result: ok(previewBody) }),
		submitting,
	);
	const assigned = reduceCard(submitting, {
		type: "submit-result",
		result: ok(assignedBody),
	});
	assert.equal(assigned.kind, "assigned");
	assert.equal(
		reduceCard(assigned, { type: "tool-result", result: ok(previewBody) }),
		assigned,
	);
	assert.equal(reduceCard(assigned, { type: "submit" }), assigned);
});

test("a failed click keeps the preview and never submits again", () => {
	const submitting = reduceCard(previewCard(), { type: "submit" });
	const failed = reduceCard(submitting, {
		type: "submit-result",
		result: {
			isError: true,
			content: [{ type: "text", text: "{}" }],
			structuredContent: {
				error: { code: "assignment_blocked", message: "Blocked." },
			},
		},
	});
	assert.equal(failed.kind, "preview");
	assert.deepEqual(failed.kind === "preview" && failed.submission, {
		status: "failed",
		error: { kind: "error", code: "assignment_blocked", message: "Blocked." },
	});
	const thrown = reduceCard(submitting, { type: "submit-error" });
	const uncoded = reduceCard(submitting, {
		type: "submit-result",
		result: { isError: true, content: [{ type: "text", text: "boom" }] },
	});
	for (const unknown of [thrown, uncoded]) {
		assert.equal(unknown.kind, "preview");
		assert.deepEqual(unknown.kind === "preview" && unknown.submission, {
			status: "unknown",
		});
	}
	for (const after of [failed, thrown, uncoded]) {
		assert.equal(reduceCard(after, { type: "submit" }), after);
	}
});

test("the card never submits a preview it cannot assign", () => {
	const blocked = previewCard({
		...previewBody,
		resolved: [],
		failed: [{ slotIndex: 0, reason: "no_candidates" }],
		canExecute: false,
	});
	assert.equal(reduceCard(blocked, { type: "submit" }), blocked);
});

test("tool input shows progress and a cancel ends it", () => {
	const waiting = reduceCard(INITIAL_CARD_STATE, {
		type: "tool-input",
		tool: "la_lista_preview_assignment",
		arguments: { prUrl: "https://github.com/acme/app/pull/7" },
	});
	assert.deepEqual(waiting, {
		kind: "waiting",
		tool: "la_lista_preview_assignment",
		prUrl: "https://github.com/acme/app/pull/7",
	});
	const cancelled = reduceCard(waiting, { type: "tool-cancelled" });
	assert.deepEqual(cancelled, {
		kind: "cancelled",
		prUrl: "https://github.com/acme/app/pull/7",
	});
	assert.equal(
		reduceCard(cancelled, { type: "tool-result", result: ok(previewBody) }),
		cancelled,
	);
});

test("an assignment the model made itself shows as assigned", () => {
	const state = reduceCard(INITIAL_CARD_STATE, {
		type: "tool-result",
		result: ok(assignedBody),
	});
	assert.equal(state.kind, "assigned");
});

function asPreview(state: CardState): PreviewState {
	assert.equal(state.kind, "preview");
	return state as PreviewState;
}

const twoReviewersBody = {
	...previewBody,
	normalizedRequest: {
		...normalizedRequest,
		slots: [{ strategy: "random" }, { strategy: "random" }],
	},
	resolved: [
		...previewBody.resolved,
		{
			slotIndex: 1,
			reviewer: { _id: "r2", name: "Bruno", email: "bruno@acme.dev" },
			teamSlug: "rmpe",
		},
	],
};

test("urgent and the context link change without a new preview", () => {
	const card = previewCard();
	const urgent = asPreview(
		reduceCard(card, { type: "set-urgent", urgent: true }),
	);
	assert.equal(urgent.options.urgent, true);
	assert.deepEqual(urgent.refresh, { status: "idle" });
	const linked = asPreview(
		reduceCard(urgent, { type: "set-context-url", text: "https://acme.dev/t" }),
	);
	assert.equal(linked.options.contextUrl, "https://acme.dev/t");
	assert.deepEqual(linked.refresh, { status: "idle" });
	const submitting = asPreview(reduceCard(linked, { type: "submit" }));
	assert.equal(submitting.submission.status, "submitting");
});

test("an invalid context link keeps the card from assigning", () => {
	const linked = reduceCard(previewCard(), {
		type: "set-context-url",
		text: "not a link",
	});
	assert.equal(reduceCard(linked, { type: "submit" }), linked);
});

test("a reviewer count change waits for a new preview before assigning", () => {
	const loading = asPreview(
		reduceCard(previewCard(), {
			type: "set-reviewer-count",
			count: 2,
			refreshId: 1,
		}),
	);
	assert.deepEqual(loading.refresh, { status: "loading", id: 1 });
	assert.equal(loading.options.reviewerCount, 2);
	assert.equal(reduceCard(loading, { type: "submit" }), loading);

	const refreshed = asPreview(
		reduceCard(loading, {
			type: "refresh-result",
			refreshId: 1,
			result: ok(twoReviewersBody),
		}),
	);
	assert.deepEqual(refreshed.refresh, { status: "idle" });
	assert.deepEqual(
		refreshed.view.reviewers.map((reviewer) => reviewer.name),
		["Ana", "Bruno"],
	);
	assert.deepEqual(
		buildAssignArgs(refreshed.view, refreshed.options, {
			forceDuplicate: false,
		}).slots,
		[{ strategy: "random" }, { strategy: "random" }],
	);
	assert.equal(
		asPreview(reduceCard(refreshed, { type: "submit" })).submission.status,
		"submitting",
	);
});

test("only the latest preview request lands", () => {
	const first = reduceCard(previewCard(), {
		type: "set-reviewer-count",
		count: 2,
		refreshId: 1,
	});
	const second = reduceCard(first, {
		type: "set-reviewer-count",
		count: 3,
		refreshId: 2,
	});
	assert.equal(
		reduceCard(second, {
			type: "refresh-result",
			refreshId: 1,
			result: ok(twoReviewersBody),
		}),
		second,
	);
	assert.equal(
		reduceCard(second, { type: "refresh-error", refreshId: 1 }),
		second,
	);
});

test("going back to the shown options needs no new preview", () => {
	const loading = reduceCard(previewCard(), {
		type: "set-reviewer-count",
		count: 2,
		refreshId: 1,
	});
	const back = asPreview(
		reduceCard(loading, { type: "set-reviewer-count", count: 1, refreshId: 2 }),
	);
	assert.deepEqual(back.refresh, { status: "idle" });
	assert.equal(
		asPreview(reduceCard(back, { type: "submit" })).submission.status,
		"submitting",
	);
});

test("a failed preview request blocks assigning until a retry succeeds", () => {
	const loading = reduceCard(previewCard(), {
		type: "toggle-team",
		slug: "plataforma",
		refreshId: 1,
	});
	const failed = asPreview(
		reduceCard(loading, { type: "refresh-error", refreshId: 1 }),
	);
	assert.deepEqual(failed.refresh, { status: "failed", id: 1 });
	assert.equal(reduceCard(failed, { type: "submit" }), failed);
	const retrying = asPreview(
		reduceCard(failed, { type: "retry-refresh", refreshId: 2 }),
	);
	assert.deepEqual(retrying.refresh, { status: "loading", id: 2 });
	const errorResult = asPreview(
		reduceCard(retrying, {
			type: "refresh-result",
			refreshId: 2,
			result: { isError: true, content: [{ type: "text", text: "x" }] },
		}),
	);
	assert.deepEqual(errorResult.refresh, { status: "failed", id: 2 });
});

test("options lock once the person presses assign", () => {
	const submitting = reduceCard(previewCard(), { type: "submit" });
	for (const event of [
		{ type: "set-urgent", urgent: true },
		{ type: "set-context-url", text: "https://acme.dev" },
		{ type: "set-reviewer-count", count: 2, refreshId: 1 },
		{ type: "toggle-team", slug: "plataforma", refreshId: 1 },
		{ type: "open-teams" },
		{ type: "open-context" },
	] as const) {
		assert.equal(reduceCard(submitting, event), submitting, event.type);
	}
});

test("the reviewer count stays between one and five", () => {
	const card = previewCard();
	assert.equal(
		reduceCard(card, { type: "set-reviewer-count", count: 0, refreshId: 1 }),
		card,
	);
	const max = asPreview(
		reduceCard(card, { type: "set-reviewer-count", count: 9, refreshId: 1 }),
	);
	assert.equal(max.options.reviewerCount, 5);
});

test("other teams load once and come from get_context", () => {
	const opening = asPreview(reduceCard(previewCard(), { type: "open-teams" }));
	assert.deepEqual(opening.targets, { status: "loading" });
	assert.equal(reduceCard(opening, { type: "open-teams" }), opening);
	const ready = asPreview(
		reduceCard(opening, {
			type: "teams-result",
			result: ok({
				accessibleTeams: [],
				crossTeamTargets: [
					{ id: "t2", name: "Plataforma", slug: "plataforma" },
				],
			}),
		}),
	);
	assert.deepEqual(ready.targets, {
		status: "ready",
		teams: [{ name: "Plataforma", slug: "plataforma" }],
	});
	assert.equal(
		parseCrossTeamTargets({ isError: true, content: [] }),
		undefined,
	);
});

test("describes the person's edits for the model", () => {
	const view = preview(ok(twoReviewersBody));
	assert.equal(
		describeOptionsForModel(view, {
			urgent: true,
			contextUrl: "https://acme.dev/t",
			reviewerCount: 2,
			teamSlugs: [],
		}),
		"In the La Lista card the user set this assignment to 2 reviewers, only from their own team, marked urgent, context link https://acme.dev/t. Up next: Ana (team rmpe) and Bruno (team rmpe). The card's button assigns it, so wait for the user and do not call la_lista_assign_pr with the earlier arguments.",
	);
});

const contextBody = {
	accessibleTeams: [{ id: "t1", name: "RMPE", slug: "rmpe" }],
	selectedTeam: { id: "t1", name: "RMPE", slug: "rmpe" },
	crossTeamTargets: [],
	reviewers: [
		{
			id: "r1",
			name: "Ana",
			email: "a@acme.dev",
			assignmentCount: 4,
			effectiveIsAbsent: false,
			tags: [],
		},
		{
			id: "r2",
			name: "Bruno",
			email: "b@acme.dev",
			assignmentCount: 2,
			effectiveIsAbsent: false,
			tags: [],
		},
		{
			id: "r3",
			name: "Carla",
			email: "c@acme.dev",
			assignmentCount: 1,
			effectiveIsAbsent: true,
			tags: [],
		},
		{
			id: "r4",
			name: "Diego",
			email: "d@acme.dev",
			assignmentCount: 0,
			effectiveIsAbsent: false,
			excludedFromReviewPool: true,
			tags: [],
		},
		{
			id: "r5",
			name: "Elena",
			email: "e@acme.dev",
			assignmentCount: 2,
			effectiveIsAbsent: false,
			tags: [],
		},
	],
	tags: [],
	nextReviewerHints: {
		regular: {
			id: "r5",
			name: "Elena",
			email: "e@acme.dev",
			assignmentCount: 2,
		},
		byTag: [],
	},
	recentAssignments: [
		{
			prUrl: "https://github.com/acme/app/pull/6",
			reviewerName: "Ana",
			timestamp: 1000,
			urgent: true,
			source: "ui",
		},
	],
	duplicate: null,
	warnings: [],
};

test("parses the team context: next first, the rotation by count, away apart", () => {
	const view = parseAssignmentView(ok(contextBody));
	assert.equal(view.kind, "team");
	if (view.kind !== "team") return;
	assert.equal(view.next, "Elena");
	assert.deepEqual(view.available, [
		{ name: "Elena", count: 2 },
		{ name: "Bruno", count: 2 },
		{ name: "Ana", count: 4 },
	]);
	assert.deepEqual(view.absent, ["Carla"]);
	assert.deepEqual(view.recent, [
		{
			prUrl: "https://github.com/acme/app/pull/6",
			reviewerName: "Ana",
			timestamp: 1000,
			urgent: true,
		},
	]);
	const state = reduceCard(INITIAL_CARD_STATE, {
		type: "tool-result",
		result: ok(contextBody),
	});
	assert.equal(state.kind, "team");
});

test("a token with several teams and none chosen shows the team list", () => {
	const view = parseAssignmentView(
		ok({
			...contextBody,
			selectedTeam: null,
			reviewers: [],
			nextReviewerHints: { regular: null, byTag: [] },
		}),
	);
	assert.equal(view.kind, "team");
	if (view.kind !== "team") return;
	assert.equal(view.team, undefined);
	assert.deepEqual(view.accessibleTeams, [{ name: "RMPE", slug: "rmpe" }]);
});

test("reordering the same teams asks for a new preview", () => {
	const card = asPreview(
		previewCard({
			...previewBody,
			normalizedRequest: {
				...normalizedRequest,
				crossTeamReview: true,
				additionalTeamSlugs: ["b", "c"],
			},
		}),
	);
	const removed = reduceCard(card, {
		type: "toggle-team",
		slug: "b",
		refreshId: 1,
	});
	const readded = asPreview(
		reduceCard(removed, { type: "toggle-team", slug: "b", refreshId: 2 }),
	);
	assert.deepEqual(readded.options.teamSlugs, ["c", "b"]);
	assert.deepEqual(readded.refresh, { status: "loading", id: 2 });
	assert.equal(reduceCard(readded, { type: "submit" }), readded);
});

test("new previews start from the agent's request, so undoing an edit restores it", () => {
	const named = {
		...normalizedRequest,
		excludeTeammates: true,
		slots: [
			{ strategy: "specific", reviewerId: "ana" },
			{ strategy: "specific", reviewerId: "bruno" },
		],
	};
	const card = asPreview(
		previewCard({ ...twoReviewersBody, normalizedRequest: named }),
	);
	const fewer = asPreview(
		reduceCard(card, { type: "set-reviewer-count", count: 1, refreshId: 1 }),
	);
	const landed = asPreview(
		reduceCard(fewer, {
			type: "refresh-result",
			refreshId: 1,
			result: ok({
				...previewBody,
				normalizedRequest: { ...named, slots: [named.slots[0]] },
			}),
		}),
	);
	assert.deepEqual(landed.base, named);
	assert.deepEqual(
		requestWithOptions(landed.base, { ...landed.options, reviewerCount: 2 })
			.slots,
		named.slots,
	);
});

test("an extra reviewer draws from the same tag as the last slot", () => {
	const request = {
		...normalizedRequest,
		slots: [{ strategy: "tag_random_other", tagId: "frontend" }],
	};
	assert.deepEqual(
		requestWithOptions(request, {
			urgent: false,
			contextUrl: "",
			reviewerCount: 2,
			teamSlugs: [],
		}).slots,
		[
			{ strategy: "tag_random_other", tagId: "frontend" },
			{ strategy: "tag_random_other", tagId: "frontend" },
		],
	);
});

test("a context link the person cannot see never blocks the click", () => {
	const hidden = previewCard({
		...previewBody,
		normalizedRequest: {
			...normalizedRequest,
			prUrl: undefined,
			contextUrl: "acme.dev/thread",
		},
	});
	const submitting = asPreview(reduceCard(hidden, { type: "submit" }));
	assert.equal(submitting.submission.status, "submitting");
	assert.equal(
		buildAssignArgs(submitting.view, submitting.options, {
			forceDuplicate: false,
		}).contextUrl,
		"acme.dev/thread",
		"the agent's link goes back untouched",
	);
});

test("an extra reviewer reuses the last tag strategy even after a named slot", () => {
	const request = {
		...normalizedRequest,
		slots: [
			{ strategy: "tag_random_other", tagId: "frontend" },
			{ strategy: "specific", reviewerId: "ana" },
		],
	};
	const { slots } = requestWithOptions(request, {
		urgent: false,
		contextUrl: "",
		reviewerCount: 3,
		teamSlugs: [],
	}) as { slots: unknown[] };
	assert.deepEqual(slots.at(-1), {
		strategy: "tag_random_other",
		tagId: "frontend",
	});
});

test("fewer reviewers drops round-robin picks before a named one, and more brings them back", () => {
	const request = {
		...normalizedRequest,
		slots: [
			{ strategy: "random" },
			{ strategy: "specific", reviewerId: "ana" },
		],
	};
	const options = {
		urgent: false,
		contextUrl: "",
		reviewerCount: 1,
		teamSlugs: [],
	};
	assert.deepEqual(requestWithOptions(request, options).slots, [
		{ strategy: "specific", reviewerId: "ana" },
	]);
	assert.deepEqual(
		requestWithOptions(request, { ...options, reviewerCount: 2 }).slots,
		request.slots,
	);
});

test("away lists everyone away, tag-only reviewers included", () => {
	const view = parseAssignmentView(
		ok({
			...contextBody,
			reviewers: [
				...contextBody.reviewers,
				{
					id: "r6",
					name: "Fabián",
					email: "f@acme.dev",
					assignmentCount: 0,
					effectiveIsAbsent: true,
					excludedFromReviewPool: true,
					tags: ["t1"],
				},
			],
		}),
	);
	assert.equal(view.kind, "team");
	if (view.kind !== "team") return;
	assert.deepEqual(view.absent, ["Carla", "Fabián"]);
});
