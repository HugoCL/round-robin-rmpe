import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

export type ViewReviewer = {
	slotIndex: number;
	name: string;
	email?: string;
	teamSlug?: string;
};

export type ViewWarning = {
	code: string;
	message: string;
	slotIndex?: number;
};

type ViewTeam = { name: string; slug: string };

export type PreviewView = {
	kind: "preview";
	team?: ViewTeam;
	prUrl?: string;
	reviewers: ViewReviewer[];
	failedSlots: { slotIndex: number; reason: string }[];
	warnings: ViewWarning[];
	duplicate: boolean;
	canExecute: boolean;
	assignArgs: Record<string, unknown>;
};

export type AssignedView = {
	kind: "assigned";
	team: ViewTeam;
	prUrl?: string;
	reviewers: ViewReviewer[];
	warnings: ViewWarning[];
	forced: boolean;
	notificationQueued: boolean;
	notifiedTeamSlugs: string[];
};

export type AssignmentView =
	| PreviewView
	| AssignedView
	| { kind: "error"; code: string; message: string }
	| { kind: "unrecognized" };

const UNRECOGNIZED: AssignmentView = { kind: "unrecognized" };

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
	return typeof value === "string" && value.length > 0 ? value : undefined;
}

function asStringArray(value: unknown): string[] {
	return Array.isArray(value)
		? value.filter((item): item is string => typeof item === "string")
		: [];
}

function parseTeam(value: unknown): ViewTeam | undefined {
	if (!isRecord(value)) return undefined;
	const name = asString(value.name);
	const slug = asString(value.slug);
	return name && slug ? { name, slug } : undefined;
}

function parseReviewer(
	slotIndex: unknown,
	reviewer: unknown,
	teamSlug: unknown,
): ViewReviewer | undefined {
	if (!isRecord(reviewer)) return undefined;
	const name = asString(reviewer.name);
	if (!name || typeof slotIndex !== "number") return undefined;
	return {
		slotIndex,
		name,
		email: asString(reviewer.email),
		teamSlug: asString(teamSlug),
	};
}

function parseWarnings(value: unknown): ViewWarning[] {
	if (!Array.isArray(value)) return [];
	return value.flatMap((item) => {
		if (!isRecord(item)) return [];
		const code = asString(item.code);
		const message = asString(item.message);
		if (!code || !message) return [];
		return [
			{
				code,
				message,
				slotIndex:
					typeof item.slotIndex === "number" ? item.slotIndex : undefined,
			},
		];
	});
}

function parseError(result: CallToolResult, body: unknown): AssignmentView {
	const error = isRecord(body) ? body.error : undefined;
	const text = result.content.find((block) => block.type === "text");
	return {
		kind: "error",
		code: (isRecord(error) && asString(error.code)) || "request_failed",
		message:
			(isRecord(error) && asString(error.message)) ||
			(text?.type === "text" ? asString(text.text) : undefined) ||
			"Request failed.",
	};
}

function parseAssigned(body: Record<string, unknown>): AssignmentView {
	const team = parseTeam(body.selectedTeam);
	if (!team || !Array.isArray(body.assigned)) return UNRECOGNIZED;
	const reviewers = (body.assigned as unknown[]).flatMap((item) => {
		if (!isRecord(item)) return [];
		const reviewer = parseReviewer(
			item.slotIndex,
			item.reviewer,
			isRecord(item.reviewer) ? item.reviewer.teamSlug : undefined,
		);
		return reviewer ? [reviewer] : [];
	});
	const request = isRecord(body.normalizedRequest)
		? body.normalizedRequest
		: {};
	return {
		kind: "assigned",
		team,
		prUrl: asString(request.prUrl),
		reviewers,
		warnings: parseWarnings(body.warnings),
		forced: body.forced === true,
		notificationQueued: body.notificationQueued === true,
		notifiedTeamSlugs: asStringArray(body.notifiedTeamSlugs),
	};
}

function parsePreview(body: Record<string, unknown>): AssignmentView {
	if (!Array.isArray(body.resolved) || !isRecord(body.normalizedRequest)) {
		return UNRECOGNIZED;
	}
	const reviewers = (body.resolved as unknown[]).flatMap((item) => {
		if (!isRecord(item)) return [];
		const reviewer = parseReviewer(
			item.slotIndex,
			item.reviewer,
			item.teamSlug,
		);
		return reviewer ? [reviewer] : [];
	});
	const failedSlots = Array.isArray(body.failed)
		? (body.failed as unknown[]).flatMap((item) => {
				if (!isRecord(item) || typeof item.slotIndex !== "number") return [];
				return [
					{
						slotIndex: item.slotIndex,
						reason: asString(item.reason) ?? "unknown",
					},
				];
			})
		: [];
	return {
		kind: "preview",
		team: parseTeam(body.selectedTeam),
		prUrl: asString(body.normalizedRequest.prUrl),
		reviewers,
		failedSlots,
		warnings: parseWarnings(body.warnings),
		duplicate: body.duplicate != null,
		canExecute: body.canExecute === true,
		assignArgs: body.normalizedRequest,
	};
}

export function parseAssignmentView(result: CallToolResult): AssignmentView {
	const body: unknown = result.structuredContent;
	if (result.isError === true) return parseError(result, body);
	if (!isRecord(body)) return UNRECOGNIZED;
	if (Array.isArray(body.assigned)) return parseAssigned(body);
	if (Array.isArray(body.resolved)) return parsePreview(body);
	return UNRECOGNIZED;
}

/** A duplicate PR can still be assigned, but only after the user forces it. */
export function canAssign(view: PreviewView): boolean {
	return (
		view.reviewers.length > 0 &&
		view.team !== undefined &&
		(view.canExecute || view.duplicate)
	);
}

/** The preview's normalized request, ready for `la_lista_assign_pr`. */
export function buildAssignArgs(
	view: PreviewView,
	{ forceDuplicate }: { forceDuplicate: boolean },
): Record<string, unknown> {
	const { notify: _notify, ...args } = view.assignArgs;
	return { ...args, forceDuplicate };
}

function describeReviewer(reviewer: ViewReviewer, fallbackTeam: string) {
	return `${reviewer.name} (team ${reviewer.teamSlug ?? fallbackTeam})`;
}

export function describeAssignmentForModel(view: AssignedView): string {
	const who = view.reviewers
		.map((reviewer) => describeReviewer(reviewer, view.team.slug))
		.join(" and ");
	const subject = view.prUrl ?? "a pull request";
	const chat = view.notificationQueued
		? `Google Chat was notified for: ${view.notifiedTeamSlugs.join(", ")}.`
		: "Google Chat was not notified.";
	return `The user assigned ${subject} from the La Lista card to ${who || "no reviewer"}. ${chat} Do not call la_lista_assign_pr again for this PR.`;
}
