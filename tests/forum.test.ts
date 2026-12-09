import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { editorialTopics, forumCategories, searchForum } from "../src/config/forum";
import { validateForumPost } from "../src/lib/forum";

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
