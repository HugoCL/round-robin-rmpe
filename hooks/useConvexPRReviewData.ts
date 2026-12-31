"use client";

import { useMutation, useQuery } from "convex/react";
import { useTranslations } from "next-intl";
import { toast } from "@/hooks/use-toast";
import type { StartingCount } from "@/lib/assignmentCounts";
import {
	type DateKeyRange,
	parsePlannedAbsenceError,
} from "@/lib/plannedAbsences";
import { parsePrUrl } from "@/lib/prUrl";
import {
	type PartTimeSchedule,
	resolveTeamTimezone,
} from "@/lib/reviewerAvailability";
import { isEligibleForAssignment } from "@/lib/reviewerEligibility";
import { api } from "../convex/_generated/api";
import type { Doc, Id } from "../convex/_generated/dataModel";

interface UserInfo {
	email: string;
	firstName?: string;
	lastName?: string;
}

const EMPTY_ABSENCES: Doc<"reviewerAbsences">[] = [];

export function useConvexPRReviewData(
	user?: UserInfo | null,
	teamSlug?: string,
) {
	const t = useTranslations();
	const tBirthday = useTranslations("birthday");

	// Queries - these are automatically reactive and cached
	const reviewers =
		useQuery(api.queries.getReviewers, teamSlug ? { teamSlug } : "skip") ?? [];
	const nextReviewer = useQuery(
		api.queries.getNextReviewer,
		teamSlug ? { teamSlug } : "skip",
	);
	const assignmentFeed = useQuery(
		api.queries.getAssignmentFeed,
		teamSlug ? { teamSlug } : "skip",
	) ?? { items: [], lastAssigned: null };
	const backups =
		useQuery(api.queries.getBackups, teamSlug ? { teamSlug } : "skip") ?? [];
	const team = useQuery(api.queries.getTeam, teamSlug ? { teamSlug } : "skip");
	const plannedAbsences =
		useQuery(api.absences.listTeamAbsences, teamSlug ? { teamSlug } : "skip") ??
		EMPTY_ABSENCES;
	const teamTimezone = resolveTeamTimezone(team?.timezone);

	// Mutations
	const addReviewerMutation = useMutation(api.mutations.addReviewer);
	const updateReviewerMutation = useMutation(api.mutations.updateReviewer);
	const setReviewerBirthdayMutation = useMutation(
		api.mutations.setReviewerBirthday,
	);
	const removeReviewerMutation = useMutation(api.mutations.removeReviewer);
	const assignPRMutation = useMutation(api.mutations.assignPR);
	const undoLastAssignmentMutation = useMutation(
		api.mutations.undoLastAssignment,
	);
	const toggleAbsenceMutation = useMutation(
		api.mutations.toggleReviewerAbsence,
	);
	const markAbsentMutation = useMutation(api.mutations.markReviewerAbsent);
	const markAvailableMutation = useMutation(
		api.mutations.markReviewerAvailable,
	);
	const scheduleAbsenceMutation = useMutation(api.absences.scheduleAbsence);
	const updateAbsenceMutation = useMutation(api.absences.updateAbsence);
	const cancelAbsenceMutation = useMutation(api.absences.cancelAbsence);
	const setReviewerExcludedFromReviewPoolMutation = useMutation(
		api.mutations.setReviewerExcludedFromReviewPool,
	);
	const resetAllCountsMutation = useMutation(api.mutations.resetAllCounts);
	const updateAssignmentCountMutation = useMutation(
		api.mutations.updateAssignmentCount,
	);
	const importReviewersDataMutation = useMutation(
		api.mutations.importReviewersData,
	);
	const initializeDataMutation = useMutation(api.mutations.initializeData);
	const restoreFromBackupMutation = useMutation(
		api.mutations.restoreFromBackup,
	);
	const createActivePRAssignmentMutation = useMutation(
		api.mutations.createActivePRAssignment,
	);

	// Initialize data on first load if needed
	const initializeIfNeeded = async () => {
		if (reviewers.length === 0) {
			try {
				if (teamSlug) {
					await initializeDataMutation({ teamSlug });
				}
			} catch (error) {
				console.error("Error initializing data:", error);
			}
		}
	};

	// Data is loading if any of the queries are undefined
	const isLoading =
		reviewers === undefined ||
		nextReviewer === undefined ||
		assignmentFeed === undefined;

	const getActionByReviewerId = () => {
		if (!user?.email) return undefined;
		const match = reviewers.find(
			(r) => r.email.toLowerCase() === user.email.toLowerCase(),
		);
		return match?._id;
	};

	const assignPR = async (opts?: {
		prUrl?: string;
		contextUrl?: string;
		urgent?: boolean;
	}) => {
		if (!nextReviewer) return;

		try {
			const actionByReviewerId = getActionByReviewerId();
			await assignPRMutation({
				reviewerId: nextReviewer._id,
				prUrl: opts?.prUrl,
				contextUrl: opts?.contextUrl,
				urgent: opts?.urgent,
				actionByReviewerId,
			});
			if (teamSlug && actionByReviewerId) {
				try {
					await createActivePRAssignmentMutation({
						teamSlug,
						assigneeId: nextReviewer._id,
						assignerId: actionByReviewerId,
						prUrl: opts?.prUrl,
						urgent: opts?.urgent,
					});
				} catch (error) {
					console.warn("Failed to create active assignment", error);
				}
			}

			toast({
				title: t("data.prAssignedTitle"),
				description: t("data.prAssignedDescription", {
					name: nextReviewer.name,
				}),
			});
		} catch (_error) {
			toast({
				title: t("messages.assignFailedTitle"),
				description: t("messages.assignFailedDescription"),
				variant: "destructive",
			});
		}
	};

	const skipReviewer = async (opts?: {
		prUrl?: string;
		contextUrl?: string;
		urgent?: boolean;
	}) => {
		if (!nextReviewer) return;

		try {
			await assignPRMutation({
				reviewerId: nextReviewer._id,
				skipped: true,
				prUrl: opts?.prUrl,
				contextUrl: opts?.contextUrl,
				urgent: opts?.urgent,
				actionByReviewerId: getActionByReviewerId(),
			});

			toast({
				title: t("messages.reviewerSkippedTitle"),
				description: t("messages.reviewerSkippedDescription", {
					name: nextReviewer.name,
				}),
			});
		} catch (_error) {
			toast({
				title: t("messages.skipFailedTitle"),
				description: t("messages.skipFailedDescription"),
				variant: "destructive",
			});
		}
	};

	// Auto-skip and assign directly without dialog - for when current user is the next reviewer
	const autoSkipAndAssign = async (opts?: {
		prUrl?: string;
		contextUrl?: string;
		urgent?: boolean;
	}) => {
		if (!nextReviewer) return;

		// Filter out absent / out-of-pool reviewers and the current next reviewer
		const availableReviewers = reviewers.filter(
			(reviewer) =>
				isEligibleForAssignment(reviewer) && reviewer._id !== nextReviewer._id,
		);

		if (availableReviewers.length === 0) {
			toast({
				title: t("messages.noOtherReviewersTitle"),
				description: t("messages.noOtherReviewersDescription"),
				variant: "destructive",
			});
			return;
		}

		// Find the minimum assignment count among available reviewers
		const minCount = Math.min(
			...availableReviewers.map((r) => r.assignmentCount),
		);

		// Get all available reviewers with the minimum count
		const candidatesWithMinCount = availableReviewers.filter(
			(r) => r.assignmentCount === minCount,
		);

		// Sort by creation time (older first)
		const sortedCandidates = [...candidatesWithMinCount].sort(
			(a, b) => a.createdAt - b.createdAt,
		);

		const nextAfterSkip = sortedCandidates[0];

		// Directly assign to the next reviewer
		try {
			await assignPRMutation({
				reviewerId: nextAfterSkip._id,
				actionByReviewerId: getActionByReviewerId(),
				prUrl: opts?.prUrl,
				contextUrl: opts?.contextUrl,
				urgent: opts?.urgent,
			});

			toast({
				title: t("data.assignmentCompletedTitle"),
				description: t("data.assignmentCompletedDescription", {
					skippedName: nextReviewer.name,
					assignedName: nextAfterSkip.name,
				}),
			});
		} catch (_error) {
			toast({
				title: t("data.skipOperationFailedTitle"),
				description: t("data.skipOperationFailedDescription"),
				variant: "destructive",
			});
		}
	};

	const undoAssignment = async () => {
		if (!teamSlug) return;
		try {
			const result = await undoLastAssignmentMutation({ teamSlug });

			if (result.success) {
				// Name what went away: the whole batch, or the newest feed item when
				// it belongs to the same person the server undid.
				const newest = assignmentFeed.items[0];
				const undone = result.batchId
					? assignmentFeed.items.filter(
							(item) => item.batchId === result.batchId,
						)
					: newest?.reviewerId === result.reviewerId
						? [newest]
						: [];
				const name =
					undone.length > 0
						? undone.map((item) => item.reviewerName).join(", ")
						: reviewers.find((reviewer) => reviewer._id === result.reviewerId)
								?.name;
				const prUrl = undone.find((item) => item.prUrl)?.prUrl;
				const prNumber = prUrl ? parsePrUrl(prUrl)?.number : undefined;
				toast({
					title: t("data.assignmentUndoneTitle"),
					description: !name
						? t("data.assignmentUndoneDescription")
						: prNumber
							? t("history.undoneEntryPr", { number: prNumber, name })
							: t("history.undoneEntry", { name }),
				});
			} else {
				toast({
					title: t("data.undoFailedTitle"),
					description: t("data.undoFailedDescription"),
					variant: "destructive",
				});
			}
		} catch (_error) {
			toast({
				title: t("data.undoFailedTitle"),
				description: t("data.undoFailedDescription"),
				variant: "destructive",
			});
		}
	};

	const addReviewer = async (
		name: string,
		email: string,
		googleChatUserId?: string,
		partTimeSchedule?: PartTimeSchedule,
		startingCount?: StartingCount,
	) => {
		if (!teamSlug) {
			toast({
				title: t("common.error"),
				description: t("messages.missingTeam"),
				variant: "destructive",
			});
			return false;
		}
		if (!name.trim()) {
			toast({
				title: t("data.addReviewerEmptyNameTitle"),
				description: t("data.addReviewerEmptyNameDescription"),
				variant: "destructive",
			});
			return false;
		}

		if (!email.trim()) {
			toast({
				title: t("data.addReviewerEmptyEmailTitle"),
				description: t("data.addReviewerEmptyEmailDescription"),
				variant: "destructive",
			});
			return false;
		}

		try {
			await addReviewerMutation({
				teamSlug,
				name: name.trim(),
				email: email.trim(),
				googleChatUserId: googleChatUserId?.trim() || undefined,
				partTimeSchedule,
				startingCount,
			});

			toast({
				title: t("data.reviewerAddedTitle"),
				description: t("data.reviewerAddedDescription", { name }),
			});
			return true;
		} catch (error) {
			toast({
				title: t("data.addReviewerFailedTitle"),
				description:
					error instanceof Error
						? error.message
						: t("data.addReviewerFailedDescription"),
				variant: "destructive",
			});
			return false;
		}
	};

	const updateReviewer = async (
		id: string,
		name: string,
		email: string,
		googleChatUserId?: string,
		partTimeSchedule?: PartTimeSchedule,
		excludedFromReviewPool?: boolean,
		includedInTagRotations?: boolean,
	) => {
		if (!name.trim()) {
			toast({
				title: t("data.addReviewerEmptyNameTitle"),
				description: t("data.addReviewerEmptyNameDescription"),
				variant: "destructive",
			});
			return false;
		}

		if (!email.trim()) {
			toast({
				title: t("data.addReviewerEmptyEmailTitle"),
				description: t("data.addReviewerEmptyEmailDescription"),
				variant: "destructive",
			});
			return false;
		}

		try {
			await updateReviewerMutation({
				id: id as Id<"reviewers">,
				name: name.trim(),
				email: email.trim(),
				googleChatUserId: googleChatUserId?.trim() || undefined,
				partTimeSchedule,
				...(excludedFromReviewPool !== undefined
					? { excludedFromReviewPool }
					: {}),
				...(includedInTagRotations !== undefined
					? { includedInTagRotations }
					: {}),
			});

			toast({
				title: t("reviewer.updateSuccess"),
				description: t("reviewer.updateSuccess"),
			});
			return true;
		} catch (error) {
			toast({
				title: t("reviewer.updateFailed"),
				description:
					error instanceof Error ? error.message : t("reviewer.updateFailed"),
				variant: "destructive",
			});
			return false;
		}
	};

	const setReviewerBirthday = async (
		reviewerId: string,
		month: number,
		day: number,
	): Promise<boolean> => {
		try {
			await setReviewerBirthdayMutation({
				reviewerId: reviewerId as Id<"reviewers">,
				month,
				day,
			});
			toast({
				title: t("common.success"),
				description: tBirthday("saveSuccessDescription"),
			});
			return true;
		} catch (error) {
			toast({
				title: t("common.error"),
				description:
					error instanceof Error
						? error.message
						: tBirthday("saveFailedDescription"),
				variant: "destructive",
			});
			return false;
		}
	};

	const removeReviewer = async (id: string) => {
		try {
			await removeReviewerMutation({ id: id as Id<"reviewers"> });

			toast({
				title: t("data.reviewerRemovedTitle"),
				description: t("data.reviewerRemovedDescription"),
			});
		} catch (_error) {
			toast({
				title: t("data.removeReviewerFailedTitle"),
				description: t("data.removeReviewerFailedDescription"),
				variant: "destructive",
			});
		}
	};

	const handleToggleAbsence = async (id: string) => {
		try {
			await toggleAbsenceMutation({ id: id as Id<"reviewers"> });
		} catch (_error) {
			toast({
				title: t("messages.statusUpdateFailedTitle"),
				description: t("messages.statusUpdateFailedDescription"),
				variant: "destructive",
			});
		}
	};

	const handleMarkAbsent = async (id: string, absentUntil?: number) => {
		try {
			await markAbsentMutation({ id: id as Id<"reviewers">, absentUntil });
			toast({
				title: t("absent.markedAbsentTitle"),
				description: t("absent.markedAbsentDescription"),
			});
		} catch (_error) {
			toast({
				title: t("messages.statusUpdateFailedTitle"),
				description: t("messages.statusUpdateFailedDescription"),
				variant: "destructive",
			});
		}
	};

	const handleMarkAvailable = async (id: string) => {
		try {
			await markAvailableMutation({ id: id as Id<"reviewers"> });
			toast({
				title: t("absent.markedAvailableTitle"),
				description: t("absent.markedAvailableDescription"),
			});
		} catch (_error) {
			toast({
				title: t("messages.statusUpdateFailedTitle"),
				description: t("messages.statusUpdateFailedDescription"),
				variant: "destructive",
			});
		}
	};

	const notifyPlanFailure = (error: unknown) => {
		const code = parsePlannedAbsenceError(error);
		toast({
			title: t("messages.statusUpdateFailedTitle"),
			description: code
				? t(`absent.plan.errors.${code}`)
				: t("messages.statusUpdateFailedDescription"),
			variant: "destructive",
		});
	};

	const handleScheduleAbsence = async (
		reviewerId: Id<"reviewers">,
		range: DateKeyRange,
	): Promise<boolean> => {
		try {
			await scheduleAbsenceMutation({ reviewerId, ...range });
			toast({ title: t("absent.planSaved") });
			return true;
		} catch (error) {
			notifyPlanFailure(error);
			return false;
		}
	};

	const handleUpdateAbsence = async (
		absenceId: Id<"reviewerAbsences">,
		range: DateKeyRange,
	): Promise<boolean> => {
		try {
			await updateAbsenceMutation({ absenceId, ...range });
			toast({ title: t("absent.planUpdated") });
			return true;
		} catch (error) {
			notifyPlanFailure(error);
			return false;
		}
	};

	const handleCancelAbsence = async (
		absenceId: Id<"reviewerAbsences">,
	): Promise<boolean> => {
		try {
			const { status } = await cancelAbsenceMutation({ absenceId });
			toast({
				title: t(
					status === "completed" ? "absent.planEnded" : "absent.planCancelled",
				),
			});
			return true;
		} catch (error) {
			notifyPlanFailure(error);
			return false;
		}
	};

	const handleSetExcludedFromReviewPool = async (
		id: string,
		excluded: boolean,
	) => {
		try {
			await setReviewerExcludedFromReviewPoolMutation({
				id: id as Id<"reviewers">,
				excluded,
			});
			toast({
				title: t("common.success"),
				description: excluded
					? t("reviewer.excludedFromPoolSuccess")
					: t("reviewer.includedInPoolSuccess"),
			});
		} catch (_error) {
			toast({
				title: t("messages.statusUpdateFailedTitle"),
				description: t("messages.statusUpdateFailedDescription"),
				variant: "destructive",
			});
		}
	};

	// Confirmed by the caller's dialog (the reviewers panel), not window.confirm.
	const handleResetCounts = async () => {
		try {
			if (teamSlug) {
				await resetAllCountsMutation({ teamSlug });
			}

			toast({
				title: t("messages.resetCountsSuccessTitle"),
				description: t("messages.resetCountsSuccessDescription"),
			});
		} catch (_error) {
			toast({
				title: t("messages.statusUpdateFailedTitle"),
				description: t("messages.statusUpdateFailedDescription"),
				variant: "destructive",
			});
		}
	};

	const exportData = () => {
		// Only export fields that can be re-imported (exclude Convex system fields like _id, _creationTime, teamId)
		interface ExportReviewerShape {
			name: string;
			email: string;
			assignmentCount: number;
			isAbsent: boolean;
			excludedFromReviewPool?: boolean;
			includedInTagRotations?: boolean;
			createdAt: number;
			tags: string[];
			googleChatUserId?: string;
			partTimeSchedule?: PartTimeSchedule;
			birthdayMonth?: number;
			birthdayDay?: number;
			lastBirthdayNotifiedLocalDateKey?: string;
		}
		const exportable: ExportReviewerShape[] = reviewers.map((r) => ({
			name: r.name,
			email: r.email,
			assignmentCount: r.assignmentCount,
			isAbsent: r.isAbsent,
			...(r.excludedFromReviewPool === true
				? { excludedFromReviewPool: true }
				: {}),
			...(r.includedInTagRotations !== undefined
				? { includedInTagRotations: r.includedInTagRotations }
				: {}),
			createdAt: r.createdAt,
			tags: r.tags || [],
			googleChatUserId: (r as unknown as { googleChatUserId?: string })
				.googleChatUserId,
			partTimeSchedule: r.partTimeSchedule,
			...(r.birthdayMonth !== undefined && r.birthdayDay !== undefined
				? {
						birthdayMonth: r.birthdayMonth,
						birthdayDay: r.birthdayDay,
						...(r.lastBirthdayNotifiedLocalDateKey
							? {
									lastBirthdayNotifiedLocalDateKey:
										r.lastBirthdayNotifiedLocalDateKey,
								}
							: {}),
					}
				: {}),
		}));
		const dataStr = JSON.stringify(exportable, null, 2);
		const dataUri = `data:application/json;charset=utf-8,${encodeURIComponent(dataStr)}`;

		const exportFileDefaultName = `pr-reviewers-${new Date().toISOString().slice(0, 10)}.json`;

		const linkElement = document.createElement("a");
		linkElement.setAttribute("href", dataUri);
		linkElement.setAttribute("download", exportFileDefaultName);
		linkElement.click();
	};

	const importData = async (file: File) => {
		if (!teamSlug) {
			toast({
				title: t("common.error"),
				description: t("messages.missingTeam"),
				variant: "destructive",
			});
			return;
		}
		const reader = new FileReader();
		reader.onload = async (e) => {
			try {
				const importedData = JSON.parse(e.target?.result as string);
				if (!Array.isArray(importedData)) {
					throw new Error("Invalid format: root is not an array");
				}

				// Only allow keys expected by validator
				const allowedKeys = new Set([
					"name",
					"email",
					"assignmentCount",
					"isAbsent",
					"excludedFromReviewPool",
					"includedInTagRotations",
					"createdAt",
					"tags",
					"googleChatUserId",
					"partTimeSchedule",
					"birthdayMonth",
					"birthdayDay",
					"lastBirthdayNotifiedLocalDateKey",
				]);

				interface ImportReviewerDraft {
					name: string;
					email: string;
					assignmentCount: number;
					isAbsent: boolean;
					excludedFromReviewPool?: boolean;
					includedInTagRotations?: boolean;
					createdAt: number;
					tags?: string[];
					googleChatUserId?: string;
					partTimeSchedule?: PartTimeSchedule;
					birthdayMonth?: number;
					birthdayDay?: number;
					lastBirthdayNotifiedLocalDateKey?: string;
				}
				const sanitized: ImportReviewerDraft[] = [];
				let skipped = 0;
				for (const raw of importedData) {
					if (typeof raw !== "object" || raw === null) {
						skipped++;
						continue;
					}
					// Build a new object with only allowed keys
					const obj: Partial<ImportReviewerDraft> & Record<string, unknown> =
						{};
					for (const k of Object.keys(raw)) {
						if (allowedKeys.has(k)) obj[k] = raw[k];
					}
					// Required fields validation
					if (
						typeof obj.name !== "string" ||
						!obj.name.trim() ||
						typeof obj.email !== "string" ||
						!obj.email.trim() ||
						typeof obj.assignmentCount !== "number" ||
						typeof obj.isAbsent !== "boolean"
					) {
						skipped++;
						continue;
					}
					// Normalize optional fields
					if (obj.tags && !Array.isArray(obj.tags)) delete obj.tags;
					if (
						obj.excludedFromReviewPool !== undefined &&
						typeof obj.excludedFromReviewPool !== "boolean"
					) {
						delete obj.excludedFromReviewPool;
					}
					if (
						obj.includedInTagRotations !== undefined &&
						typeof obj.includedInTagRotations !== "boolean"
					) {
						delete obj.includedInTagRotations;
					}
					if (obj.tags) {
						obj.tags = (obj.tags as unknown[]).filter(
							(t) => typeof t === "string",
						);
					}
					if (!obj.createdAt || typeof obj.createdAt !== "number") {
						obj.createdAt = Date.now();
					}
					if (
						obj.partTimeSchedule &&
						(typeof obj.partTimeSchedule !== "object" ||
							!Array.isArray(obj.partTimeSchedule.workingDays))
					) {
						delete obj.partTimeSchedule;
					}
					if (
						obj.birthdayMonth !== undefined &&
						typeof obj.birthdayMonth !== "number"
					) {
						delete obj.birthdayMonth;
					}
					if (
						obj.birthdayDay !== undefined &&
						typeof obj.birthdayDay !== "number"
					) {
						delete obj.birthdayDay;
					}
					if (
						obj.lastBirthdayNotifiedLocalDateKey !== undefined &&
						typeof obj.lastBirthdayNotifiedLocalDateKey !== "string"
					) {
						delete obj.lastBirthdayNotifiedLocalDateKey;
					}
					// Final cast for mutation
					sanitized.push(obj as ImportReviewerDraft);
				}

				if (sanitized.length === 0) {
					throw new Error("No valid reviewer records to import");
				}

				await importReviewersDataMutation({
					teamSlug,
					reviewersData: sanitized,
				});

				toast({
					title: t("data.dataImportedTitle"),
					description:
						skipped > 0
							? `${t("data.dataImportedDescription")} (Skipped ${skipped})`
							: t("data.dataImportedDescription"),
				});
			} catch (_error) {
				toast({
					title: t("data.importFormatFailedTitle"),
					description: t("data.importFormatFailedDescription"),
					variant: "destructive",
				});
			}
		};
		reader.readAsText(file);
	};

	const updateAssignmentCount = async (id: string, count: number) => {
		try {
			await updateAssignmentCountMutation({
				id: id as Id<"reviewers">,
				count,
			});
		} catch (_error) {
			toast({
				title: t("messages.statusUpdateFailedTitle"),
				description: t("messages.statusUpdateFailedDescription"),
				variant: "destructive",
			});
		}
	};

	const restoreFromBackup = async (backupId: string): Promise<boolean> => {
		if (!teamSlug) {
			toast({
				title: t("common.error"),
				description: t("messages.missingTeam"),
				variant: "destructive",
			});
			return false;
		}
		try {
			const result = await restoreFromBackupMutation({
				teamSlug,
				backupId: backupId as Id<"backups">,
			});

			if (result.success) {
				toast({
					title: t("common.success"),
					description: t("messages.snapshotRestored"),
				});
				return true;
			} else {
				toast({
					title: t("common.error"),
					description: t("messages.restoreSnapshotFailed"),
					variant: "destructive",
				});
				return false;
			}
		} catch (_error) {
			toast({
				title: t("common.error"),
				description: t("messages.restoreSnapshotFailed"),
				variant: "destructive",
			});
			return false;
		}
	};

	// Initialize data if needed
	if (!isLoading && reviewers.length === 0) {
		initializeIfNeeded();
	}

	return {
		// State
		reviewers,
		nextReviewer,
		isLoading,
		isRefreshing: false, // No more manual refreshing needed with Convex
		assignmentFeed,
		lastUpdated: new Date(), // Always current with Convex
		backups,
		plannedAbsences,
		teamTimezone,

		// Actions
		assignPR,
		skipReviewer,
		autoSkipAndAssign,
		undoAssignment,
		addReviewer,
		updateReviewer,
		setReviewerBirthday,
		removeReviewer,
		handleToggleAbsence,
		handleMarkAbsent,
		handleMarkAvailable,
		handleScheduleAbsence,
		handleUpdateAbsence,
		handleCancelAbsence,
		handleSetExcludedFromReviewPool,
		handleResetCounts,
		exportData,
		importData,
		updateAssignmentCount,
		restoreFromBackup,
		handleManualRefresh: async () => {}, // No-op since Convex is realtime
		formatLastUpdated: () => "Real-time", // Always real-time with Convex
	};
}
