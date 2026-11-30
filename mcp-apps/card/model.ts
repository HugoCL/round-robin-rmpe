import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import {
	type AssignmentOptions,
	optionsFromRequest,
	parseContextUrl,
	requestWithOptions,
} from "./options";

export type ViewReviewer = {
	slotIndex: number;
	name: string;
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

export type ViewTeam = { name: string; slug: string };

type Duplicate = { reviewerName?: string; timestamp?: number };

export type PreviewView = {
	kind: "preview";
	team?: ViewTeam;
	prUrl?: string;
	reviewers: ViewReviewer[];
	failedSlots: { slotIndex: number; reason: SlotFailureReason }[];
	notices: Notice[];
	duplicate: Duplicate | null;
	canExecute: boolean;
	/** The options this preview was resolved with. */
	options: AssignmentOptions;
	/** The server's normalized request, the base for every later call. */
	request: Record<string, unknown>;
};

export type AssignedView = {
	kind: "assigned";
	team: ViewTeam;
	prUrl?: string;
	urgent: boolean;
	reviewers: ViewReviewer[];
	notices: Notice[];
	notificationQueued: boolean;
	notifiedTeamSlugs: string[];
};

export type ErrorView = { kind: "error"; code: string; message: string };

/** `la_lista_get_context`: who is next on the team and who is around. */
export type TeamView = {
	kind: "team";
	/** Missing when the token has several teams and none was chosen. */
	team?: ViewTeam;
	accessibleTeams: ViewTeam[];
	next?: string;
	/** Everyone in the rotation who is available, fewest reviews first. */
	available: { name: string; count: number }[];
	absent: string[];
	recent: {
		prUrl?: string;
		reviewerName?: string;
		timestamp: number;
		urgent: boolean;
	}[];
	duplicate: Duplicate | null;
	notices: Notice[];
};

export type AssignmentView =
	| PreviewView
	| AssignedView
	| TeamView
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
	return { slotIndex, name, teamSlug: asString(teamSlug) };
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

function parseDuplicate(value: unknown): Duplicate | null {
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
		reviewers,
		failedSlots,
		notices: parseNotices(body.warnings),
		duplicate: parseDuplicate(body.duplicate),
		canExecute: body.canExecute === true,
		options: optionsFromRequest(body.normalizedRequest),
		request: body.normalizedRequest,
	};
}

function parseTeams(value: unknown): ViewTeam[] {
	return Array.isArray(value)
		? value.flatMap((item) => {
				const team = parseTeam(item);
				return team ? [team] : [];
			})
		: [];
}

function parseTeamContext(body: Record<string, unknown>): TeamView {
	const hints = isRecord(body.nextReviewerHints) ? body.nextReviewerHints : {};
	const next = isRecord(hints.regular)
		? asString(hints.regular.name)
		: undefined;
	const reviewers = Array.isArray(body.reviewers)
		? body.reviewers.filter(isRecord)
		: [];
	const inRotation = reviewers.filter(
		(reviewer) =>
			asString(reviewer.name) && reviewer.excludedFromReviewPool !== true,
	);
	const available = inRotation
		.filter((reviewer) => reviewer.effectiveIsAbsent !== true)
		.map((reviewer) => ({
			name: reviewer.name as string,
			count:
				typeof reviewer.assignmentCount === "number"
					? reviewer.assignmentCount
					: 0,
		}))
		.sort(
			(a, b) =>
				Number(b.name === next) - Number(a.name === next) ||
				a.count - b.count ||
				a.name.localeCompare(b.name),
		);
	const recent = Array.isArray(body.recentAssignments)
		? body.recentAssignments.flatMap((item) => {
				if (!isRecord(item) || typeof item.timestamp !== "number") return [];
				return [
					{
						prUrl: asString(item.prUrl),
						reviewerName: asString(item.reviewerName),
						timestamp: item.timestamp,
						urgent: item.urgent === true,
					},
				];
			})
		: [];
	return {
		kind: "team",
		team: parseTeam(body.selectedTeam),
		accessibleTeams: parseTeams(body.accessibleTeams),
		next,
		available,
		// Everyone away, tag-only reviewers included.
		absent: reviewers.flatMap((reviewer) => {
			const name = asString(reviewer.name);
			return name && reviewer.effectiveIsAbsent === true ? [name] : [];
		}),
		recent,
		duplicate: parseDuplicate(body.duplicate),
		notices: parseNotices(body.warnings),
	};
}

export function parseAssignmentView(result: CallToolResult): AssignmentView {
	const body: unknown = result.structuredContent;
	if (result.isError === true) return parseError(result, body);
	if (!isRecord(body)) return UNRECOGNIZED;
	if (Array.isArray(body.assigned)) return parseAssigned(body);
	if (Array.isArray(body.resolved)) return parsePreview(body);
	if (Array.isArray(body.accessibleTeams)) return parseTeamContext(body);
	return UNRECOGNIZED;
}

/** The teams a PR can also go to, from a `la_lista_get_context` result. */
export function parseCrossTeamTargets(
	result: CallToolResult,
): ViewTeam[] | undefined {
	const body: unknown = result.structuredContent;
	if (result.isError === true || !isRecord(body)) return undefined;
	if (!Array.isArray(body.crossTeamTargets)) return undefined;
	return parseTeams(body.crossTeamTargets);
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

/**
 * The preview's normalized request with the person's options, ready for
 * `la_lista_assign_pr`. The options must not change who is picked: the card
 * refreshes the preview first whenever they would.
 */
export function buildAssignArgs(
	view: PreviewView,
	options: AssignmentOptions,
	{ forceDuplicate }: { forceDuplicate: boolean },
): Record<string, unknown> {
	return { ...requestWithOptions(view.request, options), forceDuplicate };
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
		? `A Google Chat message was queued for: ${view.notifiedTeamSlugs.join(", ")}.`
		: "Google Chat was not notified.";
	return `The user assigned ${subject} from the La Lista card to ${who || "no reviewer"}. ${chat} Do not call la_lista_assign_pr again for this PR.`;
}

/**
 * What the model should know after the person edits the card, so a later
 * request in text does not undo it with the arguments it first sent.
 */
export function describeOptionsForModel(
	view: PreviewView,
	options: AssignmentOptions,
): string {
	const team = view.team?.slug ?? "the selected team";
	const who = view.reviewers
		.map((reviewer) => describeReviewer(reviewer, team))
		.join(" and ");
	const parts = [
		`${options.reviewerCount} reviewer${options.reviewerCount === 1 ? "" : "s"}`,
		options.teamSlugs.length > 0
			? `also from teams ${options.teamSlugs.join(", ")}`
			: "only from their own team",
		options.urgent ? "marked urgent" : "not urgent",
	];
	const link = parseContextUrl(options.contextUrl);
	if (link.ok && link.url) parts.push(`context link ${link.url}`);
	return `In the La Lista card the user set this assignment to ${parts.join(", ")}. Up next: ${who || "nobody available"}. The card's button assigns it, so wait for the user and do not call la_lista_assign_pr with the earlier arguments.`;
}

/** While a new preview loads or after it fails, nothing on the card is settled. */
export const PENDING_EDIT_FOR_MODEL =
	"The user is changing this assignment in the La Lista card and has not confirmed it. Wait for them and do not call la_lista_assign_pr.";

/** The click went out but its answer was lost, so it may have assigned. */
export function describeUnknownOutcomeForModel(view: PreviewView): string {
	return `The user pressed assign in the La Lista card for ${view.prUrl ?? "a pull request"}, but the answer was lost, so it may or may not be assigned. Ask the user to check La Lista before assigning it again, and do not call la_lista_assign_pr on your own.`;
}
