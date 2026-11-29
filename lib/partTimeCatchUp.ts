import {
	normalizePartTimeSchedule,
	type PartTimeSchedule,
} from "./reviewerAvailability";
import { isExcludedFromReviewPool } from "./reviewerEligibility";

/**
 * Part-time reviewers work fewer days, so their assignment count falls behind.
 * Before a single-team assignment, every available part-time reviewer below the
 * lowest count among the team's full-time reviewers is raised to that count.
 * The assignment mutation persists the raised counts and the agent preview
 * applies the same function without persisting, so both pick the same reviewer.
 */
type CatchUpReviewer = {
	_id: unknown;
	assignmentCount: number;
	partTimeSchedule?: PartTimeSchedule;
	excludedFromReviewPool?: boolean;
};

export function getMinAssignmentCountAmongNonPartTimeReviewers(
	reviewers: Array<Omit<CatchUpReviewer, "_id">>,
): number {
	const nonPartTimeReviewers = reviewers.filter(
		(reviewer) =>
			normalizePartTimeSchedule(reviewer.partTimeSchedule) === undefined &&
			!isExcludedFromReviewPool(reviewer),
	);
	if (nonPartTimeReviewers.length === 0) {
		return 0;
	}

	return Math.min(...nonPartTimeReviewers.map((r) => r.assignmentCount));
}

export function applyPartTimeCatchUp<TReviewer extends CatchUpReviewer>(
	reviewers: TReviewer[],
	isEffectivelyAbsent: (reviewer: TReviewer) => boolean,
): { reviewers: TReviewer[]; raisedCountsById: Map<TReviewer["_id"], number> } {
	const baseline = getMinAssignmentCountAmongNonPartTimeReviewers(reviewers);
	const raisedCountsById = new Map<TReviewer["_id"], number>();
	for (const reviewer of reviewers) {
		if (isExcludedFromReviewPool(reviewer)) continue;
		if (normalizePartTimeSchedule(reviewer.partTimeSchedule) === undefined) {
			continue;
		}
		if (isEffectivelyAbsent(reviewer)) continue;
		if (reviewer.assignmentCount < baseline) {
			raisedCountsById.set(reviewer._id, baseline);
		}
	}

	return {
		reviewers: reviewers.map((reviewer) => {
			const raisedCount = raisedCountsById.get(reviewer._id);
			return raisedCount === undefined
				? reviewer
				: { ...reviewer, assignmentCount: raisedCount };
		}),
		raisedCountsById,
	};
}
