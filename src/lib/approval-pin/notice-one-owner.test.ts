import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { isNoticeOverlap, NOTICE_OVERLAP } from "../email-admin";
import { EMAIL_CASE_TIMEOUT as T, runEmailCase as run } from "../testing/email-send-harness";
import { sendIsEarlier } from "./team-reset";

/**
 * SEEDS-019: one send owns each member of a PIN notice. The real campaign writer, batch sender and
 * notice check against the in-memory data API; synthetic members; the mail sender only counts.
 * The database rule itself (migration 0290) is tested on PostgreSQL in email-campaign-database.test.ts.
 */
const ok = (r: ReturnType<typeof run>) => { expect(r.stderr).toBe(""); expect(r.exitCode).toBe(0); };

describe("two sends of one notice started at the same moment (SEEDS-019)", () => {
  for (const n of [1, 26, 41]) {
    test(`${n} eligible: one send is saved, the other is refused whole, and every member gets the notice once`, () => ok(run(`
      wipe(${n});
      const both = await settled([start(), start()]);
      // Both passed the app's own checks and reached the database; the database let one through.
      same(saves, 2, "both starts reached the save");
      const made = both.filter((r) => r.id), refusedOnes = both.filter((r) => r.refused);
      same([made.length, refusedOnes.length, made[0].total], [1, 1, ${n}], "one saved, one refused");
      same(refusedOnes[0].refused, "Another send of this notice already covers some of these members. Nothing was saved and nothing was sent. Open that send under Sent emails, or check the list again.", "the refusal says why");
      same([db.tables.email_campaigns.length, db.tables.email_messages.length], [1, ${n}], "nothing of the second send exists");
      // Two deliveries of that one send at the same moment (two tabs, two admins).
      await Promise.all([sendAll(made[0].id), sendAll(made[0].id)]);
      once();
      const detail = await campaignDetail(made[0].id);
      same([mail.sent.length, statuses(), detail.counts, await plan()], [${n}, { sent: ${n} }, { total: ${n}, waiting: 0, sending: 0, sent: ${n}, failed: 0, skipped: 0 }, { toSend: 0, alreadySet: 0, alreadySent: ${n} }], "each member once; nobody skipped; preview and archive agree");
      await refused(start, /Nobody is in that group yet/);
    `)), T);
  }
  test("the same, with a member who set a new PIN before delivery: still left out, everyone else once", () => ok(run(`
    wipe(26);
    const made = (await settled([start(), start()])).find((r) => r.id);
    pinOf(11);
    await Promise.all([sendAll(made.id), sendAll(made.id)]);
    once();
    same([mail.sent.length, accepted(address(11)), statuses(), await plan()], [25, 0, { sent: 25, skipped: 1 }, { toSend: 0, alreadySet: 1, alreadySent: 25 }], "25 once, one skipped for the new PIN");
  `)), T);
  test("partial overlap: a send that would repeat 10 of its 26 members is refused whole; the next preview offers the other 16", () => ok(run(`
    wipe(26);
    // While this start is between its checks and its save, another send covering its first 10 members is saved.
    const save = db.rpc; let raced = false;
    db.rpc = (name, args) => {
      if (name === "prepare_email_campaign" && !raced) { raced = true; save(name, { _campaign: args._campaign, _people: args._people.slice(0, 10) }); }
      return save(name, args);
    };
    await refused(start, /Another send of this notice already covers some of these members\\. Nothing was saved and nothing was sent/);
    same([db.tables.email_campaigns.length, db.tables.email_messages.length], [1, 10], "only the first send exists");
    same(await plan(), { toSend: 16, alreadySet: 0, alreadySent: 10 }, "the preview offers exactly the rest");
    const second = await start();
    same(second.total, 16, "the second send holds the other 16");
    await Promise.all([sendAll(db.tables.email_campaigns[0].id), sendAll(second.id)]);
    once();
    same([mail.sent.length, statuses(), await plan()], [26, { sent: 26 }, { toSend: 0, alreadySet: 0, alreadySent: 26 }], "all 26 once, nobody skipped");
  `)), T);
  test("cancellation frees the members: a cancelled send no longer owns them and a new send reaches each once", () => ok(run(`
    wipe(26);
    const first = await start();
    await refused(start, /Nobody is in that group yet/);
    same((await recoverCampaign(first.id, "cancel_waiting", "admin")).changed, 26, "cancelled");
    const both = await settled([start(), start()]);
    const made = both.filter((r) => r.id);
    same([made.length, made[0].total], [1, 26], "one new send for all 26");
    await sendAll(made[0].id);
    once();
    same([mail.sent.length, statuses()], [26, { skipped: 26, sent: 26 }], "each once; the cancelled lines stay cancelled");
  `)), T);
  test("a retry after a real failure: the member the mail service refused goes in a new send and gets one email", () => ok(run(`
    wipe(26); mail.failFor.add(address(4));
    const first = await start();
    await sendAll(first.id);
    same([mail.sent.length, statuses(), await plan()], [25, { sent: 25, failed: 1 }, { toSend: 1, alreadySet: 0, alreadySent: 25 }], "one refused, offered again");
    mail.failFor.clear();
    const both = await settled([start(), start()]);
    const made = both.filter((r) => r.id);
    same([made.length, made[0].total], [1, 1], "one retry send for that member");
    await sendAll(made[0].id);
    once();
    same([mail.sent.length, accepted(address(4)), await plan()], [26, 1, { toSend: 0, alreadySet: 0, alreadySent: 26 }], "everyone has exactly one");
  `)), T);
});

describe("two sends that already hold the same members, saved before the database rule (SEEDS-019)", () => {
  // The auditor's reproduction: two campaign ids for one reset, each with a line for every member.
  const twoSends = (n: number) => `
    wipe(${n});
    const ago = (minutes) => new Date(Date.now() - minutes * MINUTE).toISOString();
    for (const [send, minutes] of [["first", 2], ["second", 1]]) {
      db.tables.email_campaigns.push({ id: send, audience: pinResetAudience(BATCH), created_at: ago(minutes), subject: "s", body: "b", kind: "class", track_links: false });
      for (let i = 0; i < ${n}; i++) db.tables.email_messages.push({ id: send + "-" + String(i).padStart(4, "0"), campaign_id: send, user_id: id(i), to_email: address(i), to_name: null, status: "queued", claimed_at: null, notice_key: null, ses_message_id: null, note: null, template: "announcement", subject: "s", created_at: ago(minutes), sent_at: null, click_count: 0, last_clicked_at: null });
    }
    const of = (send) => { const out = {}; for (const m of db.tables.email_messages) if (m.campaign_id === send) out[m.status] = (out[m.status] ?? 0) + 1; return out; };
  `;
  for (const n of [1, 26, 41]) {
    test(`${n} members, both first batches at the same moment: the earlier send delivers, the later one gives way, nobody is missed`, () => ok(run(`
      ${twoSends(n)}
      await Promise.all([sendAll("first"), sendAll("second")]);
      once();
      same([mail.sent.length, of("first"), of("second"), (await plan()).toSend], [${n}, { sent: ${n} }, { skipped: ${n} }, 0], "one acceptance per member; no pair of lines skipped each other");
    `)), T);
  }
  for (const order of [["first", "second"], ["second", "first"]]) {
    test(`26 members, ${order[0]} then ${order[1]}: the same result in either order`, () => ok(run(`
      ${twoSends(26)}
      await sendAll("${order[0]}"); await sendAll("${order[1]}");
      once();
      same([mail.sent.length, of("first"), of("second"), (await plan()).toSend], [26, { sent: 26 }, { skipped: 26 }, 0], "the earlier send owns the members whatever the order");
    `)), T);
  }
  test("if the earlier send is cancelled, its members are free again and a new send reaches them once", () => ok(run(`
    ${twoSends(26)}
    await sendAll("second");
    same([mail.sent.length, of("second")], [0, { skipped: 26 }], "the later send gave way");
    await recoverCampaign("first", "cancel_waiting", "admin");
    same((await plan()).toSend, 26, "all 26 are offered again");
    const made = await start();
    await sendAll(made.id);
    once();
    same(mail.sent.length, 26, "each once");
  `)), T);
});

describe("the rule and its wiring (SEEDS-019)", () => {
  test("any two sends have one order: by start time, then by id", () => {
    const at = (id: string, created_at: string) => ({ id, created_at });
    expect(sendIsEarlier(at("b", "2026-12-26T10:00:00Z"), at("a", "2026-12-26T10:00:01Z"))).toBe(true);
    expect(sendIsEarlier(at("a", "2026-12-26T10:00:01Z"), at("b", "2026-12-26T10:00:00Z"))).toBe(false);
    // The same instant, written two ways: the id decides, and exactly one of the two is earlier.
    const [x, y] = [at("a", "2026-12-26T10:00:00.000Z"), at("b", "2026-12-26T10:00:00+00:00")];
    expect([sendIsEarlier(x, y), sendIsEarlier(y, x)]).toEqual([true, false]);
  });
  test("only the database's one-live-line refusal is reported as an overlap", () => {
    expect(isNoticeOverlap({ code: "23505", message: 'duplicate key value violates unique constraint "email_messages_one_live_notice"' })).toBe(true);
    expect(isNoticeOverlap({ code: "23505", message: 'duplicate key value violates unique constraint "email_messages_campaign_email_key"' })).toBe(false);
    expect(isNoticeOverlap({ message: "connection reset" })).toBe(false);
    expect(isNoticeOverlap(null)).toBe(false);
    expect(NOTICE_OVERLAP).toMatch(/Nothing was saved and nothing was sent/);
  });
  test("the save stamps every line of a notice, and the index covers waiting, sending and sent across all sends", () => {
    const sql = readFileSync("drizzle/migrations/0290_email_notice_owner.sql", "utf8");
    expect(sql).toMatch(/CREATE UNIQUE INDEX email_messages_one_live_notice ON public\.email_messages \(notice_key, user_id\)\s+WHERE notice_key IS NOT NULL AND status IN \('queued', 'sending', 'sent'\);/);
    expect(sql).toContain("_notice text := CASE WHEN _campaign->>'audience' LIKE 'pin\\_reset:%' THEN _campaign->>'audience' END;");
    expect(sql).toContain("'announcement', p.subject, 'queued', _by, _notice");
    const server = readFileSync("src/lib/email-admin.server.ts", "utf8");
    expect(server.indexOf("if (isNoticeOverlap(error))")).toBeGreaterThan(server.indexOf('sb.rpc("prepare_email_campaign"'));
  });
});
