import assert from "node:assert/strict";
import test from "node:test";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import {
	type CardState,
	INITIAL_CARD_STATE,
	reduceCard,
} from "../../mcp-apps/assignment/card";
import {
	type AssignedView,
	buildAssignArgs,
	describeAssignmentForModel,
	type PreviewView,
	parseAssignmentView,
	previewAction,
	prReference,
	reviewersByTeam,
} from "../../mcp-apps/assignment/model";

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
		{ slotIndex: 0, name: "Ana", email: "ana@acme.dev", teamSlug: "rmpe" },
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
		reviewers: [
			{ slotIndex: 0, name: "Ana", email: "ana@acme.dev", teamSlug: "rmpe" },
		],
		notices: [],
		forced: false,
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
	const args = buildAssignArgs(view, { forceDuplicate: true });
	assert.equal(args.forceDuplicate, true);
	assert.equal("notify" in args, false);
	assert.deepEqual(args.slots, normalizedRequest.slots);
	assert.equal(args.prUrl, normalizedRequest.prUrl);
	assert.equal(
		buildAssignArgs(view, { forceDuplicate: false }).forceDuplicate,
		false,
	);
});

const assigned: AssignedView = {
	kind: "assigned",
	team: { name: "RMPE", slug: "rmpe" },
	prUrl: "https://github.com/acme/app/pull/7",
	urgent: false,
	reviewers: [{ slotIndex: 0, name: "Ana", teamSlug: "rmpe" }],
	notices: [],
	forced: false,
	notificationQueued: true,
	notifiedTeamSlugs: ["rmpe"],
};

test("describes the assignment for the model", () => {
	assert.equal(
		describeAssignmentForModel(assigned),
		"The user assigned https://github.com/acme/app/pull/7 from the La Lista card to Ana (team rmpe). Google Chat was notified for: rmpe. Do not call la_lista_assign_pr again for this PR.",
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
	assert.equal(assigned.kind === "assigned" && assigned.fromCard, true);
	assert.equal(
		reduceCard(assigned, { type: "tool-result", result: ok(previewBody) }),
		assigned,
	);
	assert.equal(reduceCard(assigned, { type: "submit" }), assigned);
});

test("a failed click keeps the preview, and retries only what could work", () => {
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
	const thrown = reduceCard(submitting, {
		type: "submit-error",
		message: "Timed out",
	});
	assert.equal(thrown.kind === "preview" && thrown.submission.status, "failed");
	assert.equal(
		reduceCard(failed, { type: "submit" }),
		failed,
		"a blocked preview cannot work on a retry",
	);
	const retry = reduceCard(thrown, { type: "submit" });
	assert.equal(
		retry.kind === "preview" && retry.submission.status,
		"submitting",
	);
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
	assert.equal(state.kind === "assigned" && state.fromCard, false);
});
