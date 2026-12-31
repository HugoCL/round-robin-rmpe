import { v } from "convex/values";
import { getMonthlyBaseCount, lowerCount } from "../lib/assignmentCounts";
import {
	getLocalDateKeyYYYYMMDD,
	resolveTeamTimezone,
} from "../lib/reviewerAvailability";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalMutation } from "./_generated/server";
import { createSnapshot } from "./mutations";

function getTeamLocalMonth(team: Doc<"teams">, now: number): string {
	return getLocalDateKeyYYYYMMDD(now, resolveTeamTimezone(team.timezone)).slice(
		0,
		7,
	);
}

/**
 * Starts the monthly lowering for every team whose local month has changed
 * since its last one. The marker holds a month, not a run, so several missed
 * months still take a single lowering.
 */
export const lowerDueTeams = internalMutation({
	args: {},
	handler: async (ctx) => {
		const now = Date.now();
		let scheduled = 0;
		for await (const team of ctx.db.query("teams")) {
			if (team.countsLoweredMonth === getTeamLocalMonth(team, now)) continue;
			await ctx.scheduler.runAfter(0, internal.monthlyCounts.lowerTeamCounts, {
				teamId: team._id,
			});
			scheduled += 1;
		}
		return { scheduled };
	},
});

export const lowerTeamCounts = internalMutation({
	args: { teamId: v.id("teams") },
	handler: async (ctx, { teamId }) => {
		const team = await ctx.db.get(teamId);
		if (!team) return null;
		const month = getTeamLocalMonth(team, Date.now());
		if (team.countsLoweredMonth === month) return null;

		const reviewers = await ctx.db
			.query("reviewers")
			.withIndex("by_team", (q) => q.eq("teamId", teamId))
			.collect();
		const base = getMonthlyBaseCount(reviewers);
		if (base > 0) {
			await createSnapshot(
				ctx,
				teamId,
				`Before lowering every count by ${base} for ${month}`,
			);
			for (const reviewer of reviewers) {
				const assignmentCount = lowerCount(reviewer.assignmentCount, base);
				if (assignmentCount === reviewer.assignmentCount) continue;
				await ctx.db.patch(reviewer._id, { assignmentCount });
			}
		}
		await ctx.db.patch(teamId, { countsLoweredMonth: month });
		return null;
	},
});
