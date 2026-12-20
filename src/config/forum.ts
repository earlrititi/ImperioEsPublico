export const forumGroups = ["Comunidad", "Historia y cultura"] as const;

export const forumCategories = [
  { id: "bienvenida", group: "Comunidad", title: "Presentaciones", description: "Preséntate y cuéntanos qué te ha traído al foro.", icon: "users" },
  { id: "normas", group: "Comunidad", title: "Normas y avisos", description: "Acuerdos de convivencia y noticias de la redacción.", icon: "scroll" },
  { id: "tertulia", group: "Comunidad", title: "La tertulia", description: "Conversaciones abiertas entre lectores del Imperio.", icon: "messages" },
  { id: "historia", group: "Historia y cultura", title: "Historia del Imperio", description: "Personajes, acontecimientos y debates históricos.", icon: "landmark" },
  { id: "archivo", group: "Historia y cultura", title: "Cartografía y documentos", description: "Mapas, cartas y fuentes para leer en compañía.", icon: "compass" },
  { id: "lecturas", group: "Historia y cultura", title: "Libros y lecturas", description: "Recomendaciones y notas al margen de nuestros libros.", icon: "book" },
] as const;

export type CategoryId = (typeof forumCategories)[number]["id"];

export interface ForumTopic {
  id: string;
  category_id: CategoryId;
  title: string;
  signature: string;
  pinned: boolean;
  closed?: boolean;
  hidden?: boolean;
  member_topic?: boolean;
  created_at: string;
  last_activity: string;
  reply_count: number;
}

export interface ForumReply {
  hidden?: boolean;
  id: string;
  signature: string;
  body: string;
  created_at: string;
}

const openingTopics: Array<[CategoryId, string, string, boolean]> = [
  ["historia", "La Carrera de Indias, puerto a puerto", "Un puerto cuenta la historia de una travesía desde tierra firme. En los registros quedan las mercancías y los nombres de los barcos. En las cartas aparecen también los retrasos, las esperas y las despedidas.\n\n¿Qué puerto elegirías para empezar a reconstruir una de esas travesías? Comparte un mapa, un documento o una lectura que nos ayude a situarlo.", true],
  ["archivo", "Cómo leer un mapa del siglo XVI", "Antes de buscar una ciudad conocida, vale la pena detenerse en la cartela, las escalas y los nombres de los lugares. Una misma costa puede contar historias distintas según quién encargó el mapa.\n\nTrae un mapa que te intrigue. Indica dónde se conserva y qué detalle te gustaría descifrar con los demás.", true],
  ["lecturas", "¿Qué libro te acercó a la historia del Imperio?", "A veces todo empieza con una novela prestada o con una nota al pie que lleva a otro libro.\n\nComparte el título, el autor y ese pasaje o pregunta que se quedó contigo. Así podremos abrir una biblioteca de recomendaciones entre todos.", true],
  ["bienvenida", "Bienvenida al foro de Imperio Español", "Este es el lugar de encuentro de los lectores de Imperio Español. Puedes empezar por presentarte, comentar una lectura o plantear una duda sobre una fuente.\n\n¿Qué periodo de la historia te gustaría conocer mejor?", false],
  ["normas", "Guía de participación en el foro", "Elige la categoría que mejor encaje con tu pregunta y escribe un título que permita reconocer el tema. Al citar una obra, incluye el autor y la página o un enlace al documento.\n\nDebate las ideas con respeto. Cuida los datos personales, tanto los tuyos como los de otras personas. Para avisar a la redacción de un problema, utiliza la página de contacto.", false],
  ["tertulia", "La historia que guarda tu ciudad", "Un nombre en una calle, una placa en el muelle o una inscripción casi borrada pueden abrir una conversación.\n\n¿Qué huella de la historia has encontrado en tu ciudad y qué has podido averiguar sobre ella?", false],
];

export const editorialTopics = openingTopics.map(([category_id, title, body, pinned], index) => {
  const date = "2026-12-05T00:00:00Z";
  return {
    id: `87ee0000-16ec-4af0-ace0-00000000000${index + 1}`,
    category_id, title, body, pinned, signature: "Redacción", created_at: date,
    last_activity: date, reply_count: 0,
  } satisfies ForumTopic & { body: string };
});

export const forumCategory = (id: string) => forumCategories.find(category => category.id === id);
export const topicUrl = (id: string) => `/foro?tema=${encodeURIComponent(id)}`;
export const categoryUrl = (id: string) => `/foro?categoria=${encodeURIComponent(id)}`;

const normalize = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("es");
export function searchForum(topics: ForumTopic[], query: string) {
  const words = normalize(query.trim()).split(/\s+/);
  return topics.filter(topic => {
    const text = normalize([topic.title, topic.signature, forumCategory(topic.category_id)?.title].join(" "));
    return words.every(word => text.includes(word));
  });
}

export function forumDate(iso: string) {
  return new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Madrid" }).format(new Date(iso));
}
