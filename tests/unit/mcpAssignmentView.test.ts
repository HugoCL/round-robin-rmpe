import assert from "node:assert/strict";
import test from "node:test";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import {
	type AssignedView,
	buildAssignArgs,
	canAssign,
	describeAssignmentForModel,
	type PreviewView,
	parseAssignmentView,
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
	assert.equal(view.duplicate, false);
	assert.equal(view.canExecute, true);
	assert.equal(canAssign(view), true);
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
	assert.equal(view.duplicate, true);
	assert.equal(view.canExecute, false);
	assert.equal(canAssign(view), true);
	assert.deepEqual(view.warnings, [
		{
			code: "duplicate_pr",
			message: "Already assigned.",
			slotIndex: undefined,
		},
	]);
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
	assert.deepEqual(view.failedSlots, [
		{ slotIndex: 0, reason: "no_available_reviewers" },
	]);
	assert.equal(canAssign(view), false);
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
		reviewers: [
			{ slotIndex: 0, name: "Ana", email: "ana@acme.dev", teamSlug: "rmpe" },
		],
		warnings: [],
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
	reviewers: [{ slotIndex: 0, name: "Ana", teamSlug: "rmpe" }],
	warnings: [],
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
