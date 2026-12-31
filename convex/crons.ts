import { cronJobs } from "convex/server";
import { api, internal } from "./_generated/api";

const crons = cronJobs();

// Check for events that need start notifications every minute
crons.interval(
	"process-event-start-notifications",
	{ minutes: 1 },
	api.actions.processEventStartNotifications,
);

// Auto-complete events that have exceeded their duration
crons.interval(
	"auto-complete-events",
	{ minutes: 1 },
	internal.mutations.autoCompleteExpiredEvents,
);

// Auto-mark reviewers as available when their absentUntil time has passed
crons.interval(
	"process-absent-returns",
	{ minutes: 5 },
	internal.mutations.processAbsentReturns,
);

// Start planned absences whose start date has arrived in the team's timezone
crons.interval(
	"process-planned-absences",
	{ minutes: 5 },
	internal.absences.processPlannedAbsences,
	{},
);

// Clean up old prAssignments and assignmentHistory records daily at midnight UTC
crons.daily(
	"cleanup-old-records",
	{ hourUTC: 0, minuteUTC: 0 },
	internal.mutations.cleanupOldRecords,
);

// Birthday notifications (Google Chat + push), once local hour reached per team TZ
crons.interval(
	"process-birthday-notifications",
	{ minutes: 45 },
	internal.birthdays.processBirthdayNotifications,
);

// Lower every team's counts once its local month changes
crons.interval(
	"lower-monthly-counts",
	{ hours: 1 },
	internal.monthlyCounts.lowerDueTeams,
	{},
);

export default crons;
