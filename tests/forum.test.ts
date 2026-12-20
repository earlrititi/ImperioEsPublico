import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { editorialTopics, forumCategories, searchForum } from "../src/config/forum";
import { forumAccess, moderationChange, validateForumPost } from "../src/lib/forum";

test("the read-only opening threads match the database migration", () => {
  const migration = readFileSync("supabase/migrations/067_community_forum.sql", "utf8");
  assert.equal(new Set(editorialTopics.map(topic => topic.id)).size, editorialTopics.length);
  assert.deepEqual(new Set(editorialTopics.map(topic => topic.category_id)), new Set(forumCategories.map(category => category.id)));
  for (const topic of editorialTopics) {
    const sql = (value: string) => "'" + value.replaceAll("'", "''") + "'";
    const seed = [topic.id, topic.category_id, topic.title, topic.body, topic.signature, topic.created_at].map(sql);
    assert.ok(migration.includes("(" + [...seed, topic.pinned].join(", ") + ")"));
  }
});

test("search matches accented categories, folded titles and multiple terms", () => {
  assert.deepEqual(searchForum(editorialTopics, "cartografia MAPA").map(row => row.category_id), ["archivo"]);
  assert.deepEqual(searchForum(editorialTopics, "LIBRO historia").map(row => row.category_id), ["lecturas"]);
  assert.deepEqual(searchForum(editorialTopics, "inexistente"), []);
});

test("posting enforces public signatures, editorial categories and text limits", () => {
  const post = new URLSearchParams({ submission: crypto.randomUUID(), signature: "Lector", title: "Prueba de título", body: "Texto de prueba para el tema.", category: "historia" });
  assert.equal(validateForumPost(post, false), "");
  post.set("category", "normas");
  assert.ok(validateForumPost(post, false));
  assert.equal(validateForumPost(post, true), "");
  for (const signature of ["redacción", " Redaccion ", "Imperio Español", "correo@example.com", "x"]) {
    post.set("signature", signature);
    assert.ok(validateForumPost(post, true));
  }
  post.set("signature", "Lector");
  post.set("body", " ");
  assert.ok(validateForumPost(post, true));
});

test("confirmed accounts get forum rights from the active plan only", () => {
  const account = { id: crypto.randomUUID(), email_confirmed_at: new Date().toISOString() };
  const maestre = { plan: "maestre_campo", status: "active" };
  assert.equal(forumAccess(null), "guest");
  assert.equal(forumAccess({ id: account.id }, maestre), "unconfirmed");
  assert.equal(forumAccess(account), "piquero");
  assert.equal(forumAccess(account, { ...maestre, status: "canceled" }), "piquero");
  assert.equal(forumAccess(account, { ...maestre, plan: "arcabucero" }), "arcabucero");
  assert.equal(forumAccess(account, maestre), "maestre");
});

test("only Maestre can moderate and reply actions are restricted", () => {
  for (const role of ["unavailable", "guest", "unconfirmed", "piquero", "arcabucero"] as const) {
    assert.equal(moderationChange(role, "hide", true), null);
    assert.equal(moderationChange(role, "close", false), null);
  }
  assert.deepEqual(moderationChange("maestre", "pin", false), { pinned: true });
  assert.deepEqual(moderationChange("maestre", "reopen", false), { closed: false });
  assert.deepEqual(moderationChange("maestre", "restore", true), { hidden: false });
  for (const key of ["close", "delete", "constructor", "__proto__"]) {
    assert.equal(moderationChange("maestre", key, true), null);
  }
});
