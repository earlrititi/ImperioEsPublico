-- The Astro server authenticates and rate-limits submissions. The public site
-- only exposes selected display fields, never the underlying account IDs.
create table public.forum_topics (
  id uuid primary key default gen_random_uuid(),
  category_id text not null check (category_id in ('bienvenida','normas','tertulia','historia','archivo','lecturas')),
  title text not null check (char_length(btrim(title)) between 5 and 140),
  body text not null check (char_length(btrim(body)) between 10 and 4000),
  signature text not null check (char_length(btrim(signature)) between 2 and 40),
  user_id uuid references auth.users(id) on delete set null,
  pinned boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.forum_replies (
  id uuid primary key default gen_random_uuid(),
  topic_id uuid not null references public.forum_topics(id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 2 and 4000),
  signature text not null check (char_length(btrim(signature)) between 2 and 40),
  user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index forum_replies_topic_date on public.forum_replies (topic_id, created_at, id);

alter table public.forum_topics enable row level security;
alter table public.forum_replies enable row level security;
revoke all on public.forum_topics, public.forum_replies from public, anon, authenticated;
grant select, insert, update, delete on public.forum_topics, public.forum_replies to service_role;

create view public.forum_topic_summaries with (security_invoker = true) as
  select t.id, t.category_id, t.title, t.signature, t.pinned, t.created_at,
         greatest(t.created_at, max(r.created_at)) as last_activity,
         count(r.id) as reply_count
  from public.forum_topics t left join public.forum_replies r on r.topic_id = t.id
  group by t.id;
revoke all on public.forum_topic_summaries from public, anon, authenticated;
grant select on public.forum_topic_summaries to service_role;

insert into public.forum_topics (id, category_id, title, body, signature, created_at, pinned) values
('87ee0000-16ec-4af0-ace0-000000000001', 'historia', 'La Carrera de Indias, puerto a puerto', 'Un puerto cuenta la historia de una travesía desde tierra firme. En los registros quedan las mercancías y los nombres de los barcos. En las cartas aparecen también los retrasos, las esperas y las despedidas.

¿Qué puerto elegirías para empezar a reconstruir una de esas travesías? Comparte un mapa, un documento o una lectura que nos ayude a situarlo.', 'Redacción', '2026-12-05T00:00:00Z', true),
('87ee0000-16ec-4af0-ace0-000000000002', 'archivo', 'Cómo leer un mapa del siglo XVI', 'Antes de buscar una ciudad conocida, vale la pena detenerse en la cartela, las escalas y los nombres de los lugares. Una misma costa puede contar historias distintas según quién encargó el mapa.

Trae un mapa que te intrigue. Indica dónde se conserva y qué detalle te gustaría descifrar con los demás.', 'Redacción', '2026-12-05T00:00:00Z', true),
('87ee0000-16ec-4af0-ace0-000000000003', 'lecturas', '¿Qué libro te acercó a la historia del Imperio?', 'A veces todo empieza con una novela prestada o con una nota al pie que lleva a otro libro.

Comparte el título, el autor y ese pasaje o pregunta que se quedó contigo. Así podremos abrir una biblioteca de recomendaciones entre todos.', 'Redacción', '2026-12-05T00:00:00Z', true),
('87ee0000-16ec-4af0-ace0-000000000004', 'bienvenida', 'Bienvenida al foro de Imperio Español', 'Este es el lugar de encuentro de los lectores de Imperio Español. Puedes empezar por presentarte, comentar una lectura o plantear una duda sobre una fuente.

¿Qué periodo de la historia te gustaría conocer mejor?', 'Redacción', '2026-12-05T00:00:00Z', false),
('87ee0000-16ec-4af0-ace0-000000000005', 'normas', 'Guía de participación en el foro', 'Elige la categoría que mejor encaje con tu pregunta y escribe un título que permita reconocer el tema. Al citar una obra, incluye el autor y la página o un enlace al documento.

Debate las ideas con respeto. Cuida los datos personales, tanto los tuyos como los de otras personas. Para avisar a la redacción de un problema, utiliza la página de contacto.', 'Redacción', '2026-12-05T00:00:00Z', false),
('87ee0000-16ec-4af0-ace0-000000000006', 'tertulia', 'La historia que guarda tu ciudad', 'Un nombre en una calle, una placa en el muelle o una inscripción casi borrada pueden abrir una conversación.

¿Qué huella de la historia has encontrado en tu ciudad y qué has podido averiguar sobre ella?', 'Redacción', '2026-12-05T00:00:00Z', false);
