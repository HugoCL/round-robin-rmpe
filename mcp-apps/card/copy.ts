import type { PreviewAction, SlotFailureReason } from "./model";

export type Locale = "es" | "en";

export function resolveLocale(hostLocale: string | undefined): Locale {
	return hostLocale?.toLowerCase().startsWith("en") ? "en" : "es";
}

type BlockedReason = Extract<PreviewAction, { kind: "blocked" }>["reason"];

type Copy = {
	nextOne: string;
	nextMany: string;
	assignedTo: string;
	ownTeam: string;
	/** Followed by a team slug: "de /demo-pagos". */
	fromTeam: string;
	openPr: (label: string) => string;
	urgent: string;
	checking: string;
	assigning: string;
	assign: string;
	assignAndPost: string;
	assignAnywayAndPost: string;
	noChatWithoutUrl: string;
	postedToChat: (team: string) => string;
	/** Followed by the list of team slugs and a period. */
	postedToChannels: string;
	chatSkipped: string;
	duplicate: (reviewer: string | undefined, when: string | undefined) => string;
	today: (time: string) => string;
	yesterday: (time: string) => string;
	onDate: (date: string) => string;
	inferredPrUrl: string;
	crossTeamWithoutTargets: string;
	unknownTeam: (slug: string | undefined) => string;
	emptySlot: string;
	failure: Record<SlotFailureReason, string>;
	blocked: Record<BlockedReason, string>;
	tryAnotherTeam: string;
	cancelled: string;
	cancelledDetail: string;
	previewFailed: string;
	assignFailed: string;
	assignUnknown: string;
	assignUnknownDetail: string;
	errorDetail: (code: string) => string;
	unrecognized: string;
	announceAssigned: (names: string) => string;
	reviewers: string;
	reviewerCount: (count: number) => string;
	addReviewer: string;
	removeReviewer: string;
	otherTeams: string;
	moreTeams: string;
	teamsLoading: string;
	teamsFailed: string;
	noOtherTeams: string;
	context: string;
	contextLabel: string;
	contextInvalid: string;
	refreshing: string;
	refreshFailed: string;
	retry: string;
	loadingTeam: string;
	rotation: string;
	assignments: string;
	more: (count: number) => string;
	absent: string;
	recent: string;
	nobodyAvailable: string;
	severalTeams: string;
	severalTeamsDetail: string;
};

const ERROR_DETAIL: Record<Locale, Record<string, string>> = {
	es: {
		assignment_blocked:
			"La vista previa cambió o el PR ya está asignado. Pídele a tu agente una nueva.",
		forbidden_team: "Tu token no tiene acceso a ese equipo.",
		missing_bearer_token:
			"Tu token de La Lista no es válido. Crea uno nuevo en Ajustes.",
		invalid_bearer_token:
			"Tu token de La Lista no es válido. Crea uno nuevo en Ajustes.",
		invalid_agent_token:
			"Tu token de La Lista no es válido. Crea uno nuevo en Ajustes.",
	},
	en: {
		assignment_blocked:
			"The preview changed or the PR is already assigned. Ask your agent for a new one.",
		forbidden_team: "Your token can't reach that team.",
		missing_bearer_token:
			"Your La Lista token isn't valid. Create a new one in Settings.",
		invalid_bearer_token:
			"Your La Lista token isn't valid. Create a new one in Settings.",
		invalid_agent_token:
			"Your La Lista token isn't valid. Create a new one in Settings.",
	},
};

export const COPY: Record<Locale, Copy> = {
	es: {
		nextOne: "Le toca a",
		nextMany: "Les toca a",
		assignedTo: "Asignado a",
		ownTeam: "de tu equipo",
		fromTeam: "de",
		openPr: (label) => `Abrir ${label}`,
		urgent: "Urgente",
		checking: "Buscando a quién le toca…",
		assigning: "Asignando…",
		assign: "Asignar",
		assignAndPost: "Asignar y avisar en Chat",
		assignAnywayAndPost: "Asignar de todos modos y avisar en Chat",
		noChatWithoutUrl: "Sin la URL del PR no avisamos en Google Chat.",
		postedToChat: (team) => `Avisaremos en Google Chat a ${team}.`,
		postedToChannels: "Avisaremos en Google Chat a",
		chatSkipped: "No avisamos en Google Chat porque falta la URL del PR.",
		duplicate: (reviewer, when) =>
			reviewer
				? `Este PR ya fue asignado a ${reviewer}${when ? ` ${when}` : ""}.`
				: "Este PR ya aparece asignado.",
		today: (time) => `hoy a las ${time}`,
		yesterday: (time) => `ayer a las ${time}`,
		onDate: (date) => `el ${date}`,
		inferredPrUrl: "Tomamos la URL del PR de la conversación.",
		crossTeamWithoutTargets:
			"No se indicó otro equipo, así que solo entra el tuyo.",
		unknownTeam: (slug) =>
			slug
				? `No encontramos el equipo ${slug}, así que quedó fuera.`
				: "No encontramos uno de los equipos, así que quedó fuera.",
		emptySlot: "Sin revisor",
		failure: {
			invalid_strategy: "Esa forma de elegir no aplica aquí.",
			missing_reviewer: "Falta indicar a quién.",
			reviewer_not_found: "No encontramos a esa persona en el equipo.",
			reviewer_absent: "Esa persona no está disponible.",
			duplicate_reviewer: "Esa persona ya está elegida en otro lugar.",
			missing_tag: "Falta el tag para elegir.",
			no_candidates: "No hay nadie disponible.",
			unknown: "No pudimos elegir a nadie.",
		},
		blocked: {
			no_team: "Tienes varios equipos. Dile a tu agente cuál usar.",
			no_reviewers: "No hay nadie disponible para este PR.",
			unavailable: "Esta asignación no se puede hacer desde aquí.",
		},
		tryAnotherTeam: "Prueba sumando otro equipo.",
		cancelled: "Se canceló",
		cancelledDetail: "No se asignó nada.",
		previewFailed: "No pudimos preparar la asignación",
		assignFailed: "No pudimos asignar el PR",
		assignUnknown: "No sabemos si se asignó",
		assignUnknownDetail: "Revisa La Lista antes de intentarlo de nuevo.",
		errorDetail: (code) => ERROR_DETAIL.es[code] ?? "No se asignó nada.",
		unrecognized: "No pudimos leer la respuesta de La Lista.",
		announceAssigned: (names) => `Asignado a ${names}.`,
		reviewers: "Revisores",
		reviewerCount: (count) =>
			count === 1 ? "1 revisor" : `${count} revisores`,
		addReviewer: "Sumar un revisor",
		removeReviewer: "Quitar un revisor",
		otherTeams: "Otros equipos",
		moreTeams: "Ver más equipos",
		teamsLoading: "Cargando equipos…",
		teamsFailed: "No pudimos cargar los equipos.",
		noOtherTeams: "No hay otros equipos.",
		context: "Contexto",
		contextLabel: "Enlace de contexto",
		contextInvalid: "Pega un enlace que empiece con https://",
		refreshing: "Actualizando…",
		refreshFailed: "No pudimos ver a quién le toca con estos cambios.",
		retry: "Reintentar",
		loadingTeam: "Cargando tu equipo…",
		rotation: "Rotación",
		assignments: "Asignaciones",
		more: (count) => `y ${count} más`,
		absent: "Ausentes",
		recent: "Últimas asignaciones",
		nobodyAvailable: "Nadie está disponible ahora",
		severalTeams: "Tienes varios equipos",
		severalTeamsDetail: "Dile a tu agente cuál quieres ver:",
	},
	en: {
		nextOne: "Up next",
		nextMany: "Up next",
		assignedTo: "Assigned to",
		ownTeam: "from your team",
		fromTeam: "from",
		openPr: (label) => `Open ${label}`,
		urgent: "Urgent",
		checking: "Checking who's next…",
		assigning: "Assigning…",
		assign: "Assign",
		assignAndPost: "Assign and post to Chat",
		assignAnywayAndPost: "Assign anyway and post to Chat",
		noChatWithoutUrl: "Without the PR URL we won't post to Google Chat.",
		postedToChat: (team) => `We'll post to Google Chat for ${team}.`,
		postedToChannels: "We'll post to Google Chat for",
		chatSkipped: "Not posted to Google Chat because the PR URL is missing.",
		duplicate: (reviewer, when) =>
			reviewer
				? `This PR was already assigned to ${reviewer}${when ? ` ${when}` : ""}.`
				: "This PR already shows as assigned.",
		today: (time) => `today at ${time}`,
		yesterday: (time) => `yesterday at ${time}`,
		onDate: (date) => `on ${date}`,
		inferredPrUrl: "We took the PR URL from the conversation.",
		crossTeamWithoutTargets:
			"No other team was named, so only yours is in the pool.",
		unknownTeam: (slug) =>
			slug
				? `We couldn't find team ${slug}, so it was left out.`
				: "We couldn't find one of the teams, so it was left out.",
		emptySlot: "No reviewer",
		failure: {
			invalid_strategy: "That way of picking doesn't apply here.",
			missing_reviewer: "Nobody was named.",
			reviewer_not_found: "That person isn't on the team.",
			reviewer_absent: "That person isn't available.",
			duplicate_reviewer: "That person is already picked.",
			missing_tag: "The tag to pick from is missing.",
			no_candidates: "Nobody is available.",
			unknown: "We couldn't pick anyone.",
		},
		blocked: {
			no_team: "You're on several teams. Tell your agent which one to use.",
			no_reviewers: "Nobody is available for this PR.",
			unavailable: "This assignment can't be done from here.",
		},
		tryAnotherTeam: "Try adding another team.",
		cancelled: "Cancelled",
		cancelledDetail: "Nothing was assigned.",
		previewFailed: "We couldn't prepare the assignment",
		assignFailed: "We couldn't assign the PR",
		assignUnknown: "We couldn't confirm the assignment",
		assignUnknownDetail: "Check La Lista before trying again.",
		errorDetail: (code) => ERROR_DETAIL.en[code] ?? "Nothing was assigned.",
		unrecognized: "We couldn't read La Lista's answer.",
		announceAssigned: (names) => `Assigned to ${names}.`,
		reviewers: "Reviewers",
		reviewerCount: (count) =>
			count === 1 ? "1 reviewer" : `${count} reviewers`,
		addReviewer: "Add a reviewer",
		removeReviewer: "Remove a reviewer",
		otherTeams: "Other teams",
		moreTeams: "Show more teams",
		teamsLoading: "Loading teams…",
		teamsFailed: "We couldn't load the teams.",
		noOtherTeams: "There are no other teams.",
		context: "Context",
		contextLabel: "Context link",
		contextInvalid: "Paste a link that starts with https://",
		refreshing: "Updating…",
		refreshFailed: "We couldn't check who's next with these changes.",
		retry: "Try again",
		loadingTeam: "Loading your team…",
		rotation: "Rotation",
		assignments: "Assignments",
		more: (count) => `and ${count} more`,
		absent: "Away",
		recent: "Recent assignments",
		nobodyAvailable: "Nobody is available right now",
		severalTeams: "You're on several teams",
		severalTeamsDetail: "Tell your agent which one to show:",
	},
};
