/**
 * What the person can change on the card before assigning, as the web form
 * offers it: urgent, a context link for the Chat message, how many reviewers,
 * and which other teams may take the PR. The count and the teams change who
 * gets picked, so they need a fresh preview; urgent and the link do not.
 */
export type AssignmentOptions = {
	urgent: boolean;
	/** What the person typed, kept as is until they assign. */
	contextUrl: string;
	reviewerCount: number;
	teamSlugs: string[];
};

/** The web form's cap on reviewers per assignment. */
export const MAX_REVIEWERS = 5;

type Request = Record<string, unknown>;

function slotsOf(request: Request): unknown[] {
	return Array.isArray(request.slots) ? request.slots : [];
}

export function optionsFromRequest(request: Request): AssignmentOptions {
	return {
		urgent: request.urgent === true,
		contextUrl:
			typeof request.contextUrl === "string" ? request.contextUrl : "",
		reviewerCount: Math.max(1, slotsOf(request).length),
		teamSlugs: Array.isArray(request.additionalTeamSlugs)
			? request.additionalTeamSlugs.filter(
					(slug): slug is string => typeof slug === "string",
				)
			: [],
	};
}

/**
 * The link the server gets: nothing when the field is empty, the trimmed URL
 * when it is an http(s) link, and `invalid` otherwise, which keeps the card
 * from assigning until it is fixed or cleared.
 */
export function parseContextUrl(
	text: string,
): { ok: true; url?: string } | { ok: false } {
	const trimmed = text.trim();
	if (trimmed === "") return { ok: true };
	try {
		const url = new URL(trimmed);
		if (url.protocol === "https:" || url.protocol === "http:") {
			return { ok: true, url: trimmed };
		}
	} catch {
		// Not a URL at all.
	}
	return { ok: false };
}

function isNamed(slot: unknown): boolean {
	return (
		typeof slot === "object" &&
		slot !== null &&
		(slot as Record<string, unknown>).strategy === "specific"
	);
}

/**
 * Extra reviewers join the way the last tag-based slot picks, since a tag
 * request may have no tag for plain picks, and as round-robin picks
 * otherwise.
 */
function resizeSlots(slots: unknown[], count: number): unknown[] {
	if (count <= slots.length) {
		// Drop picks from the end, round-robin ones first, so a reviewer the
		// agent named stays while there is room for them.
		const kept = [...slots];
		for (const named of [false, true]) {
			for (let index = kept.length - 1; index >= 0; index--) {
				if (kept.length <= count) break;
				if (isNamed(kept[index]) === named) kept.splice(index, 1);
			}
		}
		return kept;
	}
	const tagged = slots.findLast(
		(slot): slot is Record<string, unknown> =>
			typeof slot === "object" &&
			slot !== null &&
			typeof (slot as Record<string, unknown>).strategy === "string" &&
			((slot as Record<string, unknown>).strategy as string).startsWith("tag_"),
	);
	const extra = tagged
		? {
				strategy: tagged.strategy,
				...(typeof tagged.tagId === "string" ? { tagId: tagged.tagId } : {}),
			}
		: { strategy: "random" };
	return [
		...slots,
		...Array.from({ length: count - slots.length }, () => ({ ...extra })),
	];
}

/**
 * The request for `la_lista_preview_assignment` or `la_lista_assign_pr`: a
 * normalized request with the person's options on top. The context link goes
 * as typed; the card checks it only where the person can see and fix it.
 */
export function requestWithOptions(
	request: Request,
	options: AssignmentOptions,
): Request {
	const { notify: _notify, contextUrl: _contextUrl, ...rest } = request;
	const crossTeam = options.teamSlugs.length > 0;
	const contextUrl = options.contextUrl.trim();
	return {
		...rest,
		urgent: options.urgent,
		slots: resizeSlots(slotsOf(request), options.reviewerCount),
		additionalTeamSlugs: options.teamSlugs,
		crossTeamReview: crossTeam,
		excludeTeammates: crossTeam && request.excludeTeammates === true,
		...(contextUrl ? { contextUrl } : {}),
	};
}

/** Whether `next` picks reviewers differently from `current`. */
export function changesWhoIsPicked(
	current: AssignmentOptions,
	next: AssignmentOptions,
): boolean {
	// Order counts: the server builds the pool in this order, and it can
	// break a tie between two equally ranked reviewers.
	return (
		current.reviewerCount !== next.reviewerCount ||
		current.teamSlugs.length !== next.teamSlugs.length ||
		current.teamSlugs.some((slug, index) => next.teamSlugs[index] !== slug)
	);
}
