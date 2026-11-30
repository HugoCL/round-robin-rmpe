import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import {
	type AssignedView,
	type ErrorView,
	type PreviewView,
	parseAssignmentView,
	parseCrossTeamTargets,
	previewAction,
	type TeamView,
	type ViewTeam,
} from "./model";
import {
	type AssignmentOptions,
	changesWhoIsPicked,
	MAX_REVIEWERS,
	parseContextUrl,
} from "./options";

export type Submission =
	| { status: "idle" }
	| { status: "submitting" }
	| { status: "failed"; error: ErrorView }
	| { status: "unknown" };

/**
 * A preview asked again because the options changed who gets picked. Each
 * one carries the id it was sent with, so only the latest can land.
 */
export type Refresh =
	| { status: "idle" }
	| { status: "loading"; id: number }
	| { status: "failed"; id: number };

/** The other teams the PR can go to, loaded when the person asks for them. */
export type TeamTargets =
	| { status: "closed" }
	| { status: "loading" }
	| { status: "ready"; teams: ViewTeam[] }
	| { status: "failed" };

export type PreviewState = {
	kind: "preview";
	/** The latest preview the server returned; the button assigns this. */
	view: PreviewView;
	/**
	 * The first preview's request. Every new preview starts from it, so
	 * undoing an edit brings back the slots and teams the agent asked for.
	 */
	base: Record<string, unknown>;
	/** What the person has set, which may be ahead of `view` while it refreshes. */
	options: AssignmentOptions;
	contextOpen: boolean;
	refresh: Refresh;
	targets: TeamTargets;
	submission: Submission;
};

/** Everything the card can show. Each state renders on its own. */
export type CardState =
	| { kind: "waiting"; tool?: string; prUrl?: string }
	| { kind: "cancelled"; prUrl?: string }
	| PreviewState
	| { kind: "assigned"; view: AssignedView }
	| { kind: "team"; view: TeamView }
	| { kind: "error"; error: ErrorView }
	| { kind: "unrecognized" };

export type CardEvent =
	| { type: "tool-input"; tool?: string; arguments?: Record<string, unknown> }
	| { type: "tool-cancelled" }
	| { type: "tool-result"; result: CallToolResult }
	| { type: "set-urgent"; urgent: boolean }
	| { type: "set-context-url"; text: string }
	| { type: "open-context" }
	| { type: "set-reviewer-count"; count: number; refreshId: number }
	| { type: "toggle-team"; slug: string; refreshId: number }
	| { type: "retry-refresh"; refreshId: number }
	| { type: "refresh-result"; refreshId: number; result: CallToolResult }
	| { type: "refresh-error"; refreshId: number }
	| { type: "open-teams" }
	| { type: "teams-result"; result: CallToolResult }
	| { type: "teams-error" }
	| { type: "submit" }
	| { type: "submit-result"; result: CallToolResult }
	| { type: "submit-error" };

export const INITIAL_CARD_STATE: CardState = { kind: "waiting" };

function fromToolResult(result: CallToolResult): CardState {
	const view = parseAssignmentView(result);
	switch (view.kind) {
		case "preview":
			return {
				kind: "preview",
				view,
				base: view.request,
				options: view.options,
				contextOpen: view.options.contextUrl !== "",
				refresh: { status: "idle" },
				targets: { status: "closed" },
				submission: { status: "idle" },
			};
		case "assigned":
			return { kind: "assigned", view };
		case "team":
			return { kind: "team", view };
		case "error":
			return { kind: "error", error: view };
		case "unrecognized":
			return view;
	}
}

/**
 * Only a coded error proves the server assigned nothing. Anything else may
 * have come after the mutation committed, so the outcome is unknown.
 */
function fromSubmitResult(
	state: PreviewState,
	result: CallToolResult,
): CardState {
	const view = parseAssignmentView(result);
	if (view.kind === "assigned") return { kind: "assigned", view };
	return {
		...state,
		submission:
			view.kind === "error" && view.code !== "request_failed"
				? { status: "failed", error: view }
				: { status: "unknown" },
	};
}

/** The person can change the card only before they press assign. */
export function canEdit(state: CardState): state is PreviewState {
	return (
		state.kind === "preview" &&
		state.submission.status === "idle" &&
		state.view.team !== undefined
	);
}

/**
 * A context link the person can see and that is not a link. Without a PR URL
 * the field is hidden, and whatever the agent sent goes back untouched.
 */
export function contextNeedsFix(state: PreviewState): boolean {
	return (
		state.view.prUrl !== undefined &&
		!parseContextUrl(state.options.contextUrl).ok
	);
}

/**
 * Whether the button may assign now: the preview on screen is the one the
 * options produce, and the context link is valid.
 */
export function readyToAssign(state: PreviewState): boolean {
	return (
		state.refresh.status === "idle" &&
		!contextNeedsFix(state) &&
		previewAction(state.view).kind === "assign"
	);
}

function withOptions(
	state: PreviewState,
	options: AssignmentOptions,
	refreshId: number,
): PreviewState {
	if (!changesWhoIsPicked(state.view.options, options)) {
		// Back to what the preview already shows: nothing to ask again.
		return { ...state, options, refresh: { status: "idle" } };
	}
	return { ...state, options, refresh: { status: "loading", id: refreshId } };
}

function fromRefreshResult(
	state: PreviewState,
	refreshId: number,
	result: CallToolResult,
): PreviewState {
	const view = parseAssignmentView(result);
	if (view.kind !== "preview") {
		return { ...state, refresh: { status: "failed", id: refreshId } };
	}
	return {
		...state,
		view,
		// The person may have changed urgent or the link while it loaded.
		options: {
			...state.options,
			reviewerCount: view.options.reviewerCount,
			teamSlugs: view.options.teamSlugs,
		},
		refresh: { status: "idle" },
	};
}

function isCurrentRefresh(
	state: CardState,
	refreshId: number,
): state is PreviewState {
	return (
		state.kind === "preview" &&
		state.refresh.status === "loading" &&
		state.refresh.id === refreshId
	);
}

/**
 * The host speaks once per tool call: input, then a result or a cancel.
 * Anything it repeats after that is ignored, so a re-sent result can never
 * bring back a button the user already pressed. The card itself only moves
 * forward through `submit`, which works once: a failed click never retries,
 * because the assignment may already have gone through. Options change only
 * before that, and an option that changes who gets picked asks for a new
 * preview; the button waits for it.
 * Returning the same state object means nothing changed.
 */
export function reduceCard(state: CardState, event: CardEvent): CardState {
	switch (event.type) {
		case "tool-input":
			if (state.kind !== "waiting") return state;
			return {
				kind: "waiting",
				tool: event.tool ?? state.tool,
				prUrl:
					typeof event.arguments?.prUrl === "string"
						? event.arguments.prUrl
						: state.prUrl,
			};
		case "tool-cancelled":
			return state.kind === "waiting"
				? { kind: "cancelled", prUrl: state.prUrl }
				: state;
		case "tool-result":
			return state.kind === "waiting" ? fromToolResult(event.result) : state;
		case "set-urgent":
			if (!canEdit(state) || state.options.urgent === event.urgent) {
				return state;
			}
			return { ...state, options: { ...state.options, urgent: event.urgent } };
		case "set-context-url":
			if (!canEdit(state) || state.options.contextUrl === event.text) {
				return state;
			}
			return {
				...state,
				options: { ...state.options, contextUrl: event.text },
			};
		case "open-context":
			if (!canEdit(state) || state.contextOpen) return state;
			return { ...state, contextOpen: true };
		case "set-reviewer-count": {
			if (!canEdit(state)) return state;
			const count = Math.min(MAX_REVIEWERS, Math.max(1, event.count));
			if (count === state.options.reviewerCount) return state;
			return withOptions(
				state,
				{ ...state.options, reviewerCount: count },
				event.refreshId,
			);
		}
		case "toggle-team": {
			if (!canEdit(state)) return state;
			const { teamSlugs } = state.options;
			const next = teamSlugs.includes(event.slug)
				? teamSlugs.filter((slug) => slug !== event.slug)
				: [...teamSlugs, event.slug];
			return withOptions(
				state,
				{ ...state.options, teamSlugs: next },
				event.refreshId,
			);
		}
		case "retry-refresh":
			if (!canEdit(state) || state.refresh.status !== "failed") return state;
			return { ...state, refresh: { status: "loading", id: event.refreshId } };
		case "refresh-result":
			if (!isCurrentRefresh(state, event.refreshId)) return state;
			return fromRefreshResult(state, event.refreshId, event.result);
		case "refresh-error":
			if (!isCurrentRefresh(state, event.refreshId)) return state;
			return { ...state, refresh: { status: "failed", id: event.refreshId } };
		case "open-teams":
			if (
				!canEdit(state) ||
				state.targets.status === "ready" ||
				state.targets.status === "loading"
			) {
				return state;
			}
			return { ...state, targets: { status: "loading" } };
		case "teams-result": {
			if (state.kind !== "preview" || state.targets.status !== "loading") {
				return state;
			}
			const teams = parseCrossTeamTargets(event.result);
			return {
				...state,
				targets: teams ? { status: "ready", teams } : { status: "failed" },
			};
		}
		case "teams-error":
			if (state.kind !== "preview" || state.targets.status !== "loading") {
				return state;
			}
			return { ...state, targets: { status: "failed" } };
		case "submit":
			if (
				state.kind !== "preview" ||
				state.submission.status !== "idle" ||
				!readyToAssign(state)
			) {
				return state;
			}
			return { ...state, submission: { status: "submitting" } };
		case "submit-result":
			if (state.kind !== "preview" || state.submission.status !== "submitting")
				return state;
			return fromSubmitResult(state, event.result);
		case "submit-error":
			if (state.kind !== "preview" || state.submission.status !== "submitting")
				return state;
			return { ...state, submission: { status: "unknown" } };
	}
}
