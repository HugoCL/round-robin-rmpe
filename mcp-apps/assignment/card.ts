import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import {
	type AssignedView,
	canRetry,
	type ErrorView,
	type PreviewView,
	parseAssignmentView,
	previewAction,
} from "./model";

export type Submission =
	| { status: "idle" }
	| { status: "submitting" }
	| { status: "failed"; error: ErrorView };

/** Everything the card can show. Each state renders on its own. */
export type CardState =
	| { kind: "waiting"; tool?: string; prUrl?: string }
	| { kind: "cancelled"; prUrl?: string }
	| { kind: "preview"; view: PreviewView; submission: Submission }
	| { kind: "assigned"; view: AssignedView; fromCard: boolean }
	| { kind: "error"; error: ErrorView }
	| { kind: "unrecognized" };

export type CardEvent =
	| { type: "tool-input"; tool?: string; arguments?: Record<string, unknown> }
	| { type: "tool-cancelled" }
	| { type: "tool-result"; result: CallToolResult }
	| { type: "submit" }
	| { type: "submit-result"; result: CallToolResult }
	| { type: "submit-error"; message: string };

export const INITIAL_CARD_STATE: CardState = { kind: "waiting" };

function fromToolResult(result: CallToolResult): CardState {
	const view = parseAssignmentView(result);
	switch (view.kind) {
		case "preview":
			return { kind: "preview", view, submission: { status: "idle" } };
		case "assigned":
			return { kind: "assigned", view, fromCard: false };
		case "error":
			return { kind: "error", error: view };
		case "unrecognized":
			return view;
	}
}

function fromSubmitResult(
	preview: PreviewView,
	result: CallToolResult,
): CardState {
	const view = parseAssignmentView(result);
	if (view.kind === "assigned")
		return { kind: "assigned", view, fromCard: true };
	const error: ErrorView =
		view.kind === "error"
			? view
			: { kind: "error", code: "unrecognized", message: "Unexpected result." };
	return {
		kind: "preview",
		view: preview,
		submission: { status: "failed", error },
	};
}

/**
 * The host speaks once per tool call: input, then a result or a cancel.
 * Anything it repeats after that is ignored, so a re-sent result can never
 * bring back a button the user already pressed. The card itself only moves
 * forward through `submit`, which is refused while a request is in flight.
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
		case "submit":
			if (
				state.kind !== "preview" ||
				state.submission.status === "submitting" ||
				(state.submission.status === "failed" &&
					!canRetry(state.submission.error)) ||
				previewAction(state.view).kind !== "assign"
			) {
				return state;
			}
			return { ...state, submission: { status: "submitting" } };
		case "submit-result":
			if (state.kind !== "preview" || state.submission.status !== "submitting")
				return state;
			return fromSubmitResult(state.view, event.result);
		case "submit-error":
			if (state.kind !== "preview" || state.submission.status !== "submitting")
				return state;
			return {
				...state,
				submission: {
					status: "failed",
					error: {
						kind: "error",
						code: "request_failed",
						message: event.message,
					},
				},
			};
	}
}
