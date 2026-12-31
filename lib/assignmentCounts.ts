import {
	normalizePartTimeSchedule,
	type PartTimeSchedule,
} from "./reviewerAvailability";
import { isExcludedFromReviewPool } from "./reviewerEligibility";

/**
 * `isAbsent` is the stored flag, not today's effective availability: these
 * numbers must not change with the weekday of a part-time schedule.
 */
type CountedReviewer = {
	assignmentCount: number;
	isAbsent: boolean;
	excludedFromReviewPool?: boolean;
	partTimeSchedule?: PartTimeSchedule;
};

/** Where a new member's count starts: the team's typical count, or 0. */
export type StartingCount = "typical" | "zero";

function getRotationPool(
	reviewers: readonly CountedReviewer[],
): CountedReviewer[] {
	const included = reviewers.filter(
		(reviewer) => !isExcludedFromReviewPool(reviewer),
	);
	const present = included.filter((reviewer) => !reviewer.isAbsent);
	return present.length > 0 ? present : included;
}

/** The highest count that more than half of the rotation has reached. */
export function getTypicalAssignmentCount(
	reviewers: readonly CountedReviewer[],
): number {
	const counts = getRotationPool(reviewers)
		.map((reviewer) => reviewer.assignmentCount)
		.sort((a, b) => a - b);
	return counts[Math.floor((counts.length - 1) / 2)] ?? 0;
}

/**
 * What the monthly lowering takes off every count. Part-time reviewers run
 * behind and get raised to the full-time minimum (see partTimeCatchUp.ts), so
 * they only set the base when nobody works full time.
 */
export function getMonthlyBaseCount(
	reviewers: readonly CountedReviewer[],
): number {
	const pool = getRotationPool(reviewers);
	const fullTime = pool.filter(
		(reviewer) =>
			normalizePartTimeSchedule(reviewer.partTimeSchedule) === undefined,
	);
	const counted = fullTime.length > 0 ? fullTime : pool;
	if (counted.length === 0) return 0;
	return Math.min(...counted.map((reviewer) => reviewer.assignmentCount));
}

export function lowerCount(count: number, base: number): number {
	return Math.max(0, count - base);
}
