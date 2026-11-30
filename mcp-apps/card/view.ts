import {
	App,
	applyDocumentTheme,
	applyHostFonts,
	applyHostStyleVariables,
	type McpUiHostContext,
} from "@modelcontextprotocol/ext-apps";
import {
	type CardEvent,
	type CardState,
	canEdit,
	contextNeedsFix,
	INITIAL_CARD_STATE,
	type PreviewState,
	reduceCard,
} from "./card";
import { COPY, type Locale, resolveLocale } from "./copy";
import {
	type AssignedView,
	buildAssignArgs,
	describeAssignmentForModel,
	describeOptionsForModel,
	describeUnknownOutcomeForModel,
	type Notice,
	PENDING_EDIT_FOR_MODEL,
	type PreviewView,
	previewAction,
	prReference,
	reviewersByTeam,
	type TeamView,
	type ViewReviewer,
} from "./model";
import { MAX_REVIEWERS, parseContextUrl, requestWithOptions } from "./options";

const ASSIGN_TOOL = "la_lista_assign_pr";
const PREVIEW_TOOL = "la_lista_preview_assignment";
const CONTEXT_TOOL = "la_lista_get_context";
/** Shown in full; the rest of the rotation folds into "and N more". */
const ROTATION_ROWS = 6;

const ICONS = {
	external:
		'<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4h6v6M12 4 4.5 11.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
	check:
		'<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3.5 8.5 3 3 6-7" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg>',
	spinner:
		'<svg viewBox="0 0 16 16" aria-hidden="true" class="spin"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-opacity="0.3" stroke-width="2"/><path d="M14 8a6 6 0 0 0-6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
	urgent:
		'<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5 14 13H2L8 2.5Z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M8 6.5v3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><circle cx="8" cy="11.25" r="0.85" fill="currentColor"/></svg>',
	minus:
		'<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 8h8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
	plus: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 4v8M4 8h8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
	teams:
		'<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="6" cy="6" r="2.25" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M2 13c0-2.2 1.8-3.5 4-3.5s4 1.3 4 3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M10.5 3.9a2.25 2.25 0 1 1 0 4.2M11.5 9.6c1.5.3 2.5 1.5 2.5 3.4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
	link: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M7 9a2.8 2.8 0 0 0 4 0l2-2a2.8 2.8 0 0 0-4-4l-.6.6M9 7a2.8 2.8 0 0 0-4 0L3 9a2.8 2.8 0 0 0 4 4l.6-.6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
};

type Child = Node | string | false | null | undefined;

function el<K extends keyof HTMLElementTagNameMap>(
	tag: K,
	attrs: Record<string, string> = {},
	...children: Child[]
): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag);
	for (const [name, value] of Object.entries(attrs)) {
		node.setAttribute(name, value);
	}
	for (const child of children) {
		if (child) node.append(child);
	}
	return node;
}

function icon(name: keyof typeof ICONS, className = "icon"): HTMLSpanElement {
	const span = el("span", { class: className });
	span.innerHTML = ICONS[name];
	return span;
}

const root = document.getElementById("root") as HTMLElement;
const status = document.getElementById("status") as HTMLElement;
const app = new App({ name: "la-lista-card", version: "1.2.0" }, {});

let state: CardState = INITIAL_CARD_STATE;
let renderedKind: CardState["kind"] | undefined;

function locale(): Locale {
	return resolveLocale(app.getHostContext()?.locale);
}

function joinNames(names: string[]): string {
	return new Intl.ListFormat(locale(), { type: "conjunction" }).format(names);
}

function formatWhen(timestamp: number | undefined): string | undefined {
	if (timestamp === undefined) return undefined;
	const copy = COPY[locale()];
	const timeZone = app.getHostContext()?.timeZone;
	const dayKey = (at: number) =>
		new Intl.DateTimeFormat("en-CA", { timeZone }).format(at);
	const time = new Intl.DateTimeFormat(locale(), {
		hour: "numeric",
		minute: "2-digit",
		timeZone,
	}).format(timestamp);
	const now = Date.now();
	if (dayKey(timestamp) === dayKey(now)) return copy.today(time);
	if (dayKey(timestamp) === dayKey(now - 86_400_000)) {
		return copy.yesterday(time);
	}
	return copy.onDate(
		new Intl.DateTimeFormat(locale(), {
			day: "numeric",
			month: "short",
			timeZone,
		}).format(timestamp),
	);
}

function slug(teamSlug: string): HTMLElement {
	return el("code", { class: "slug", translate: "no" }, `/${teamSlug}`);
}

/** The PR link and the team, when there is either. */
function metaRow(
	prUrl: string | undefined,
	team: { name: string } | undefined,
): HTMLElement | null {
	const pr = prLink(prUrl, { withIcon: true });
	if (!pr && !team) return null;
	return el(
		"div",
		{ class: "meta" },
		pr,
		team && el("span", { class: "team" }, team.name),
	);
}

function from(teamSlug: string | undefined, own: boolean): Node {
	const copy = COPY[locale()];
	return own
		? document.createTextNode(copy.ownTeam)
		: el("span", { class: "from" }, `${copy.fromTeam} `, slug(teamSlug ?? ""));
}

/**
 * The reviewer display: a muted label, then who gets the PR in the accent
 * color. Reviewers from another team say where they come from, each on their
 * own row when the PR goes to several teams at once.
 */
function reviewerDisplay(
	label: string,
	reviewers: ViewReviewer[],
	teamSlug: string | undefined,
	{ mark, urgent }: { mark?: Node; urgent: boolean },
): HTMLElement[] {
	const copy = COPY[locale()];
	const heading = el(
		"h2",
		{ class: "lead", tabindex: "-1", "data-focus": "lead" },
		el(
			"span",
			{ class: "lead-label" },
			mark,
			label,
			urgent && el("span", { class: "badge" }, copy.urgent),
		),
	);
	const groups = reviewersByTeam(reviewers, teamSlug);
	const crossTeam = groups.some((group) => !group.own);
	if (crossTeam && reviewers.length > 1) {
		const rows = el("span", { class: "rows" });
		for (const group of groups) {
			for (const name of group.names) {
				rows.append(
					el(
						"span",
						{ class: "row" },
						el("span", { class: "names", translate: "no" }, name),
						el("span", { class: "row-team" }, from(group.teamSlug, group.own)),
					),
				);
			}
		}
		heading.append(rows);
		return [heading];
	}
	heading.append(
		el(
			"span",
			{ class: "names", translate: "no" },
			joinNames(reviewers.map((reviewer) => reviewer.name)),
		),
	);
	if (!crossTeam) return [heading];
	return [
		heading,
		el("p", { class: "teams" }, from(groups[0]?.teamSlug, false)),
	];
}

/** "a, b y c" with each item kept as its own node. */
function listOf(items: Node[]): Node[] {
	return new Intl.ListFormat(locale(), { type: "conjunction" })
		.formatToParts(items.map((_, index) => String(index)))
		.map((part) =>
			part.type === "element"
				? items[Number(part.value)]
				: document.createTextNode(part.value),
		);
}

function noticeText(notice: Notice): string {
	const copy = COPY[locale()];
	switch (notice.code) {
		case "inferred_pr_url":
			return copy.inferredPrUrl;
		case "cross_team_without_targets":
			return copy.crossTeamWithoutTargets;
		case "unknown_team":
			return copy.unknownTeam(
				notice.teamSlug ? `/${notice.teamSlug}` : undefined,
			);
		case "notification_skipped_missing_pr_url":
			return copy.chatSkipped;
		case "other":
			return notice.message;
	}
}

function notices(items: (HTMLElement | null | false)[]): HTMLElement | null {
	const present = items.filter((item): item is HTMLElement => Boolean(item));
	return present.length > 0
		? el("div", { class: "notices" }, ...present)
		: null;
}

function notice(text: string, tone: "quiet" | "warn" | "danger" = "quiet") {
	return el("p", { class: `notice notice-${tone}` }, text);
}

function button(
	attrs: Record<string, string>,
	onClick: () => void,
	...children: Child[]
): HTMLButtonElement {
	const node = el("button", { type: "button", ...attrs }, ...children);
	node.addEventListener("click", onClick);
	return node;
}

/** The team chips: every team the PR can also go to, and any already chosen. */
function teamsField(state: PreviewState, editable: boolean): HTMLElement {
	const copy = COPY[locale()];
	const { targets, options } = state;
	const known = targets.status === "ready" ? targets.teams : [];
	const teams = [
		...known,
		...options.teamSlugs
			.filter((teamSlug) => !known.some((team) => team.slug === teamSlug))
			.map((teamSlug) => ({ slug: teamSlug, name: `/${teamSlug}` })),
	];
	const chips = el(
		"div",
		{ class: "chips", role: "group", "aria-labelledby": "teams-label" },
		...teams.map((team) => {
			const chip = button(
				{
					class: "chip",
					"aria-pressed": String(options.teamSlugs.includes(team.slug)),
					"data-focus": `team:${team.slug}`,
					translate: "no",
				},
				() =>
					changeOptions((refreshId) => ({
						type: "toggle-team",
						slug: team.slug,
						refreshId,
					})),
				team.name,
			);
			chip.disabled = !editable;
			return chip;
		}),
	);
	let status: HTMLElement | null = null;
	if (targets.status === "closed") {
		const load = button(
			{ class: "link", "data-focus": "more-teams" },
			() => void openTeams(),
			copy.moreTeams,
		);
		load.disabled = !editable;
		status = el("p", { class: "hint" }, load);
	} else if (targets.status === "loading") {
		status = el("p", { class: "hint" }, copy.teamsLoading);
	} else if (targets.status === "failed") {
		const retry = button(
			{ class: "link", "data-focus": "teams-retry" },
			() => void openTeams(),
			copy.retry,
		);
		retry.disabled = !editable;
		status = el("p", { class: "hint" }, `${copy.teamsFailed} `, retry);
	} else if (targets.status === "ready" && teams.length === 0) {
		status = el("p", { class: "hint" }, copy.noOtherTeams);
	}
	return el(
		"div",
		{ class: "field", tabindex: "-1", "data-focus": "teams" },
		el("p", { class: "field-label", id: "teams-label" }, copy.otherTeams),
		teams.length > 0 && chips,
		status,
	);
}

function contextField(state: PreviewState, editable: boolean): HTMLElement {
	const copy = COPY[locale()];
	const input = el("input", {
		id: "context-url",
		name: "contextUrl",
		class: "input",
		// type="url" has no caret API, which a render needs to keep the caret.
		type: "text",
		inputmode: "url",
		autocapitalize: "off",
		autocomplete: "off",
		spellcheck: "false",
		placeholder: "https://…",
		"aria-describedby": "context-error",
		"data-focus": "context",
	});
	input.value = state.options.contextUrl;
	input.disabled = !editable;
	const error = el(
		"p",
		{ class: "field-error", id: "context-error" },
		copy.contextInvalid,
	);
	const showError = () => {
		const invalid = contextTouched && !parseContextUrl(input.value).ok;
		error.hidden = !invalid;
		input.setAttribute("aria-invalid", String(invalid));
	};
	showError();
	// Typing updates the state without a render, so the field keeps its
	// caret and a click on the button is never lost to a rebuilt card.
	input.addEventListener("input", () => {
		dispatch({ type: "set-context-url", text: input.value }, { quiet: true });
		showError();
	});
	input.addEventListener("change", () => {
		contextTouched = true;
		showError();
		tellModelSoon();
	});
	input.addEventListener("keydown", (event) => {
		if (event.key === "Enter") input.dispatchEvent(new Event("change"));
	});
	input.addEventListener("compositionstart", () => {
		composing = true;
	});
	input.addEventListener("compositionend", () => {
		composing = false;
		flushRender();
	});
	return el(
		"div",
		{ class: "field" },
		el(
			"label",
			{ class: "field-label", for: "context-url" },
			copy.contextLabel,
		),
		input,
		error,
	);
}

/** Urgent, how many reviewers, other teams and a context link, as on the web. */
function renderOptions(state: PreviewState): HTMLElement {
	const copy = COPY[locale()];
	const editable = canEdit(state);
	const { options, view } = state;

	const urgent = button(
		{
			class: "chip chip-urgent",
			"aria-pressed": String(options.urgent),
			"data-focus": "urgent",
		},
		() => {
			dispatch({ type: "set-urgent", urgent: !options.urgent });
			tellModelSoon();
		},
		icon("urgent"),
		copy.urgent,
	);
	const setCount = (count: number) =>
		changeOptions((refreshId) => ({
			type: "set-reviewer-count",
			count,
			refreshId,
		}));
	const fewer = button(
		{
			class: "step",
			"aria-label": copy.removeReviewer,
			"data-focus": "fewer",
		},
		() => setCount(options.reviewerCount - 1),
		icon("minus"),
	);
	const more = button(
		{ class: "step", "aria-label": copy.addReviewer, "data-focus": "more" },
		() => setCount(options.reviewerCount + 1),
		icon("plus"),
	);
	fewer.disabled = !editable || options.reviewerCount <= 1;
	more.disabled = !editable || options.reviewerCount >= MAX_REVIEWERS;
	const stepper = el(
		"div",
		{ class: "stepper", role: "group", "aria-label": copy.reviewers },
		fewer,
		el(
			"span",
			{ class: "count", "aria-live": "polite" },
			copy.reviewerCount(options.reviewerCount),
		),
		more,
	);

	const teamsOpen =
		state.targets.status !== "closed" || options.teamSlugs.length > 0;
	// A context link only travels in the Google Chat message.
	const contextAvailable = view.prUrl !== undefined;
	const row = el(
		"div",
		{ class: "chips" },
		urgent,
		stepper,
		!teamsOpen &&
			button(
				{ class: "chip", "data-focus": "open-teams" },
				() => void openTeams(),
				icon("teams"),
				copy.otherTeams,
			),
		contextAvailable &&
			!state.contextOpen &&
			button(
				{ class: "chip", "data-focus": "open-context" },
				() => {
					focusNext = "context";
					dispatch({ type: "open-context" });
				},
				icon("link"),
				copy.context,
			),
	);
	for (const control of row.querySelectorAll("button")) {
		if (!editable) control.disabled = true;
	}
	return el(
		"div",
		{ class: "options" },
		row,
		teamsOpen && teamsField(state, editable),
		contextAvailable && state.contextOpen && contextField(state, editable),
	);
}

function renderPreview(state: PreviewState): HTMLElement[] {
	const copy = COPY[locale()];
	const { view, submission, refresh } = state;
	const action = previewAction(view);
	const nodes: (HTMLElement | null)[] = [metaRow(view.prUrl, view.team)];
	// Until a new preview lands, the one on screen is out of date.
	const result = el("div", {
		class: refresh.status === "idle" ? "result" : "result stale",
		"aria-busy": String(refresh.status === "loading"),
	});

	if (view.reviewers.length === 0) {
		const reasons = new Set(view.failedSlots.map((slot) => slot.reason));
		reasons.delete("no_candidates");
		const reason = action.kind === "blocked" ? action.reason : "no_reviewers";
		result.append(
			el(
				"div",
				{ class: "quiet-state" },
				el(
					"h2",
					{ class: "quiet-title", tabindex: "-1", "data-focus": "lead" },
					copy.blocked[reason],
				),
				...(reasons.size > 0
					? [...reasons].map((item) => el("p", {}, copy.failure[item]))
					: reason === "no_reviewers" && view.team
						? [el("p", {}, copy.tryAnotherTeam)]
						: []),
			),
		);
	} else {
		result.append(
			...reviewerDisplay(
				view.reviewers.length > 1 ? copy.nextMany : copy.nextOne,
				view.reviewers,
				view.team?.slug,
				// The pressed Urgent chip below already says it.
				{ urgent: false },
			),
		);
		const failed = failedReasons(view);
		if (failed) result.append(failed);
		if (action.kind === "blocked") {
			result.append(el("p", { class: "blocked" }, copy.blocked[action.reason]));
		}
	}
	nodes.push(result);

	const settled =
		submission.status === "failed" || submission.status === "unknown";
	if (view.team && !settled) nodes.push(renderOptions(state));

	nodes.push(
		notices([
			view.duplicate &&
				notice(
					copy.duplicate(
						view.duplicate.reviewerName,
						formatWhen(view.duplicate.timestamp),
					),
					"warn",
				),
			...view.notices.map((item) => notice(noticeText(item))),
			refresh.status === "failed" &&
				el(
					"p",
					{ class: "notice notice-danger" },
					`${copy.refreshFailed} `,
					button(
						{ class: "link", "data-focus": "retry" },
						retryRefresh,
						copy.retry,
					),
				),
			submission.status === "failed" &&
				el(
					"p",
					{ class: "notice notice-danger" },
					el("strong", {}, `${copy.assignFailed}. `),
					copy.errorDetail(submission.error.code),
				),
			submission.status === "unknown" &&
				el(
					"p",
					{ class: "notice notice-danger" },
					el("strong", {}, `${copy.assignUnknown}. `),
					copy.assignUnknownDetail,
				),
		]),
	);

	if (
		action.kind === "assign" &&
		refresh.status !== "failed" &&
		(submission.status === "idle" || submission.status === "submitting")
	) {
		const busy =
			submission.status === "submitting"
				? copy.assigning
				: refresh.status === "loading"
					? copy.refreshing
					: null;
		const label = !action.postsToChat
			? copy.assign
			: action.forceDuplicate
				? copy.assignAnywayAndPost
				: copy.assignAndPost;
		// Both labels share one grid cell, so the button keeps its width.
		// A render can wait while the button is held, so the click must act on
		// the preview this button showed, never on one that landed meanwhile.
		const primary = button(
			{ class: "primary", "data-focus": "action" },
			() => {
				if (busy || state.kind !== "preview" || state.view !== view) {
					flushRender();
					return;
				}
				void submit();
			},
			el("span", { class: "label" }, label),
			el("span", { class: "busy" }, icon("spinner"), busy ?? copy.assigning),
		);
		if (busy) primary.setAttribute("aria-disabled", "true");
		nodes.push(
			el(
				"div",
				{ class: "actions" },
				primary,
				!action.postsToChat &&
					el("p", { class: "hint" }, copy.noChatWithoutUrl),
			),
		);
	}
	return nodes.filter((node): node is HTMLElement => node !== null);
}

function failedReasons(view: PreviewView): HTMLElement | null {
	if (view.failedSlots.length === 0) return null;
	const copy = COPY[locale()];
	const reasons = [...new Set(view.failedSlots.map((slot) => slot.reason))];
	return el(
		"ul",
		{ class: "failed" },
		...reasons.map((reason) =>
			el(
				"li",
				{},
				el("span", { class: "empty-slot" }, copy.emptySlot),
				copy.failure[reason],
			),
		),
	);
}

function renderAssigned(view: AssignedView): HTMLElement[] {
	const copy = COPY[locale()];
	const otherTeams = view.notifiedTeamSlugs.some(
		(teamSlug) => teamSlug !== view.team.slug,
	);
	let chat: HTMLElement;
	if (!view.notificationQueued) {
		chat = el("p", { class: "chat" }, copy.chatSkipped);
	} else if (otherTeams) {
		chat = el(
			"p",
			{ class: "chat" },
			`${copy.postedToChannels} `,
			...listOf(
				view.notifiedTeamSlugs.map((teamSlug) =>
					teamSlug === view.team.slug
						? document.createTextNode(view.team.name)
						: slug(teamSlug),
				),
			),
			".",
		);
	} else {
		chat = el("p", { class: "chat" }, copy.postedToChat(view.team.name));
	}
	return [
		metaRow(view.prUrl, view.team),
		...reviewerDisplay(copy.assignedTo, view.reviewers, view.team.slug, {
			mark: icon("check", "icon icon-done"),
			urgent: view.urgent,
		}),
		chat,
		notices(
			view.notices
				.filter((item) => item.code !== "notification_skipped_missing_pr_url")
				.map((item) => notice(noticeText(item))),
		),
	].filter((node): node is HTMLElement => node !== null);
}

function prLink(
	url: string | undefined,
	{ withIcon = false }: { withIcon?: boolean } = {},
): HTMLElement | null {
	const reference = prReference(url);
	if (!reference) return null;
	const link = el(
		"a",
		{
			class: "pr",
			href: reference.href,
			target: "_blank",
			rel: "noreferrer",
			title: COPY[locale()].openPr(reference.label),
		},
		el("span", { class: "pr-label", translate: "no" }, reference.label),
		withIcon && icon("external"),
	);
	link.addEventListener("click", (event) => {
		event.preventDefault();
		void app.openLink({ url: reference.href }).catch(() => undefined);
	});
	return link;
}

/** `la_lista_get_context`: who is next, the rotation, who is away, and lately. */
function renderTeam(view: TeamView): HTMLElement[] {
	const copy = COPY[locale()];
	if (!view.team) {
		return [
			el(
				"div",
				{ class: "quiet-state" },
				el(
					"h2",
					{ class: "quiet-title", tabindex: "-1", "data-focus": "lead" },
					copy.severalTeams,
				),
				el("p", {}, copy.severalTeamsDetail),
				el(
					"ul",
					{ class: "team-list" },
					...view.accessibleTeams.map((team) =>
						el("li", {}, `${team.name} `, slug(team.slug)),
					),
				),
			),
		];
	}

	const nodes: (HTMLElement | null)[] = [metaRow(undefined, view.team)];
	if (view.next) {
		nodes.push(
			...reviewerDisplay(
				copy.nextOne,
				[{ slotIndex: 0, name: view.next }],
				view.team.slug,
				{ urgent: false },
			),
		);
	} else {
		nodes.push(
			el(
				"h2",
				{ class: "quiet-title", tabindex: "-1", "data-focus": "lead" },
				copy.nobodyAvailable,
			),
		);
	}

	if (view.available.length > 0) {
		const shown = view.available.slice(0, ROTATION_ROWS);
		const hidden = view.available.length - shown.length;
		nodes.push(
			el(
				"section",
				{ class: "section", "aria-labelledby": "rotation-label" },
				el(
					"div",
					{ class: "section-head" },
					el("h3", { id: "rotation-label" }, copy.rotation),
					el("span", { "aria-hidden": "true" }, copy.assignments),
				),
				el(
					"ol",
					{ class: "roster" },
					...shown.map((reviewer) =>
						el(
							"li",
							{ class: reviewer.name === view.next ? "is-next" : "" },
							el(
								"span",
								{ class: "roster-name", translate: "no" },
								reviewer.name,
							),
							el(
								"span",
								{ class: "roster-count" },
								el(
									"span",
									{ class: "visually-hidden" },
									`${copy.assignments}: `,
								),
								String(reviewer.count),
							),
						),
					),
					hidden > 0 && el("li", { class: "roster-more" }, copy.more(hidden)),
				),
			),
		);
	}

	if (view.absent.length > 0) {
		nodes.push(
			el(
				"p",
				{ class: "absent" },
				el("span", { class: "absent-label" }, `${copy.absent} `),
				el("span", { translate: "no" }, joinNames(view.absent)),
			),
		);
	}

	const recent = view.recent.slice(0, 3);
	if (recent.length > 0) {
		nodes.push(
			el(
				"section",
				{ class: "section", "aria-labelledby": "recent-label" },
				el(
					"div",
					{ class: "section-head" },
					el("h3", { id: "recent-label" }, copy.recent),
				),
				el(
					"ul",
					{ class: "recent" },
					...recent.map((item) =>
						el(
							"li",
							{},
							el(
								"span",
								{ class: "recent-who" },
								el("span", { translate: "no" }, item.reviewerName ?? "—"),
								item.urgent && el("span", { class: "badge" }, copy.urgent),
							),
							el(
								"span",
								{ class: "recent-what" },
								prLink(item.prUrl),
								el("span", { class: "when" }, formatWhen(item.timestamp) ?? ""),
							),
						),
					),
				),
			),
		);
	}

	nodes.push(
		notices([
			view.duplicate &&
				notice(
					copy.duplicate(
						view.duplicate.reviewerName,
						formatWhen(view.duplicate.timestamp),
					),
					"warn",
				),
			...view.notices.map((item) => notice(noticeText(item))),
		]),
	);
	return nodes.filter((node): node is HTMLElement => node !== null);
}

function waitingLabel(tool: string | undefined): string {
	const copy = COPY[locale()];
	if (tool === ASSIGN_TOOL) return copy.assigning;
	if (tool === CONTEXT_TOOL) return copy.loadingTeam;
	return copy.checking;
}

function renderState(): (HTMLElement | null)[] {
	const copy = COPY[locale()];
	switch (state.kind) {
		case "waiting":
			return [
				metaRow(state.prUrl, undefined),
				el(
					"div",
					{ class: "lead" },
					el("span", { class: "lead-label" }, waitingLabel(state.tool)),
					el("span", { class: "skeleton", "aria-hidden": "true" }),
				),
			];
		case "cancelled":
			return [
				metaRow(state.prUrl, undefined),
				el(
					"div",
					{ class: "quiet-state" },
					el("p", { class: "quiet-title" }, copy.cancelled),
					el("p", {}, copy.cancelledDetail),
				),
			];
		case "preview":
			return renderPreview(state);
		case "assigned":
			return renderAssigned(state.view);
		case "team":
			return renderTeam(state.view);
		case "error":
			return [
				el(
					"div",
					{ class: "quiet-state" },
					el(
						"h2",
						{ class: "quiet-title", tabindex: "-1", "data-focus": "lead" },
						copy.previewFailed,
					),
					el("p", {}, copy.errorDetail(state.error.code)),
				),
			];
		case "unrecognized":
			return [el("p", { class: "quiet-state" }, copy.unrecognized)];
	}
}

/** Where focus goes after the next render, when it should move on purpose. */
let focusNext: string | undefined;
let contextTouched = false;
let pointerDown = false;
let composing = false;
let renderPending = false;

/**
 * A render rebuilds the card. One that lands while the pointer is down would
 * swallow the click, and one mid-composition would break the typed text, so
 * those wait until the press or the composition ends.
 */
function render() {
	if (pointerDown || composing) {
		renderPending = true;
		return;
	}
	renderPending = false;
	renderNow();
}

function flushRender() {
	if (renderPending) render();
}

document.addEventListener(
	"pointerdown",
	() => {
		pointerDown = true;
	},
	true,
);
function releasePointer() {
	pointerDown = false;
	flushRender();
}

for (const type of ["pointerup", "pointercancel"]) {
	// After the click handlers, so the click lands on the button it started on.
	document.addEventListener(type, () => setTimeout(releasePointer));
}
// A press dragged out of the frame may never send its pointerup here.
document.documentElement.addEventListener("pointerleave", releasePointer);
window.addEventListener("blur", releasePointer);

function renderNow() {
	const active = document.activeElement as HTMLElement | null;
	const focused = focusNext ?? active?.dataset?.focus;
	const caret =
		active instanceof HTMLInputElement && !focusNext
			? [active.selectionStart, active.selectionEnd]
			: undefined;
	focusNext = undefined;
	const card = el("section", { class: "card", "data-state": state.kind });
	card.append(...renderState().filter((node) => node !== null));
	if (renderedKind !== undefined && renderedKind !== state.kind) {
		card.classList.add("enter");
	}
	renderedKind = state.kind;
	root.replaceChildren(card);
	if (!focused) return;
	const target =
		root.querySelector<HTMLElement>(`[data-focus="${focused}"]`) ??
		root.querySelector<HTMLElement>('[data-focus="lead"]');
	if (!target || (target as HTMLButtonElement).disabled) {
		root.querySelector<HTMLElement>('[data-focus="lead"]')?.focus({
			preventScroll: true,
		});
		return;
	}
	target.focus({ preventScroll: true });
	if (caret && target instanceof HTMLInputElement) {
		target.setSelectionRange(caret[0], caret[1]);
	}
}

let lastAnnounced = "";

function announce(text: string) {
	if (text === lastAnnounced) return;
	lastAnnounced = text;
	status.textContent = text;
}

function announcement(): string | null {
	const copy = COPY[locale()];
	switch (state.kind) {
		case "preview": {
			if (state.submission.status === "submitting") return copy.assigning;
			if (state.submission.status === "failed") return copy.assignFailed;
			if (state.submission.status === "unknown") return copy.assignUnknown;
			if (state.refresh.status === "loading") return copy.refreshing;
			if (state.refresh.status === "failed") return copy.refreshFailed;
			const names = state.view.reviewers.map((reviewer) => reviewer.name);
			return names.length > 0
				? `${state.view.reviewers.length > 1 ? copy.nextMany : copy.nextOne} ${joinNames(names)}`
				: copy.blocked.no_reviewers;
		}
		case "assigned":
			return copy.announceAssigned(
				joinNames(state.view.reviewers.map((reviewer) => reviewer.name)),
			);
		case "team":
			return state.view.next
				? `${copy.nextOne} ${state.view.next}`
				: copy.nobodyAvailable;
		case "cancelled":
			return `${copy.cancelled}. ${copy.cancelledDetail}`;
		case "error":
			return copy.previewFailed;
		default:
			return null;
	}
}

/**
 * Applies `event` and returns the new state, or null when nothing changed.
 * A quiet event updates the state without rebuilding the card.
 */
function dispatch(
	event: CardEvent,
	{ quiet = false }: { quiet?: boolean } = {},
): CardState | null {
	const previous = state;
	state = reduceCard(state, event);
	if (state === previous) return null;
	if (quiet) return state;
	render();
	const text = announcement();
	if (text) announce(text);
	return state;
}

let modelTimer: ReturnType<typeof setTimeout> | undefined;

function tellModel(text: string) {
	void app
		.updateModelContext({ content: [{ type: "text", text }] })
		.catch(() => undefined);
}

/**
 * Tells the model what the person set, once they stop changing it. Each
 * update replaces the last one, so a preview still loading or one that failed
 * says nothing is settled rather than leaving an older setup in place.
 */
function tellModelSoon() {
	clearTimeout(modelTimer);
	if (!canEdit(state)) return;
	if (state.refresh.status !== "idle") {
		// Right away: the setup the model last heard is no longer on screen.
		tellModel(PENDING_EDIT_FOR_MODEL);
		return;
	}
	modelTimer = setTimeout(() => {
		if (!canEdit(state) || state.refresh.status !== "idle") return;
		tellModel(describeOptionsForModel(state.view, state.options));
	}, 400);
}

let lastRefreshId = 0;

/** Applies an option change and asks for a new preview when it needs one. */
function changeOptions(event: (refreshId: number) => CardEvent) {
	const refreshId = ++lastRefreshId;
	const changed = dispatch(event(refreshId));
	if (changed?.kind !== "preview") return;
	if (
		changed.refresh.status === "loading" &&
		changed.refresh.id === refreshId
	) {
		void refreshPreview(changed, refreshId);
	}
	tellModelSoon();
}

function retryRefresh() {
	if (state.kind !== "preview") return;
	const refreshId = ++lastRefreshId;
	const changed = dispatch({ type: "retry-refresh", refreshId });
	if (changed?.kind === "preview") void refreshPreview(changed, refreshId);
}

async function refreshPreview(from: PreviewState, refreshId: number) {
	let settled: CardState | null;
	try {
		const result = await app.callServerTool({
			name: PREVIEW_TOOL,
			arguments: requestWithOptions(from.base, from.options),
		});
		settled = dispatch({ type: "refresh-result", refreshId, result });
	} catch {
		settled = dispatch({ type: "refresh-error", refreshId });
	}
	if (settled?.kind === "preview") tellModelSoon();
}

async function openTeams() {
	focusNext = "teams";
	const opened = dispatch({ type: "open-teams" });
	if (opened?.kind !== "preview" || opened.targets.status !== "loading") return;
	try {
		const result = await app.callServerTool({
			name: CONTEXT_TOOL,
			arguments: { teamSlug: opened.view.team?.slug },
		});
		dispatch({ type: "teams-result", result });
	} catch {
		dispatch({ type: "teams-error" });
	}
}

async function submit() {
	if (state.kind === "preview" && contextNeedsFix(state)) {
		contextTouched = true;
		focusNext = "context";
		render();
		return;
	}
	const started = dispatch({ type: "submit" });
	if (started?.kind !== "preview") return;
	const action = previewAction(started.view);
	if (action.kind !== "assign") return;
	let settled: CardState | null;
	try {
		const result = await app.callServerTool({
			name: ASSIGN_TOOL,
			arguments: buildAssignArgs(started.view, started.options, {
				forceDuplicate: action.forceDuplicate,
			}),
		});
		settled = dispatch({ type: "submit-result", result });
	} catch {
		settled = dispatch({ type: "submit-error" });
	}
	clearTimeout(modelTimer);
	if (settled?.kind === "assigned") {
		tellModel(describeAssignmentForModel(settled.view));
	} else if (
		settled?.kind === "preview" &&
		settled.submission.status === "unknown"
	) {
		tellModel(describeUnknownOutcomeForModel(settled.view));
	}
}

function applyHostContext(context: McpUiHostContext | undefined) {
	if (!context) return;
	if (context.theme) applyDocumentTheme(context.theme);
	if (context.styles?.variables)
		applyHostStyleVariables(context.styles.variables);
	if (context.styles?.css?.fonts) applyHostFonts(context.styles.css.fonts);
	const insets = context.safeAreaInsets;
	if (insets) {
		for (const side of ["top", "right", "bottom", "left"] as const) {
			document.documentElement.style.setProperty(
				`--safe-${side}`,
				`${insets[side]}px`,
			);
		}
	}
	document.documentElement.lang = locale();
}

app.ontoolinput = (params) =>
	dispatch({
		type: "tool-input",
		tool: app.getHostContext()?.toolInfo?.tool.name,
		arguments: params.arguments,
	});
app.ontoolcancelled = () => dispatch({ type: "tool-cancelled" });
app.ontoolresult = (result) => dispatch({ type: "tool-result", result });
app.onhostcontextchanged = () => {
	applyHostContext(app.getHostContext());
	render();
};

render();
app.connect().then(() => {
	applyHostContext(app.getHostContext());
	render();
});
