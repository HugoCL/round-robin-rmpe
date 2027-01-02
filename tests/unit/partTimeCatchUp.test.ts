import assert from "node:assert/strict";
import test from "node:test";
import { resolveAssignmentSlots } from "../../lib/assignmentResolver";
import { applyPartTimeCatchUp } from "../../lib/partTimeCatchUp";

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

const pickedByAssignment = (reviewers: Reviewer[]) =>
	resolveAssignmentSlots({
		mode: "regular",
		slots: [{ strategy: "random" }],
		reviewers: applyPartTimeCatchUp(reviewers, isAbsent).reviewers,
	}).resolved.map((slot) => slot.reviewer._id);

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
			team = applyPartTimeCatchUp(team, isAbsent).reviewers.map((item) =>
				item._id === picked
					? { ...item, assignmentCount: item.assignmentCount + 1 }
					: item,
			);
		}
		assert.deepEqual(
			turns,
			["ana", "bruno", "carla", "part", "ana", "bruno", "carla", "part"],
			`starting at ${startingCount}`,
		);
	}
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
