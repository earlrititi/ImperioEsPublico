import type { AstroCookies } from "astro";
import { editorialTopics, forumCategory, type ForumReply, type ForumTopic } from "../config/forum";
import { createSupabaseServerClient } from "./supabase/server";
import { canAccessArcabucero, canAccessMaestreCampo, getSubscriptionByUserId } from "./subscriptions";
import { consumeRateLimit } from "./rate-limit";

type ForumContext = { cookies: AstroCookies; request: Request };
const fromDatabase = async () => (await import("./supabase/admin")).supabaseAdmin;
export const isForumId = (id: string) => /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id);

export async function forumUser(context: ForumContext) {
  if (!/(?:^|;\s*)sb-[^=;]+-auth-token(?:\.\d+)?=/.test(context.request.headers.get("cookie") ?? "")) return null;
  try {
    const { data } = await createSupabaseServerClient(context).auth.getUser();
    return data.user;
  } catch {
    return null;
  }
}

type ForumUser = { id: string; email_confirmed_at?: string | null };
export type ForumAccess = "guest" | "unconfirmed" | "piquero" | "arcabucero" | "maestre" | "unavailable";

export function forumAccess(user: ForumUser | null, plan: { plan?: string; status?: string } = {}): ForumAccess {
  if (!user) return "guest";
  if (!user.email_confirmed_at) return "unconfirmed";
  if (canAccessMaestreCampo(plan)) return "maestre";
  if (canAccessArcabucero(plan)) return "arcabucero";
  return "piquero";
}

export async function forumPermissions(user: ForumUser | null, checkQuota: boolean) {
  let access = forumAccess(user);
  let used = false;
  let existingId: string | null = null;
  if (user?.email_confirmed_at) {
    try {
      access = forumAccess(user, await getSubscriptionByUserId(user.id) ?? {});
      if (access === "piquero" && checkQuota) {
        const db = await fromDatabase();
        const { data, error } = await db.from("forum_monthly_usage").select("topic_id").eq("user_id", user.id).maybeSingle();
        if (error) throw error;
        used = Boolean(data);
        existingId = data?.topic_id ?? null;
      }
    } catch { access = "unavailable"; }
  }
  return { access, used, existingId };
}

export const moderationActions = {
  pin: { pinned: true }, unpin: { pinned: false },
  close: { closed: true }, reopen: { closed: false },
  hide: { hidden: true }, restore: { hidden: false },
} as const;

export function moderationChange(access: ForumAccess, action: string, reply: boolean) {
  if (access !== "maestre" || !Object.hasOwn(moderationActions, action)) return null;
  if (reply && action !== "hide" && action !== "restore") return null;
  return moderationActions[action as keyof typeof moderationActions];
}

export async function moderateForum(request: Request, values: URLSearchParams, user: ForumUser, access: ForumAccess, topic: ForumTopic) {
  const replyId = values.get("reply");
  const change = moderationChange(access, values.get("action") ?? "", replyId !== null);
  if (!user.email_confirmed_at || !change || (replyId !== null ? !isForumId(replyId) : !topic.member_topic)) return 403;
  if (!await consumeRateLimit({ request, endpoint: "forum_moderation", limit: 30, windowSeconds: 600 })) return 429;
  const db = await fromDatabase();
  const update = { ...change, moderated_by: user.id, moderated_at: new Date().toISOString() };
  const query = replyId
    ? db.from("forum_replies").update(update).eq("id", replyId).eq("topic_id", topic.id)
    : db.from("forum_topics").update(update).eq("id", topic.id).not("user_id", "is", null);
  const { data, error } = await query.select("id").maybeSingle();
  if (error) throw error;
  return data ? 200 : 404;
}

// PostgREST caps each response. Walk its ranges so older conversations remain
// searchable and the category totals account for the complete forum.
async function readPages<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>) {
  const rows: T[] = [];
  const size = 500;
  while (true) {
    const { data, error } = await page(rows.length, rows.length + size - 1);
    if (error || !data) throw new Error("forum_read_failed");
    rows.push(...data);
    if (data.length < size) return rows;
  }
}

export async function loadForum(moderating = false) {
  try {
    const db = await fromDatabase();
    const topics = await readPages<ForumTopic>((from, to) => {
      let query = db.from("forum_topic_summaries")
        .select("id,category_id,title,signature,pinned,created_at,last_activity,reply_count,closed,hidden,member_topic");
      if (!moderating) query = query.eq("hidden", false);
      return query.order("last_activity", { ascending: false }).order("id").range(from, to);
    });
    return { topics, writable: true };
  } catch {
    return { topics: editorialTopics as ForumTopic[], writable: false };
  }
}

export async function loadConversation(id: string, writable: boolean, moderating = false) {
  if (writable) {
    const db = await fromDatabase();
    let openingQuery = db.from("forum_topics").select("body").eq("id", id);
    if (!moderating) openingQuery = openingQuery.eq("hidden", false);
    const [opening, replies] = await Promise.all([
      openingQuery.single(),
      readPages<ForumReply>((from, to) => {
        let query = db.from("forum_replies").select("id,signature,body,created_at,hidden").eq("topic_id", id);
        if (!moderating) query = query.eq("hidden", false);
        return query.order("created_at").order("id").range(from, to);
      }),
    ]);
    if (opening.error) throw new Error("forum_read_failed");
    return { body: String(opening.data.body), replies };
  }
  return { body: editorialTopics.find(topic => topic.id === id)?.body ?? "", replies: [] as ForumReply[] };
}

export function validateForumPost(values: URLSearchParams, replying: boolean) {
  const field = (name: string) => (values.get(name) ?? "").trim();
  const signature = field("signature");
  const body = field("body");
  const title = field("title");
  const category = forumCategory(field("category"));
  if (!isForumId(values.get("submission") ?? "")) return "Vuelve a abrir el formulario para publicar.";
  if (signature.length < 2 || signature.length > 40 || signature.includes("@") || /^redacci[oó]n$|^imperio espa[ñn]ol$/i.test(signature))
    return "Elige un nombre público de entre 2 y 40 caracteres, distinto del nombre de la redacción y de tu correo.";
  if (!replying && (!category || category.id === "normas")) return "Elige una categoría abierta a la comunidad.";
  if (!replying && (title.length < 5 || title.length > 140)) return "El título debe tener entre 5 y 140 caracteres.";
  if (body.length < (replying ? 2 : 10) || body.length > 4000) return `El mensaje debe tener entre ${replying ? 2 : 10} y 4000 caracteres.`;
  return "";
}

export async function publishForumPost(request: Request, values: URLSearchParams, user: ForumUser, topicId: string | null, access: ForumAccess) {
  if (!user.email_confirmed_at || !["piquero", "arcabucero", "maestre"].includes(access)) {
    return { error: "No puedes publicar este mensaje.", status: 403 };
  }
  const userId = user.id;
  const error = validateForumPost(values, Boolean(topicId));
  if (error) return { error, status: 422 };
  const db = await fromDatabase();
  const allowed = await consumeRateLimit({ request, endpoint: "forum_post", limit: 12, windowSeconds: 600 });
  if (!allowed) return { error: "Has publicado varios mensajes seguidos. Espera unos minutos antes de volver a intentarlo.", status: 429 };
  const common = {
    id: values.get("submission")!, signature: values.get("signature")!.trim(),
    body: values.get("body")!.trim(), user_id: userId,
  };
  const table = topicId ? "forum_replies" : "forum_topics";
  const result = topicId
    ? await db.from(table).insert({ ...common, topic_id: topicId })
    : await db.from(table).insert({ ...common, piquero: access === "piquero", category_id: values.get("category"), title: values.get("title")!.trim() });
  if (result.error) {
    if (result.error.code === "P0001") return { error: "El tema ya no admite respuestas.", status: 409 };
    if (result.error.code !== "23505") throw new Error("forum_write_failed");
    if (result.error.message.includes("forum_piquero_user_month")) {
      return { error: "Ya has abierto tu tema de este mes. Puedes seguir comentando.", status: 409 };
    }
    // A resubmitted form may already have succeeded. Confirm ownership and
    // destination before treating a duplicate UUID as that same submission.
    let existing = db.from(table).select("id").eq("id", common.id).eq("user_id", userId);
    if (topicId) existing = existing.eq("topic_id", topicId);
    const { data } = await existing.maybeSingle();
    if (!data) throw new Error("forum_write_failed");
  }
  return { id: topicId ?? common.id };
}
