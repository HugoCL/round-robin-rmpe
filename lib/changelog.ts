/**
 * Changelog entries for the application.
 *
 * To add a new entry:
 * 1. Add a new object at the BEGINNING of the array (newest first)
 * 2. Use the format: { date: "YYYY-MM-DD", type: "feature" | "fix" | "improvement", title: "Título", description: "Descripción detallada", suggestedBy?: "Nombre" }
 * 3. Write in Spanish
 * 4. A feature launch carries a `video`, recorded with `scripts/launch-video/`
 *    (see AGENTS.md). It writes the MP4 and its poster to `public/changelog/`.
 * 5. A launch big enough to tell everyone about also carries a `spotlight`.
 *    Each person then sees it once when they open the list.
 *
 * Example:
 * {
 *   date: "2025-01-15",
 *   type: "feature",
 *   title: "Nueva funcionalidad X",
 *   description: "Agregamos la posibilidad de hacer X, Y y Z.",
 * }
 */

export type ChangelogType = "feature" | "fix" | "improvement";

export interface ChangelogEntry {
	date: string;
	type: ChangelogType;
	title: string;
	description: string;
	suggestedBy?: string;
	/** Public paths of the launch video and the frame shown before it plays. */
	video?: { src: string; poster: string };
	/**
	 * Marks a big launch. Each person sees it once when they open the list,
	 * until they dismiss it or LAUNCH_SPOTLIGHT_DAYS have passed since `date`.
	 * The entry stays in the changelog either way.
	 */
	spotlight?: LaunchSpotlight;
}

export interface LaunchSpotlight {
	/** What gets stored as seen, so changing it shows the launch to everyone again. */
	id: string;
	/** One sentence under the title; the full `description` stays in the changelog. */
	summary: string;
}

export type SpotlightEntry = ChangelogEntry & { spotlight: LaunchSpotlight };

/** After this long a launch is no longer news, even to someone who never saw it. */
export const LAUNCH_SPOTLIGHT_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

function toUtcDay(dateKey: string): number {
	const [year, month, day] = dateKey.split("-").map(Number);
	return Date.UTC(year, month - 1, day);
}

/**
 * The launch to show a person who has already seen `seenIds`: the newest
 * spotlighted entry that is out, still recent on `today` (YYYY-MM-DD), and
 * not seen.
 */
export function pickLaunchSpotlight(
	entries: readonly ChangelogEntry[],
	seenIds: readonly string[],
	today: string,
): SpotlightEntry | null {
	const seen = new Set(seenIds);
	const todayMs = toUtcDay(today);
	const fresh = entries.filter((entry): entry is SpotlightEntry => {
		if (!entry.spotlight || seen.has(entry.spotlight.id)) return false;
		const age = (todayMs - toUtcDay(entry.date)) / DAY_MS;
		return age >= 0 && age < LAUNCH_SPOTLIGHT_DAYS;
	});
	return fresh.sort((a, b) => toUtcDay(b.date) - toUtcDay(a.date))[0] ?? null;
}

/** Whether `id` names a launch, so nothing else can be stored as seen. */
export function isLaunchSpotlightId(id: string): boolean {
	return changelogEntries.some((entry) => entry.spotlight?.id === id);
}

/** Frame size of what `scripts/launch-video/recorder.mjs` produces. */
export const LAUNCH_VIDEO_SIZE = { width: 1728, height: 1208 };

export const changelogTypeLabels: Record<ChangelogType, string> = {
	feature: "Nueva función",
	fix: "Corrección",
	improvement: "Mejora",
};

export const changelogTypeColors: Record<ChangelogType, string> = {
	feature:
		"bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300",
	fix: "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300",
	improvement:
		"bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300",
};

export const changelogEntries: ChangelogEntry[] = [
	// ⬇️ Agrega nuevas entradas aquí (las más recientes primero) ⬇️
	{
		date: "2027-01-02",
		type: "improvement",
		title: "Retiramos la extensión de Chrome",
		description:
			"La Lista ya no tiene extensión de Chrome. Si la tienes instalada, quítala de Chrome: su botón «Revisión Flash» en GitHub ya no asigna. Puedes asignar desde La Lista, pegando la URL del PR, o pedírselo a tu agente. Si todavía no lo conectas, hazlo desde «Agente MCP».",
	},
	{
		date: "2027-01-02",
		type: "fix",
		title: "A quien le toca es quien recibe el PR",
		description:
			"Cuando alguien a tiempo parcial iba atrás en la rotación, la tarjeta podía nombrar a una persona y asignarle el PR a otra. Ahora la tarjeta, la lista de revisores y el widget Rotación muestran a quien de verdad lo va a recibir. Además, las personas a tiempo parcial que se sumaron al final ya reciben su turno en cada vuelta; antes podían quedarse sin ninguno.",
	},
	{
		date: "2026-12-31",
		type: "feature",
		title: "Quien se suma parte al día, y los contadores bajan cada mes",
		description:
			"Al agregar a alguien eliges con qué contador empieza: al día con el equipo (lo recomendado), en el número al que ya llegó más de la mitad de la rotación, o en 0, para que reciba los próximos PRs hasta alcanzar al resto. Quien se une por su cuenta parte al día. Además, cada vez que empieza un mes bajamos los contadores de todos en la misma cantidad, sin pasar de 0, para que no crezcan para siempre. El historial queda igual, y antes de bajarlos guardamos un respaldo.",
		video: {
			src: "/changelog/starting-count.mp4",
			poster: "/changelog/starting-count.jpg",
		},
	},
	{
		date: "2026-11-30",
		type: "feature",
		title: "Ajusta la asignación y mira tu equipo desde tu agente",
		description:
			"La tarjeta que ves en Claude, VS Code u otro cliente MCP con apps ahora trae las opciones del formulario web: márcala urgente, suma un enlace de contexto, cambia cuántos revisores o suma otros equipos, y mira a quién le toca antes de asignar. Si le pides a tu agente el estado del equipo, ves a quién le toca, la rotación, quién está ausente y las últimas asignaciones.",
		video: {
			src: "/changelog/mcp-apps-card-options.mp4",
			poster: "/changelog/mcp-apps-card-options.jpg",
		},
	},
	{
		date: "2026-11-29",
		type: "feature",
		title: "Asigna desde una tarjeta dentro de tu agente",
		description:
			"Si usas La Lista desde Claude, VS Code u otro cliente MCP que muestra apps, ahora ves una tarjeta en vez de texto: a quién le toca, el PR y cualquier aviso, como un PR que ya estaba asignado. Con un clic asignas y avisamos en Google Chat, y tu agente se entera de que ya está hecho. Sigue el tema y el idioma del cliente. En los clientes que no muestran apps, todo sigue igual.",
		video: {
			src: "/changelog/mcp-apps-card.mp4",
			poster: "/changelog/mcp-apps-card.jpg",
		},
	},
	{
		date: "2026-11-26",
		type: "improvement",
		title: "Widgets en tamaño compacto o amplio, y la asignación donde quieras",
		description:
			"En «Personalizar», cada widget ahora tiene tamaños: Compacto deja lo esencial (a quién le toca y los dos que siguen, tu semana en una frase, quién falta) y Amplio muestra más (diez entradas del historial, las fechas de cada ausencia, más cumpleaños). Además puedes mover la tarjeta de asignación a otro carril con las mismas flechas o arrastrándola. En el teléfono sigue siempre arriba.",
		video: {
			src: "/changelog/widget-sizes.mp4",
			poster: "/changelog/widget-sizes.jpg",
		},
	},
	{
		date: "2026-11-23",
		type: "feature",
		title: "Arma tu propia vista de la lista",
		description:
			"La lista ya no se queda en una columna angosta: en pantallas anchas se reparte en carriles, con la rotación, las ausencias, tu semana y tus revisiones al lado de la asignación. Con «Personalizar» arrastras cada widget a donde lo quieras, agregas los que te sirvan y quitas los que no usas. Tu vista se guarda solo para ti y es la misma en todos tus equipos.",
		video: {
			src: "/changelog/custom-view.mp4",
			poster: "/changelog/custom-view.jpg",
		},
		spotlight: {
			id: "custom-view",
			summary:
				"La lista ahora usa todo el ancho de tu pantalla y puedes mover, agregar y quitar sus widgets.",
		},
	},
	{
		date: "2026-11-23",
		type: "feature",
		title: "Únete a otro equipo y sal cuando quieras, por tu cuenta",
		description:
			"Si trabajas con más de un equipo, ahora te sumas tú: entra al otro equipo desde el selector y toca «Unirme al equipo», sin pedirle a nadie que te agregue. Y cuando ya no te corresponda, sales tú también: abre tu estado y toca «Salir del equipo». El selector muestra primero tus equipos y después el resto, y desde ahí también puedes crear uno nuevo.",
		video: {
			src: "/changelog/multi-team-membership.mp4",
			poster: "/changelog/multi-team-membership.jpg",
		},
	},
	{
		date: "2026-10-08",
		type: "feature",
		title: "Ya puedes planificar tus ausencias",
		description:
			"Marcar una ausencia ahora es un solo formulario: eliges desde y hasta cuándo, y si empieza otro día queda agendada. Ese día sales de la rotación solo y vuelves al terminar, sin que nadie tenga que acordarse. Las próximas ausencias aparecen junto al nombre de cada persona, y con el ícono de calendario del panel de revisores ves quién falta las próximas tres semanas y cuántos quedan disponibles cada día.",
		suggestedBy: "Allan Baus",
	},
	{
		date: "2026-09-04",
		type: "fix",
		title: "El historial ya muestra quién asignó y los hilos de Chat",
		description:
			"Cuando asignabas un PR, el historial a veces no decía quién lo pidió (sobre todo si esa persona era de otro equipo) y el aviso de Google Chat no llegaba a los dos espacios. Ahora se guarda quién asignó aunque esté en otro roster, el mensaje sale al canal de quien pide y al de quien revisa, y en el historial aparecen los links a esos mensajes. Si pedías un revisor concreto por el agente, también queda marcado como asignación forzada en vez de rotación.",
	},
	{
		date: "2026-09-01",
		type: "fix",
		title: "Pedirle revisión a otro equipo ya avisa en los dos espacios",
		description:
			"Cuando le asignabas un PR a alguien de otro equipo, el mensaje de Google Chat a veces no salía. Ahora llega siempre al espacio del equipo que recibe el PR y al del equipo que lo pide, y si alguno de los dos falla te lo decimos en vez de dejarlo pasar en silencio. También puedes pedirlo desde Claude con el agente MCP.",
		suggestedBy: "Nicolás Guzmán",
	},
	{
		date: "2026-08-27",
		type: "improvement",
		title: "Las cards de Google Chat ahora ocupan menos espacio",
		description:
			"Sacamos el título y el subtítulo del card. Quedan solo dos botones: PR #número y, si lo añadiste, Contexto.",
	},
	{
		date: "2026-08-27",
		type: "fix",
		title: "El agente MCP ya avisa siempre en Google Chat",
		description:
			"Si asignabas un PR desde Claude (u otro agente), a veces el revisor quedaba en La Lista y el mensaje no llegaba al espacio. Ahora cada asignación del MCP manda el aviso a Google Chat, igual que cuando lo haces tú a mano.",
	},
	{
		date: "2026-08-25",
		type: "improvement",
		title: "La barra personal ahora te dice qué PR fue el último",
		description:
			"Además de los de esta semana, ves el último PR que te asignaron y el último que enviaste. Si no te toca ahora, también te dice en cuántos PRs más caes en la rotación general.",
	},
	{
		date: "2026-08-25",
		type: "improvement",
		title: "Crear evento se mudó al header",
		description:
			"Si tu equipo usa eventos, el botón ya no está en un desplegable: está en el calendario del navbar, junto al resto de acciones. Debajo dejamos una barra siempre visible con tu disponibilidad, cuántos PRs enviaste y recibiste esta semana, y los atajos.",
	},
	{
		date: "2026-08-25",
		type: "improvement",
		title: "Gestionar Revisores se cambió de casa",
		description:
			"Sacamos el botón del header: ábrelo desde el panel lateral de Revisores. Ahí está la lista, el manejo de tags y los ajustes por usuario. Si abres revisores, el historial se pliega.",
	},
	{
		date: "2026-08-25",
		type: "improvement",
		title: "Editar a un revisor, sin el formulario apretado",
		description:
			"Al configurar a alguien ves quién es arriba, con su nombre y correo, y abajo el resto en vertical: contacto, rotación con interruptores, y los días del horario parcial en una sola fila. En el teléfono se abre como una hoja desde abajo.",
	},
	{
		date: "2026-08-23",
		type: "feature",
		title: "Rotaciones generales y por tag, por separado",
		description:
			"Ahora puedes decidir por cada revisor si participa en la rotación general y, de forma independiente, en las rotaciones de los tags que tiene asignados. Así alguien puede salir del round robin general sin perder sus especialidades, o hacer lo contrario.",
	},
	{
		date: "2026-08-20",
		type: "feature",
		title: "El agente MCP sale de experimental",
		description:
			"Ya puedes conectar Claude Code sin activar experimentos: hay un acceso MCP en el header y un setup guiado de tres pasos. Con el token personal, tu agente puede asignar PRs y ver a quién le toca; GitHub CLI (gh) se encarga de publicar el PR.",
	},
	{
		date: "2026-08-12",
		type: "improvement",
		title: "Cards de Google Chat más claros al asignar un PR",
		description:
			"El mensaje ya no repite el link del PR: para abrirlo está el botón Ver PR. El card ahora muestra de qué PR se trata (repo y número) y, si es urgente, lo deja ver de un vistazo.",
	},
	{
		date: "2026-08-12",
		type: "improvement",
		title: "Menciones más limpias en Google Chat",
		description:
			"Si ya tienes tu ID de Google Chat configurado, los mensajes de asignación (y también los de eventos y cumpleaños) te mencionan solo con el @, sin repetir tu nombre al lado. Si alguien aún no tiene el ID, seguimos mostrando el nombre para que se entienda igual de bien.",
		suggestedBy: "Alfonso Zuñiga",
	},
	{
		date: "2026-08-11",
		type: "improvement",
		title: "Asignar un PR ahora es más directo",
		description:
			"Reorganizamos la vista para mantener la URL del PR y las acciones principales dentro del viewport. También dejamos “Añadir contexto” junto al link y simplificamos el flujo: cada asignación envía su mensaje a Google Chat automáticamente.",
	},
	{
		date: "2026-08-11",
		type: "improvement",
		title: "Historial colapsable y navegación más compacta",
		description:
			"El historial lateral ahora se puede contraer para darle más espacio a la asignación sin perder filtros, estados, tags ni enlaces. Además, compactamos el navbar y la sección de revisores para aprovechar mejor pantallas grandes y pequeñas.",
	},
	{
		date: "2026-07-25",
		type: "improvement",
		title: "Mejoras en equipos, avisos y detección de duplicados",
		description:
			"Mejoramos la vista de equipos y los avisos al asignar PRs, ajustamos la accesibilidad con zoom y movimiento reducido, y corregimos la detección de duplicados para que revise todo el historial del equipo.",
	},
	{
		date: "2026-05-22",
		type: "feature",
		title: "Repositorio de Feature Flags (FF Repository)",
		description:
			"Agregamos un registro por equipo para feature flags nuevos: puedes registrar la clave al crearla en código, ver su antigüedad y señales de limpieza (≥90 días), y marcarla como eliminada cuando la saques del código. Acceso rápido con el ícono de bandera en el header del equipo. También quedó disponible en el agente MCP con herramientas para listar, registrar y marcar flags eliminados.",
	},
	{
		date: "2026-04-29",
		type: "feature",
		title:
			"Recordatorio por ausencia indefinida y opción “fuera de la rotación”",
		description:
			"Si estás marcado como ausente sin fecha de regreso, ahora ves un aviso en la vista del equipo con dos acciones: volver a estar disponible o indicar que no participas en la rotación de PRs (sigues en el listado, pero dejas de entrar en la asignación automática y deja de mostrarse el aviso). En “Forzar asignación” ya no aparecen quienes están fuera de la rotación. ",
	},
	{
		date: "2026-03-27",
		type: "improvement",
		title: "Diseño unificado en toda la app",
		description:
			"Unificamos el diseño de La Lista para que toda la app hable el mismo idioma: dejamos atrás ese look más rígido (adiós rounded: none) por una interfaz más clara y consistente.",
	},
	{
		date: "2026-03-19",
		type: "feature",
		title: "Link al hilo de Google Chat en el historial",
		description:
			"Ahora las nuevas asignaciones guardan el enlace al hilo generado en Google Chat y lo mostramos en el historial de asignaciones, para que puedas abrir la conversación desde La Lista con un clic.",
	},
	{
		date: "2026-03-19",
		type: "feature",
		title: 'Filtro "Mis asignaciones" en el historial',
		description:
			"Agregamos un toggle persistente de 'Mis asignaciones' en la esquina superior derecha del historial. Al activarlo, se muestran solo PRs asignados por ti o para ti.",
	},
	{
		date: "2026-03-19",
		type: "improvement",
		title: "Contador semanal de PRs del equipo en el header",
		description:
			"Agregamos un contador de 'PRs del equipo esta semana' en el header de la app.",
	},
	{
		date: "2026-03-18",
		type: "feature",
		title: "Revisión entre equipos en una sola asignación",
		description:
			"Agregamos la opción 'Revisión entre equipos' para incluir personas de otros equipos al asignar un PR. ¿No ves al team que necesitas? Puedes invitarlos a La Lista para que aparezcan como opción ;)",
	},
	{
		date: "2026-03-18",
		type: "fix",
		title: "Contadores part-time se nivelan al volver por horario",
		description:
			"Corregimos un caso donde las personas part-time podían quedar con un contador desfasado al volver disponibles por su calendario semanal. Ahora, cuando vuelven a estar asignables por horario, su contador se ajusta automáticamente al mínimo de asignaciones del resto del equipo no part-time, evitando desbalances en la rotación.",
		suggestedBy: "Cristián Concha",
	},
	{
		date: "2026-03-12",
		type: "feature",
		title: "PRs urgentes con prioridad visual y en Google Chat",
		description:
			"Agregamos una opción para marcar PRs como urgentes desde los flujos de asignación, forzado y atajos. Ahora esa prioridad se guarda en las asignaciones, se refleja en el historial y en tareas activas, y los mensajes a Google Chat destacan que el PR debe revisarse lo antes posible.",
	},
	{
		date: "2026-03-12",
		type: "improvement",
		title: "Nuevos chips para opciones de asignación",
		description:
			"Rediseñamos las opciones de asignación múltiple y envío de mensaje dentro de la tarjeta principal para usar chips más compactos, con mejor feedback visual al activarse y paneles que aparecen solo cuando hace falta configurarlos.",
	},
	{
		date: "2026-03-10",
		type: "feature",
		title: "Horarios part-time semanales",
		description:
			"Ahora puedes configurar días de trabajo semanales para personas part-time. La Lista los considera automáticamente como no disponibles fuera de esos días, manteniendo aparte las ausencias excepcionales con fecha de regreso y mostrando estados más claros en la tabla de revisores.",
		suggestedBy: "Agustín Pini",
	},
	{
		date: "2026-03-09",
		type: "improvement",
		title: "Historial agrupado para asignaciones múltiples",
		description:
			"Cuando asignas un mismo PR a varias personas en una sola acción, el historial ahora muestra una sola tarjeta agrupada por PR con todos los asignados, en lugar de duplicar una tarjeta por cada revisor. También mantenemos los tags por persona dentro de esa tarjeta para que el detalle siga siendo claro.",
	},
	{
		date: "2026-02-19",
		type: "feature",
		title: "Tablero de sugerencias",
		description:
			"Agregamos un tablero de sugerencias tipo feedback board: ahora puedes crear ideas, dar upvotes y comentar. También incorporamos un acceso rápido por ícono en el header (junto a novedades, el ícono de la ampolleta) para entrar al tablero.",
	},
	{
		date: "2026-02-16",
		type: "feature",
		title: "Mis ajustes persistentes por usuario",
		description:
			"Separamos 'Mis ajustes' de los ajustes del equipo y ahora las preferencias personales se guardan en base de datos por usuario. Incluye visibilidad de columnas, ocultar asignación múltiple y forzar el envío de mensajes a Google Chat, aplicando también en asignación normal, forzada y atajos.",
	},
	{
		date: "2026-02-16",
		type: "feature",
		title: "Asignación múltiple configurable por PR",
		description:
			"Ahora puedes activar la asignación múltiple desde la tarjeta principal y definir más de un revisor por PR (incluyendo selección manual o por tags). También unificamos la UI de opciones con tooltips y mejoramos la claridad de estados y previsualización por slot.",
	},
	{
		date: "2026-02-16",
		type: "fix",
		title: "Auto-skip consistente en asignaciones por tags",
		description:
			"Homologamos la lógica entre asignación regular y por tags: si te toca a ti como siguiente, ahora se te omite y se asigna al próximo revisor disponible del mismo tag. Además, la tarjeta de asignación ahora muestra el aviso y el 'Siguiente' también en modo tags.",
	},
	{
		date: "2026-02-15",
		type: "improvement",
		title: "Cambios menores a la vista de revisores",
		description:
			"Movimos las opciones de columnas a la vista de revisores, y eliminamos el botón de Actualizar que ya no es necesario (La Lista se actualiza en tiempo real).",
	},
	{
		date: "2026-02-12",
		type: "improvement",
		title: "Mejora en la visualización de eventos próximos",
		description:
			"Ahora es más fácil saber cuando hay un evento próximo, ya que movimos la sección de próximos eventos al header y mejoramos un poco el diseño.",
	},
	{
		date: "2026-02-13",
		type: "improvement",
		title: "Nueva landing de equipos",
		description:
			"Rediseñamos la pantalla inicial para reemplazar la redirección automática por un selector de equipos.",
	},
	{
		date: "2026-02-13",
		type: "improvement",
		title: "Vista compacta como experiencia única",
		description:
			"La Vista Compacta ahora es la única disponible en La Lista. Eliminamos la Vista Clásica y el aviso de deprecación para simplificar la experiencia y reducir complejidad en la interfaz.",
	},
	{
		date: "2026-02-12",
		type: "improvement",
		title: "Asignación por tags integrada en la tarjeta principal",
		description:
			"Unificamos la experiencia de asignación para evitar el flujo separado en popup. Ahora puedes elegir el modo regular o por tags directamente en la sección de asignación de PRs.",
	},
	{
		date: "2026-02-02",
		type: "feature",
		title: "Detección de PRs duplicados",
		description:
			"Ahora cuando ingresas una URL de PR en la asignación, el sistema verifica automáticamente si ese PR ya fue asignado anteriormente. Si detecta un duplicado, muestra una alerta indicando a quién fue asignado y cuándo, evitando asignaciones duplicadas accidentales.",
	},
	{
		date: "2026-01-26",
		type: "fix",
		title: "El creador del evento ahora aparece como participante",
		description:
			"Al crear un evento, el usuario que lo crea se añade automáticamente a la lista de participantes. Esto corrige un comportamiento en el que el creador no figuraba como asistente por defecto y asegura que contadores y notificaciones reflejen correctamente al organizador.",
	},
	{
		date: "2026-01-24",
		type: "feature",
		title: "Notificaciones push y PWA",
		description:
			"La Lista ahora es una PWA instalable. Puedes activar notificaciones push para recibir alertas cuando te asignen un PR o cuando comience un evento en el que participas, para esos casos que no tienes Google Chat abierto o tienes el modo no molestar activado.",
	},
	{
		date: "2026-01-21",
		type: "feature",
		title: "Cambio de tema claro/oscuro",
		description:
			"Añadimos un botón en el header para cambiar entre modo claro y oscuro de forma rápida.",
	},
	{
		date: "2026-01-21",
		type: "improvement",
		title: "Mejoras en la tabla de revisores",
		description:
			"Los badges de 'Siguiente' y 'Último Asignado' ahora son más visibles con mejor contraste. Además, cuando un revisor está ausente, ahora se muestra la fecha en que volverá.",
	},
	{
		date: "2026-01-20",
		type: "fix",
		title: "Corrección de Google Chat ID",
		description:
			"Solucionamos un problema donde el ID de Google Chat no se guardaba correctamente al crear un nuevo usuario.",
	},
	{
		date: "2026-01-20",
		type: "improvement",
		title: "Mejoras de visualización",
		description:
			"Optimizamos el layout para evitar que el contenido se corte cuando la UI está con zoom. También limitamos el historial de asignaciones a las últimas 6 entradas para una mejor experiencia.",
	},
	{
		date: "2026-01-19",
		type: "improvement",
		title: "Ajustes de UI",
		description:
			"Actualizamos una de las librerías de UI para mejorar la experiencia visual.",
	},
	{
		date: "2025-12-31",
		type: "feature",
		title: "Gestión de ausencias",
		description:
			"Implementamos una forma de indicar cuando vuelve una persona al marcarse como ausente en la lista. Ahora podrás definir hora y/o fecha de retorno y así la lista te volverá a marcar como disponible sin tener que hacerlo manualmente.",
	},
	{
		date: "2025-12-29",
		type: "feature",
		title: "Creación y gestión de eventos de equipo",
		description:
			"Implementamos una forma de crear eventos de equipo desde la app: gestión de participantes, auto-completado de eventos terminados, mensajes de invitación y notificaciones a Google Chat.",
	},
	// ⬆️ Las entradas más antiguas quedan abajo ⬆️
];
