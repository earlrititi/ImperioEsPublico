import assert from "node:assert/strict";
import test from "node:test";
import { readEmailFunnel, readEmailFunnelContact } from "../src/lib/email-funnel";
import { defaultSequence, type FunnelContact } from "../src/lib/email-funnel-model";

const date = (days: number) => new Date(Date.now() - days * 86400000).toISOString();
function contact(email: string, patch: Partial<FunnelContact> = {}): FunnelContact {
  return {
    email, name: null, captured_at: date(1), sources: ["fixture"], audience_state: "eligible",
    suppressed: false, suppression_reason: null, preference: true, verified_at: date(2), welcome_at: date(1),
    welcome_jobs: [], funnel_sequence: defaultSequence(), sent_count: 0, pending_count: 0, delivered_count: 0,
    opened_count: 0, clicked_count: 0, bounced_count: 0, complained_count: 0, failed_count: 0,
    last_sent_at: null, next_due_at: null, last_opened_at: null, last_clicked_at: null, phase: 0,
    converted: false, active_paid: false, maestre: false, arcabucero: false, buyer: false, is_account: false,
    order_count: 0, shop_revenue_cents: 0, subscription_revenue_cents: 0, subscription_interval: null,
    subscribed_at: null, renews_at: null, last_order_at: null, last_payment_at: null, last_checkout_at: null,
    ...patch,
  };
}
function fixture(contacts: FunnelContact[]) {
  const reads: string[] = [], confirmationFilters: string[] = [];
  const orders = [{ number: "PED-fixture", customer_email: "unconfirmed@example.invalid", total: 2299, refunded_amount: 0, status: "PAID", paid_at: date(1) }];
  const db = {
    from(table: string) {
      reads.push(table);
      let offset = 0, end = 999;
      const filters: Array<(row: any) => boolean> = [];
      const rows = () => {
        const source = table === "admin_email_funnel_contacts" ? contacts : table === "commerce_orders" ? orders : [];
        return source.filter(row => filters.every(filter => filter(row))).slice(offset, end + 1);
      };
      const query: any = {
        select() { return query; },
        not(column: string, operator: string, value: unknown) {
          assert.equal(column, "verified_at"); assert.equal(operator, "is"); assert.equal(value, null);
          confirmationFilters.push(table);
          // Deliberately over-return unconfirmed rows to test the application boundary too.
          return query;
        },
        eq(column: string, value: unknown) { filters.push(row => row[column] === value); return query; },
        gte(column: string, value: string) { filters.push(row => Date.parse(row[column]) >= Date.parse(value)); return query; },
        lte(column: string, value: string) { filters.push(row => Date.parse(row[column]) <= Date.parse(value)); return query; },
        contains() { return query; }, in() { return query; }, order() { return query; }, limit() { return query; },
        range(start: number, last: number) { offset = start; end = last; return query; },
        async maybeSingle() { return { data: table === "marketing_automation_drafts" ? { steps: defaultSequence() } : rows()[0] ?? null, error: null }; },
        then(resolve: any, reject: any) { return Promise.resolve({ data: rows(), error: null }).then(resolve, reject); },
      };
      return query;
    },
  };
  return { db: db as any, reads, confirmationFilters };
}

test("unconfirmed leads and buyers leave all funnel metrics while actual financial totals remain intact", async () => {
  const f = fixture([
    contact("confirmed@example.invalid"),
    contact("independent@example.invalid", { is_account: false }),
    contact("unconfirmed@example.invalid", { verified_at: null, buyer: true, converted: true, phase: 4, sent_count: 99, pending_count: 5, sources: ["unconfirmed-only"] }),
    contact("invalid-proof@example.invalid", { verified_at: "not-a-confirmation" }),
  ]);
  const result = await readEmailFunnel(new URLSearchParams("period=all"), f.db);
  assert.equal(result.kpis.entered, 2);
  assert.equal(result.contacts.total, 2);
  assert.equal(result.kpis.sent, 0);
  assert.equal(result.kpis.pending_next, 0);
  assert.equal(result.kpis.converted, 0);
  assert.ok(result.contacts.items.every(row => row.verified_at));
  assert.ok(!result.options.sources.includes("unconfirmed-only"));
  assert.equal(result.economy.shop_revenue_cents, 2299);
  assert.deepEqual(f.confirmationFilters, ["admin_email_funnel_contacts"]);
});

test("previous-period cohorts use the same confirmation rule and confirmed exits remain visible", async () => {
  const f = fixture([
    contact("current@example.invalid"),
    contact("exit@example.invalid", { suppressed: true, suppression_reason: "unsubscribe", audience_state: "unsubscribed", phase: 5 }),
    contact("previous@example.invalid", { captured_at: date(8) }),
    contact("previous-unconfirmed@example.invalid", { captured_at: date(8), verified_at: null }),
  ]);
  const result = await readEmailFunnel(new URLSearchParams("period=7d"), f.db);
  assert.equal(result.kpis.entered, 2);
  assert.equal(result.kpis.unsubscribed, 1);
  assert.equal(result.previous?.entered, 1);
  assert.equal(f.confirmationFilters.length, 2);
});

test("an unconfirmed detail cannot read orders, logs or provider history", async () => {
  const f = fixture([contact("unconfirmed@example.invalid", { verified_at: null })]);
  await assert.rejects(readEmailFunnelContact("unconfirmed@example.invalid", f.db), /NOT_FOUND/);
  assert.deepEqual(f.reads, ["marketing_automation_drafts", "admin_email_funnel_contacts"]);
  assert.deepEqual(f.confirmationFilters, ["admin_email_funnel_contacts"]);
});

test("confirmed details remain available for both account and nonaccount contacts", async () => {
  for (const is_account of [true, false]) {
    const email = "confirmed@example.invalid", verified_at = date(2);
    const f = fixture([contact(email, { is_account, verified_at })]);
    const result = await readEmailFunnelContact(email, f.db);
    assert.equal(result.contact.email, email);
    assert.equal(result.contact.verified_at, verified_at);
    assert.deepEqual(f.confirmationFilters, ["admin_email_funnel_contacts"]);
  }
});
