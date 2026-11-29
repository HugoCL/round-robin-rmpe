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
	INITIAL_CARD_STATE,
	reduceCard,
} from "./card";
import { COPY, type Locale, resolveLocale } from "./copy";
import {
	type AssignedView,
	buildAssignArgs,
	describeAssignmentForModel,
	type Notice,
	type PreviewView,
	previewAction,
	prReference,
	reviewersByTeam,
	type ViewReviewer,
} from "./model";

const ASSIGN_TOOL = "la_lista_assign_pr";

const ICONS = {
	external:
		'<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4h6v6M12 4 4.5 11.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
	check:
		'<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3.5 8.5 3 3 6-7" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg>',
	spinner:
		'<svg viewBox="0 0 16 16" aria-hidden="true" class="spin"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-opacity="0.3" stroke-width="2"/><path d="M14 8a6 6 0 0 0-6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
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
const app = new App({ name: "la-lista-assignment", version: "1.1.0" }, {});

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
	const copy = COPY[locale()];
	const reference = prReference(prUrl);
	if (!reference && !team) return null;
	let pr: HTMLElement | null = null;
	if (reference) {
		pr = el(
			"a",
			{
				class: "pr",
				href: reference.href,
				target: "_blank",
				rel: "noreferrer",
				title: copy.openPr(reference.label),
			},
			el("span", { class: "pr-label", translate: "no" }, reference.label),
			icon("external"),
		);
		pr.addEventListener("click", (event) => {
			event.preventDefault();
			void app.openLink({ url: reference.href }).catch(() => undefined);
		});
	}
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

function renderPreview(
	view: PreviewView,
	submission: Extract<CardState, { kind: "preview" }>["submission"],
): HTMLElement[] {
	const copy = COPY[locale()];
	const action = previewAction(view);
	const nodes: (HTMLElement | null)[] = [metaRow(view.prUrl, view.team)];

	if (action.kind === "blocked" && view.reviewers.length === 0) {
		const reasons = new Set(view.failedSlots.map((slot) => slot.reason));
		reasons.delete("no_candidates");
		nodes.push(
			el(
				"div",
				{ class: "quiet-state" },
				el(
					"h2",
					{ class: "quiet-title", tabindex: "-1", "data-focus": "lead" },
					copy.blocked[action.reason],
				),
				...(reasons.size > 0
					? [...reasons].map((reason) => el("p", {}, copy.failure[reason]))
					: action.reason === "no_reviewers"
						? [el("p", {}, copy.tryAnotherTeam)]
						: []),
			),
		);
	} else {
		nodes.push(
			...reviewerDisplay(
				view.reviewers.length > 1 ? copy.nextMany : copy.nextOne,
				view.reviewers,
				view.team?.slug,
				{ urgent: view.urgent },
			),
			failedReasons(view),
		);
		if (action.kind === "blocked") {
			nodes.push(el("p", { class: "blocked" }, copy.blocked[action.reason]));
		}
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
		(submission.status === "idle" || submission.status === "submitting")
	) {
		const submitting = submission.status === "submitting";
		const label = !action.postsToChat
			? copy.assign
			: action.forceDuplicate
				? copy.assignAnywayAndPost
				: copy.assignAndPost;
		// Both labels share one grid cell, so the button keeps its width.
		const button = el(
			"button",
			{ type: "button", class: "primary", "data-focus": "action" },
			el("span", { class: "label" }, label),
			el("span", { class: "busy" }, icon("spinner"), copy.assigning),
		);
		if (submitting) button.setAttribute("aria-disabled", "true");
		button.addEventListener("click", () => void submit());
		nodes.push(
			el(
				"div",
				{ class: "actions" },
				button,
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

function renderState(): (HTMLElement | null)[] {
	const copy = COPY[locale()];
	switch (state.kind) {
		case "waiting": {
			const assigning = state.tool === ASSIGN_TOOL;
			return [
				metaRow(state.prUrl, undefined),
				el(
					"div",
					{ class: "lead" },
					el(
						"span",
						{ class: "lead-label" },
						assigning ? copy.assigning : copy.checking,
					),
					el("span", { class: "skeleton", "aria-hidden": "true" }),
				),
			];
		}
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
			return renderPreview(state.view, state.submission);
		case "assigned":
			return renderAssigned(state.view);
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

function render() {
	const focused = (document.activeElement as HTMLElement | null)?.dataset
		?.focus;
	const card = el("section", { class: "card", "data-state": state.kind });
	card.append(...renderState().filter((node) => node !== null));
	if (renderedKind !== undefined && renderedKind !== state.kind) {
		card.classList.add("enter");
	}
	renderedKind = state.kind;
	root.replaceChildren(card);
	if (focused) {
		const target =
			root.querySelector<HTMLElement>(`[data-focus="${focused}"]`) ??
			root.querySelector<HTMLElement>('[data-focus="lead"]');
		target?.focus({ preventScroll: true });
	}
}

function announce(text: string) {
	status.textContent = text;
}

function announcement(): string | null {
	const copy = COPY[locale()];
	switch (state.kind) {
		case "preview": {
			if (state.submission.status === "submitting") return copy.assigning;
			if (state.submission.status === "failed") return copy.assignFailed;
			if (state.submission.status === "unknown") return copy.assignUnknown;
			const names = state.view.reviewers.map((reviewer) => reviewer.name);
			return names.length > 0
				? `${state.view.reviewers.length > 1 ? copy.nextMany : copy.nextOne} ${joinNames(names)}`
				: null;
		}
		case "assigned":
			return copy.announceAssigned(
				joinNames(state.view.reviewers.map((reviewer) => reviewer.name)),
			);
		case "cancelled":
			return `${copy.cancelled}. ${copy.cancelledDetail}`;
		case "error":
			return copy.previewFailed;
		default:
			return null;
	}
}

/** Applies `event` and returns the new state, or null when nothing changed. */
function dispatch(event: CardEvent): CardState | null {
	const previous = state;
	state = reduceCard(state, event);
	if (state === previous) return null;
	render();
	const text = announcement();
	if (text) announce(text);
	return state;
}

async function submit() {
	const started = dispatch({ type: "submit" });
	if (started?.kind !== "preview") return;
	const action = previewAction(started.view);
	if (action.kind !== "assign") return;
	let settled: CardState | null;
	try {
		const result = await app.callServerTool({
			name: ASSIGN_TOOL,
			arguments: buildAssignArgs(started.view, {
				forceDuplicate: action.forceDuplicate,
			}),
		});
		settled = dispatch({ type: "submit-result", result });
	} catch {
		dispatch({ type: "submit-error" });
		return;
	}
	if (settled?.kind === "assigned") {
		await app
			.updateModelContext({
				content: [
					{ type: "text", text: describeAssignmentForModel(settled.view) },
				],
			})
			.catch(() => undefined);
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
