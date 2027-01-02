import assert from "node:assert/strict";
import test from "node:test";
import { resolveAssignmentPreview } from "../../components/pr-review/assignment/resolveAssignmentPreview";
import {
	countRegularAssignmentsUntilReviewer,
	resolveAssignmentSlots,
} from "../../lib/assignmentResolver";
import { applyPartTimeCatchUp } from "../../lib/partTimeCatchUp";
import { rotationQueue } from "../../lib/rotationOrder";

const partTime = { workingDays: ["monday" as const, "tuesday" as const] };

type Reviewer = {
	_id: string;
	name: string;
	assignmentCount: number;
	createdAt: number;
	effectiveIsAbsent: boolean;
	tags: string[];
	partTimeSchedule?: typeof partTime;
	excludedFromReviewPool?: boolean;
};

const reviewer = (
	id: string,
	assignmentCount: number,
	createdAt: number,
	overrides: Partial<Reviewer> = {},
): Reviewer => ({
	_id: id,
	name: id,
	assignmentCount,
	createdAt,
	effectiveIsAbsent: false,
	tags: [],
	...overrides,
});

const isAbsent = (candidate: Reviewer) => candidate.effectiveIsAbsent;
const counts = (reviewers: Reviewer[]) =>
	Object.fromEntries(reviewers.map((r) => [r._id, r.assignmentCount]));

test("raises only available, non-excluded part-time reviewers below the full-time minimum", () => {
	const reviewers = [
		reviewer("full-a", 5, 1),
		reviewer("full-b", 7, 2),
		reviewer("part-behind", 2, 3, { partTimeSchedule: partTime }),
		reviewer("part-ahead", 9, 4, { partTimeSchedule: partTime }),
		reviewer("part-absent", 1, 5, {
			partTimeSchedule: partTime,
			effectiveIsAbsent: true,
		}),
		reviewer("part-excluded", 0, 6, {
			partTimeSchedule: partTime,
			excludedFromReviewPool: true,
		}),
		reviewer("full-excluded", 0, 7, { excludedFromReviewPool: true }),
	];

	const result = applyPartTimeCatchUp(reviewers, isAbsent);

	assert.deepEqual(counts(result.reviewers), {
		"full-a": 5,
		"full-b": 7,
		"part-behind": 5,
		"part-ahead": 9,
		"part-absent": 1,
		"part-excluded": 0,
		"full-excluded": 0,
	});
	assert.deepEqual([...result.raisedCountsById], [["part-behind", 5]]);
	assert.equal(reviewers[2]?.assignmentCount, 2, "does not mutate its input");
});

test("without full-time reviewers the baseline is zero and nothing is raised", () => {
	const result = applyPartTimeCatchUp(
		[reviewer("part", 0, 1, { partTimeSchedule: partTime })],
		isAbsent,
	);

	assert.equal(result.raisedCountsById.size, 0);
	assert.equal(result.reviewers[0]?.assignmentCount, 0);
});

test("a part-time schedule with no working days counts as full-time", () => {
	const result = applyPartTimeCatchUp(
		[
			reviewer("blank", 3, 1, { partTimeSchedule: { workingDays: [] } }),
			reviewer("part", 0, 2, { partTimeSchedule: partTime }),
		],
		isAbsent,
	);

	assert.deepEqual(counts(result.reviewers), { blank: 3, part: 3 });
});

const stored = [
	reviewer("ana", 2, 20, { partTimeSchedule: partTime }),
	reviewer("bruno", 5, 10),
];

const pickedByAssignment = (reviewers: Reviewer[], tagId?: string) =>
	resolveAssignmentSlots({
		mode: tagId ? "tag" : "regular",
		selectedTagId: tagId,
		slots: [{ strategy: "random" }],
		reviewers: applyPartTimeCatchUp(reviewers, isAbsent).reviewers,
	}).resolved.map((slot) => slot.reviewer._id);

/** What an assignment leaves stored: the catch-up, then one more for the pick. */
const afterAssigning = (team: Reviewer[], picked: string | undefined) =>
	applyPartTimeCatchUp(team, isAbsent).reviewers.map((item) =>
		item._id === picked
			? { ...item, assignmentCount: item.assignmentCount + 1 }
			: item,
	);

test("the newest part-time reviewer gets one turn per round", () => {
	for (const startingCount of [0, 5]) {
		let team = [
			reviewer("ana", 5, 1),
			reviewer("bruno", 5, 2),
			reviewer("carla", 5, 3),
			reviewer("part", startingCount, 4, { partTimeSchedule: partTime }),
		];
		const turns: string[] = [];
		for (let turn = 0; turn < 8; turn++) {
			const [picked] = pickedByAssignment(team);
			assert.ok(picked);
			turns.push(picked);
			team = afterAssigning(team, picked);
		}
		assert.deepEqual(
			turns,
			["ana", "bruno", "carla", "part", "ana", "bruno", "carla", "part"],
			`starting at ${startingCount}`,
		);
	}
});

const mixedTeam = [
	reviewer("ana", 7, 1, { tags: ["api"] }),
	reviewer("bruno", 5, 2),
	// Same join time as Bruno, as imported teams have: the list order decides.
	reviewer("carla", 6, 2),
	reviewer("away", 9, 3, { effectiveIsAbsent: true }),
	reviewer("part", 0, 4, { partTimeSchedule: partTime, tags: ["api"] }),
];

test("the rotation order names who each assignment picks, in general and by tag", () => {
	for (const tagId of [undefined, "api"]) {
		let team = mixedTeam;
		for (let turn = 0; turn < 10; turn++) {
			const [picked] = pickedByAssignment(team, tagId);
			assert.equal(
				rotationQueue(team, { tagId })[0]?.reviewer._id,
				picked,
				`turn ${turn}, tag ${tagId}`,
			);
			team = afterAssigning(team, picked);
		}
	}
});

test("the rotation order compares with the whole team and keeps the stored rows", () => {
	// By tag only Ana (7) and the part-time person remain, but the catch-up goes
	// to the team's minimum, 5: raised to Ana's 7 they would lose the tie.
	assert.deepEqual(
		rotationQueue(mixedTeam, { tagId: "api" }).map((turn) => [
			turn.reviewer._id,
			turn.count,
			turn.reviewer.assignmentCount,
		]),
		[
			["part", 5, 0],
			["ana", 7, 7],
		],
	);
	assert.deepEqual(
		rotationQueue(mixedTeam, { excludedIds: ["bruno", undefined] }).map(
			(turn) => turn.reviewer._id,
		),
		["part", "carla", "ana"],
	);
});

test("the turns left match the assignments that really happen first", () => {
	for (const { _id } of rotationQueue(mixedTeam).map((turn) => turn.reviewer)) {
		let team = mixedTeam;
		let turns = 0;
		for (;;) {
			const [picked] = pickedByAssignment(team);
			if (picked === _id) break;
			team = afterAssigning(team, picked);
			turns++;
		}
		assert.equal(
			countRegularAssignmentsUntilReviewer(mixedTeam, _id),
			turns,
			_id,
		);
	}
});

test("the card names the pick, also in the teams it asks", () => {
	const named = (slots: Array<{ teamSlug?: string }>) =>
		resolveAssignmentPreview({
			mode: "regular",
			slotConfigs: slots.map((slot, index) => ({
				id: `s${index}`,
				strategy: "random",
				...slot,
			})),
			reviewers: stored,
			tags: [],
			reasonMessages: {},
			sourceTeamSlug: "team",
			reviewersByTeam: new Map([
				["team", stored],
				[
					"other",
					[
						reviewer("carla", 9, 30),
						reviewer("part", 0, 40, { partTimeSchedule: partTime }),
					],
				],
			]),
		} as never).resolved.map((slot) => slot.reviewer._id as string);

	assert.deepEqual(named([{}]), ["bruno"]);
	assert.deepEqual(named([{}, { teamSlug: "other" }]), ["bruno", "carla"]);
});

type Preview = {
	body?: { resolved: Array<{ reviewer: { _id: string } }> };
};

// Runs the real previewAgentAssignment against a fake Convex deployment that
// serves `reviewersByTeam`, so the preview's own wiring is what gets tested.
async function previewPicks(
	reviewersByTeam: Record<string, Reviewer[]>,
	input: Record<string, unknown> = {},
) {
	process.env.NEXT_PUBLIC_CONVEX_URL = "https://fake.convex.cloud";
	const realFetch = globalThis.fetch;
	globalThis.fetch = (async (_url: unknown, init?: { body?: string }) => {
		const { path, args } = JSON.parse(init?.body ?? "{}");
		const [{ teamSlug }] = args;
		const value =
			path === "queries:getReviewers" ? (reviewersByTeam[teamSlug] ?? []) : [];
		return new Response(JSON.stringify({ status: "success", value }), {
			status: 200,
			headers: { "content-type": "application/json" },
		});
	}) as typeof fetch;
	try {
		const { previewAgentAssignment } = await import("../../lib/agent-api");
		const preview = (await previewAgentAssignment(
			{
				tokenId: "token" as never,
				tokenHash: "hash",
				userTokenIdentifier: "user",
				teams: [
					{ id: "t1" as never, name: "Team", slug: "team" },
					{ id: "t2" as never, name: "Other", slug: "other" },
				],
			},
			{ teamSlug: "team", slots: [{ strategy: "random" }], ...input } as never,
		)) as Preview;
		return preview.body?.resolved.map((slot) => slot.reviewer._id);
	} finally {
		globalThis.fetch = realFetch;
	}
}

test("the preview names the reviewer the assignment will pick when a part-time reviewer catches up", async () => {
	// Ana is part-time and behind; Bruno is full-time, older, and ahead. The
	// mutation raises Ana to Bruno's count before resolving, so age breaks the
	// tie in Bruno's favor. Stored counts alone would name Ana.
	const rawPick = resolveAssignmentSlots({
		mode: "regular",
		slots: [{ strategy: "random" }],
		reviewers: stored,
	}).resolved.map((slot) => slot.reviewer._id);
	assert.deepEqual(rawPick, ["ana"], "stored counts pick Ana");

	assert.deepEqual(pickedByAssignment(stored), ["bruno"]);
	assert.deepEqual(await previewPicks({ team: stored }), ["bruno"]);
});

test("the preview leaves counts alone when the assignment skips the catch-up", async () => {
	// A cross-team assignment never raises counts, so Ana stays the pick.
	assert.deepEqual(
		await previewPicks(
			{ team: stored, other: [reviewer("carla", 9, 30)] },
			{ crossTeamReview: true, additionalTeamSlugs: ["other"] },
		),
		["ana"],
	);
});

test("the team context names the reviewer the assignment will pick", async () => {
	process.env.NEXT_PUBLIC_CONVEX_URL = "https://fake.convex.cloud";
	const realFetch = globalThis.fetch;
	globalThis.fetch = (async (_url: unknown, init?: { body?: string }) => {
		const { path } = JSON.parse(init?.body ?? "{}");
		const value =
			path === "queries:getReviewers"
				? stored
				: path === "queries:getAssignmentFeed"
					? {
							items: [
								{ reviewerName: "Ana", timestamp: 3, skipped: true },
								{ reviewerName: "Bruno", timestamp: 2 },
							],
						}
					: [];
		return new Response(JSON.stringify({ status: "success", value }), {
			status: 200,
			headers: { "content-type": "application/json" },
		});
	}) as typeof fetch;
	try {
		const { buildAgentContextResponse } = await import("../../lib/agent-api");
		const context = await buildAgentContextResponse(
			{
				tokenId: "token" as never,
				tokenHash: "hash",
				userTokenIdentifier: "user",
				teams: [{ id: "t1" as never, name: "Team", slug: "team" }],
			},
			{ teamSlug: "team" },
		);
		assert.ok("body" in context);
		assert.equal(context.body.nextReviewerHints.regular?.id, "bruno");
		assert.deepEqual(
			context.body.reviewers.map((item) => [item.id, item.assignmentCount]),
			[
				["ana", 2],
				["bruno", 5],
			],
			"the summaries keep the stored counts",
		);
		assert.deepEqual(
			context.body.recentAssignments.map((item) => item.reviewerName),
			["Bruno"],
			"a skipped turn is not an assignment",
		);
	} finally {
		globalThis.fetch = realFetch;
	}
});
