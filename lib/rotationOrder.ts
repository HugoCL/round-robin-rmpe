import { applyPartTimeCatchUp } from "./partTimeCatchUp";
import { isEligibleForAssignment } from "./reviewerEligibility";

type RotationReviewer = Parameters<typeof applyPartTimeCatchUp>[0][number] &
	Parameters<typeof isEligibleForAssignment>[0] & { createdAt: number };

export type RotationTurn<TReviewer> = {
	/** The row as it was passed in, with its stored count. */
	reviewer: TReviewer;
	/** The count the order uses: the stored one after the part-time catch-up. */
	count: number;
};

/**
 * The order the rotation picks a team in: fewest assignments first, then
 * whoever joined earliest. Everything that names who is next reads it from
 * here. Pass the whole team, not a filtered list: the catch-up compares
 * part-time people with every full-time person in the rotation, also those who
 * are away or don't have the tag.
 */
export function rotationQueue<TReviewer extends RotationReviewer>(
	team: TReviewer[],
	{
		tagId,
		excludedIds = [],
	}: { tagId?: unknown; excludedIds?: unknown[] } = {},
): RotationTurn<TReviewer>[] {
	const { raisedCountsById } = applyPartTimeCatchUp(
		team,
		(reviewer) => reviewer.effectiveIsAbsent,
	);
	const excluded = new Set(excludedIds.map(String));
	return team
		.filter(
			(reviewer) =>
				isEligibleForAssignment(reviewer, tagId) &&
				!excluded.has(String(reviewer._id)),
		)
		.map((reviewer) => ({
			reviewer,
			count: raisedCountsById.get(reviewer._id) ?? reviewer.assignmentCount,
		}))
		.sort(
			(a, b) =>
				a.count - b.count || a.reviewer.createdAt - b.reviewer.createdAt,
		);
}
