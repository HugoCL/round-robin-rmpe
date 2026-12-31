import assert from "node:assert/strict";
import test from "node:test";
import {
	getMonthlyBaseCount,
	getTypicalAssignmentCount,
	lowerCount,
} from "../../lib/assignmentCounts";

const partTimeSchedule = { workingDays: ["monday" as const] };

type Reviewer = Parameters<typeof getTypicalAssignmentCount>[0][number];

const reviewer = (
	assignmentCount: number,
	overrides: Partial<Reviewer> = {},
): Reviewer => ({ assignmentCount, isAbsent: false, ...overrides });

const team = (...counts: number[]) => counts.map((count) => reviewer(count));

const lowerAll = (reviewers: Reviewer[]) => {
	const base = getMonthlyBaseCount(reviewers);
	return reviewers.map((r) => lowerCount(r.assignmentCount, base));
};

test("the typical count is the highest one more than half of the team has reached", () => {
	const cases: Array<[number[], number]> = [
		[[5, 5, 6, 6, 7, 20], 6],
		[[1, 3, 5, 9, 20], 5],
		[[10, 10, 10, 2], 10],
		[[4], 4],
		[[], 0],
		[[4, 20], 4],
		[[20, 7, 6, 5, 6, 5], 6],
		[[100, 9, 20], 20],
	];
	for (const [counts, expected] of cases) {
		assert.equal(
			getTypicalAssignmentCount(team(...counts)),
			expected,
			`[${counts}]`,
		);
	}
});

test("the typical count ignores people out of the rotation or absent", () => {
	assert.equal(
		getTypicalAssignmentCount([
			reviewer(0, { excludedFromReviewPool: true }),
			...team(30, 31, 32),
		]),
		31,
	);
	assert.equal(
		getTypicalAssignmentCount([
			reviewer(0, { isAbsent: true }),
			reviewer(1, { isAbsent: true }),
			...team(8, 9, 9),
		]),
		9,
	);
});

test("the typical count includes part-time people, whatever day it is", () => {
	assert.equal(
		getTypicalAssignmentCount([
			reviewer(3, { partTimeSchedule }),
			reviewer(4, { partTimeSchedule }),
			reviewer(8),
		]),
		4,
	);
});

test("with everyone absent, both numbers come from whoever is in the rotation", () => {
	const reviewers = [
		reviewer(0, { isAbsent: true, excludedFromReviewPool: true }),
		reviewer(4, { isAbsent: true }),
		reviewer(6, { isAbsent: true }),
		reviewer(7, { isAbsent: true }),
	];
	assert.equal(getTypicalAssignmentCount(reviewers), 6);
	assert.equal(getMonthlyBaseCount(reviewers), 4);
});

test("a team with nobody in the rotation gives 0 for both numbers", () => {
	const excluded = [reviewer(12, { excludedFromReviewPool: true })];
	assert.equal(getTypicalAssignmentCount(excluded), 0);
	assert.equal(getMonthlyBaseCount(excluded), 0);
	assert.equal(getMonthlyBaseCount([]), 0);
});

test("the monthly base is the lowest full-time count in the rotation", () => {
	assert.equal(
		getMonthlyBaseCount([
			reviewer(1, { excludedFromReviewPool: true }),
			reviewer(2, { isAbsent: true }),
			reviewer(3, { partTimeSchedule }),
			...team(6, 5, 9),
		]),
		5,
	);
});

test("the monthly base falls back to part-time people when nobody else is there", () => {
	assert.equal(
		getMonthlyBaseCount([
			reviewer(1, { isAbsent: true }),
			reviewer(3, { partTimeSchedule }),
			reviewer(5, { partTimeSchedule }),
		]),
		3,
	);
});

test("a schedule without working days counts as full time", () => {
	assert.equal(
		getMonthlyBaseCount([
			reviewer(2, { partTimeSchedule: { workingDays: [] } }),
			reviewer(5),
		]),
		2,
	);
});

test("lowering keeps every gap among the people at or above the base", () => {
	assert.deepEqual(lowerAll(team(30, 31, 31, 35)), [0, 1, 1, 5]);
});

test("lowering stops at 0 for the people below the base", () => {
	assert.deepEqual(
		lowerAll([
			reviewer(3, { partTimeSchedule }),
			reviewer(4, { isAbsent: true }),
			reviewer(0, { excludedFromReviewPool: true }),
			...team(6, 8),
		]),
		[0, 0, 0, 0, 2],
	);
});

test("lowering changes nothing when someone in the rotation is already at 0", () => {
	assert.deepEqual(lowerAll(team(0, 2, 5)), [0, 2, 5]);
});

test("on any team, nobody goes below 0 and order and gaps hold from the base up", () => {
	let state = 7;
	const next = (max: number) => {
		state = (state * 48271) % 2147483647;
		return state % max;
	};
	for (let round = 0; round < 500; round++) {
		const reviewers = Array.from({ length: next(9) }, () =>
			reviewer(next(40), {
				isAbsent: next(4) === 0,
				excludedFromReviewPool: next(5) === 0,
				partTimeSchedule: next(3) === 0 ? partTimeSchedule : undefined,
			}),
		);
		const base = getMonthlyBaseCount(reviewers);
		const before = reviewers.map((r) => r.assignmentCount);
		const after = lowerAll(reviewers);
		for (const [i, count] of after.entries()) {
			assert.ok(count >= 0);
			for (const [j, other] of after.entries()) {
				if (before[i] <= before[j]) assert.ok(count <= other);
				if (before[i] >= base && before[j] >= base) {
					assert.equal(other - count, before[j] - before[i]);
				}
			}
		}
	}
});
