import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

export type ViewReviewer = {
	slotIndex: number;
	name: string;
	email?: string;
	teamSlug?: string;
};

export type SlotFailureReason =
	| "invalid_strategy"
	| "missing_reviewer"
	| "reviewer_not_found"
	| "reviewer_absent"
	| "duplicate_reviewer"
	| "missing_tag"
	| "no_candidates"
	| "unknown";

const SLOT_FAILURE_REASONS = new Set<string>([
	"invalid_strategy",
	"missing_reviewer",
	"reviewer_not_found",
	"reviewer_absent",
	"duplicate_reviewer",
	"missing_tag",
	"no_candidates",
]);

/**
 * A server warning the card shows on its own line. Failed slots and the
 * duplicate PR also arrive as warnings, but the card shows them in place, so
 * they never become notices.
 */
export type Notice =
	| { code: "inferred_pr_url" }
	| { code: "cross_team_without_targets" }
	| { code: "unknown_team"; teamSlug?: string }
	| { code: "notification_skipped_missing_pr_url" }
	| { code: "other"; message: string };

type ViewTeam = { name: string; slug: string };

export type PreviewView = {
	kind: "preview";
	team?: ViewTeam;
	prUrl?: string;
	urgent: boolean;
	reviewers: ViewReviewer[];
	failedSlots: { slotIndex: number; reason: SlotFailureReason }[];
	notices: Notice[];
	duplicate: { reviewerName?: string; timestamp?: number } | null;
	canExecute: boolean;
	assignArgs: Record<string, unknown>;
};

export type AssignedView = {
	kind: "assigned";
	team: ViewTeam;
	prUrl?: string;
	urgent: boolean;
	reviewers: ViewReviewer[];
	notices: Notice[];
	forced: boolean;
	notificationQueued: boolean;
	notifiedTeamSlugs: string[];
};

export type ErrorView = { kind: "error"; code: string; message: string };

export type AssignmentView =
	| PreviewView
	| AssignedView
	| ErrorView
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

function parseNotice(item: unknown): Notice[] {
	if (!isRecord(item)) return [];
	const code = asString(item.code);
	const message = asString(item.message);
	if (!code || !message) return [];
	if (code === "duplicate_pr" || code === "ambiguous_team") return [];
	if (SLOT_FAILURE_REASONS.has(code) && typeof item.slotIndex === "number") {
		return [];
	}
	switch (code) {
		case "inferred_pr_url":
		case "cross_team_without_targets":
		case "notification_skipped_missing_pr_url":
			return [{ code }];
		case "unknown_team":
			return [{ code, teamSlug: /"([^"]+)"/.exec(message)?.[1] }];
		default:
			return [{ code: "other", message }];
	}
}

function parseNotices(value: unknown): Notice[] {
	return Array.isArray(value) ? value.flatMap(parseNotice) : [];
}

function parseDuplicate(value: unknown): PreviewView["duplicate"] {
	if (value == null) return null;
	if (!isRecord(value)) return {};
	return {
		reviewerName: asString(value.reviewerName),
		timestamp:
			typeof value.timestamp === "number" ? value.timestamp : undefined,
	};
}

function parseError(result: CallToolResult, body: unknown): ErrorView {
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
		urgent: request.urgent === true,
		reviewers,
		notices: parseNotices(body.warnings),
		forced: body.forced === true,
		notificationQueued: body.notificationQueued === true,
		notifiedTeamSlugs: asStringArray(body.notifiedTeamSlugs),
	};
}

function parseFailureReason(value: unknown): SlotFailureReason {
	return typeof value === "string" && SLOT_FAILURE_REASONS.has(value)
		? (value as SlotFailureReason)
		: "unknown";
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
						reason: parseFailureReason(item.reason),
					},
				];
			})
		: [];
	return {
		kind: "preview",
		team: parseTeam(body.selectedTeam),
		prUrl: asString(body.normalizedRequest.prUrl),
		urgent: body.normalizedRequest.urgent === true,
		reviewers,
		failedSlots,
		notices: parseNotices(body.warnings),
		duplicate: parseDuplicate(body.duplicate),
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

export type PreviewAction =
	| { kind: "assign"; forceDuplicate: boolean; postsToChat: boolean }
	| { kind: "blocked"; reason: "no_team" | "no_reviewers" | "unavailable" };

/**
 * What the card's one button does. A duplicate PR can still be assigned, but
 * only as an explicit "assign again" that forces it. The server sends Google
 * Chat only when the request carries a PR URL.
 */
export function previewAction(view: PreviewView): PreviewAction {
	if (!view.team) return { kind: "blocked", reason: "no_team" };
	if (view.reviewers.length === 0) {
		return { kind: "blocked", reason: "no_reviewers" };
	}
	if (!view.canExecute && !view.duplicate) {
		return { kind: "blocked", reason: "unavailable" };
	}
	return {
		kind: "assign",
		forceDuplicate: view.duplicate !== null,
		postsToChat: view.prUrl !== undefined,
	};
}

const FINAL_ERRORS = new Set([
	"assignment_blocked",
	"forbidden_team",
	"missing_bearer_token",
	"invalid_bearer_token",
	"invalid_agent_token",
]);

/** Whether pressing the button again could work. A blocked preview or a bad token never will. */
export function canRetry(error: ErrorView): boolean {
	return !FINAL_ERRORS.has(error.code);
}

/** The preview's normalized request, ready for `la_lista_assign_pr`. */
export function buildAssignArgs(
	view: PreviewView,
	{ forceDuplicate }: { forceDuplicate: boolean },
): Record<string, unknown> {
	const { notify: _notify, ...args } = view.assignArgs;
	return { ...args, forceDuplicate };
}

/**
 * A short label for a PR link (`owner/repo#123`, GitLab's `group/repo!12`),
 * or nothing when the URL is not http(s) and must not be opened.
 */
export function prReference(
	url: string | undefined,
): { href: string; label: string } | undefined {
	if (!url) return undefined;
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		return undefined;
	}
	if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
		return undefined;
	}
	const path = parsed.pathname.replace(/\/+$/, "");
	const github = /^\/([^/]+\/[^/]+)\/pull\/(\d+)/.exec(path);
	if (github) return { href: parsed.href, label: `${github[1]}#${github[2]}` };
	const gitlab = /^\/(.+?)\/-\/merge_requests\/(\d+)/.exec(path);
	if (gitlab) return { href: parsed.href, label: `${gitlab[1]}!${gitlab[2]}` };
	const bitbucket = /^\/([^/]+\/[^/]+)\/pull-requests\/(\d+)/.exec(path);
	if (bitbucket) {
		return { href: parsed.href, label: `${bitbucket[1]}#${bitbucket[2]}` };
	}
	return { href: parsed.href, label: `${parsed.host}${path}` };
}

/** Reviewers grouped by team, the requesting team first. */
export function reviewersByTeam(
	reviewers: ViewReviewer[],
	teamSlug: string | undefined,
): { teamSlug?: string; own: boolean; names: string[] }[] {
	const groups = new Map<
		string,
		{ teamSlug?: string; own: boolean; names: string[] }
	>();
	for (const reviewer of reviewers) {
		const slug = reviewer.teamSlug ?? teamSlug;
		const own = slug === teamSlug;
		const key = own ? "" : (slug ?? "");
		const group = groups.get(key) ?? { teamSlug: slug, own, names: [] };
		group.names.push(reviewer.name);
		groups.set(key, group);
	}
	return [...groups.values()].sort((a, b) => Number(b.own) - Number(a.own));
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
