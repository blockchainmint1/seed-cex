import { describe, expect, test } from "bun:test";
import { audienceKind, cleanSearch, draftProblem, parseSubscriberLines, resubscribeReasonProblem, uniquePeople } from "./email-admin";
import { parseBody, personalize, previewText } from "./email/compose";
import { makeUnsubToken, readTrackedUrl, readUnsubToken, trackLinks, trackedUrl } from "./email/links";

const ID = "6f1c2a4e-1234-4abc-9def-0123456789ab";
const SITE = "https://seeds.honest.money";
const ok = { subject: "Class reunion", body: "See you tomorrow night.", eyebrow: "", buttonLabel: "", buttonUrl: "" };

describe("what an announcement may contain", () => {
  test("a subject and a short message are enough", () => expect(draftProblem(ok)).toBeNull());
  test("a subject is required", () => expect(draftProblem({ ...ok, subject: " " })).toBe("Add a subject."));
  test("a button needs both its words and its link", () => expect(draftProblem({ ...ok, buttonLabel: "Open" })).toBe("A button needs both its words and its link."));
  test("a button link must be https", () => {
    expect(draftProblem({ ...ok, buttonLabel: "Open", buttonUrl: "http://example.com" })).toBe("The button link must start with https://");
    expect(draftProblem({ ...ok, buttonLabel: "Open", buttonUrl: "javascript:alert(1)" })).toBe("The button link must start with https://");
    expect(draftProblem({ ...ok, buttonLabel: "Open", buttonUrl: "https://seeds.honest.money/news" })).toBeNull();
  });
});

describe("who an email goes to", () => {
  test("a class audience names one class; anything else is refused", () => {
    expect(audienceKind(`class:${ID}`)).toEqual({ kind: "class", classId: ID });
    expect(audienceKind("subscribers")).toEqual({ kind: "news" });
    expect(audienceKind("class:everyone")).toBeNull();
    expect(audienceKind("all")).toBeNull();
  });
  test("each address gets one copy, whatever its capitals", () => {
    const p = uniquePeople([{ email: "Ann@Example.com", name: "Ann Lee" }, { email: "ann@example.com", name: "Other" }, { email: "not-an-email" }, { email: null }]);
    expect(p).toEqual([{ email: "ann@example.com", name: "Ann Lee", userId: null }]);
  });
  test("placeholder addresses nobody owns are dropped", () => {
    expect(uniquePeople([{ email: "x@key.invalid" }], (e) => e.endsWith(".invalid"))).toEqual([]);
  });
  test("pasted lists read email, optional name, and report lines they can't read", () => {
    const r = parseSubscriberLines("ann@example.com, Ann Lee\nSam Roe <SAM@example.com>\nnope\n\nann@example.com");
    expect(r.ok).toEqual([{ email: "ann@example.com", name: "Ann Lee" }, { email: "sam@example.com", name: "Sam Roe" }]);
    expect(r.bad).toEqual(["nope"]);
  });
  test("switching an unsubscribed address back on needs a typed reason of 10 to 500 characters (audit SB1)", () => {
    expect(resubscribeReasonProblem("")).toContain("at least 10");
    expect(resubscribeReasonProblem("  asked   ")).toContain("at least 10");
    expect(resubscribeReasonProblem(null)).toContain("at least 10");
    expect(resubscribeReasonProblem("Asked by email on Dec 16")).toBeNull();
    expect(resubscribeReasonProblem("x".repeat(501))).toContain("under 500");
  });
  test("look-ups need three plain characters", () => {
    expect(cleanSearch("ab")).toBeNull();
    expect(cleanSearch("Ann@Ex")).toBe("ann@ex");
    expect(cleanSearch("a%b_c")).toBeNull();
  });
});

describe("writing the message", () => {
  test("paragraphs, bullets, a highlighted box and a heading", () => {
    const b = parseBody("Hi {first},\n\n- **Points:** let's talk\n- The vote\n\n> Thursday at 6 PM\n\n## Next\nSee [the news](https://seeds.honest.money/news).");
    expect(b.map((x) => x.t)).toEqual(["p", "ul", "note", "h", "p"]);
    expect(b[1]).toEqual({ t: "ul", items: [[{ text: "Points:", bold: true }, { text: " let's talk" }], [{ text: "The vote" }]] });
    expect(b[4]).toEqual({ t: "p", lines: [[{ text: "See " }, { text: "the news", href: "https://seeds.honest.money/news" }, { text: "." }]] });
  });
  test("only https links become links; html stays plain text", () => {
    expect(parseBody("go to http://example.com or <a href='x'>x</a>")).toEqual([{ t: "p", lines: [[{ text: "go to http://example.com or <a href='x'>x</a>" }]] }]);
    expect(parseBody("[x](javascript:alert(1))")[0]).toEqual({ t: "p", lines: [[{ text: "[x](javascript:alert(1))" }]] });
  });
  test("{first} greets each person; unknown names read 'there'", () => {
    expect(personalize("Hi {first},", "Ann Lee")).toBe("Hi Ann,");
    expect(personalize("Hi {First},", null)).toBe("Hi there,");
  });
  test("the inbox preview is the first plain words", () => {
    expect(previewText(parseBody("Hello **all**\n\n- one"))).toBe("Hello all one");
  });
});

describe("tracked links", () => {
  const url = "https://seeds.honest.money/news?a=1&b=2";
  const parts = (t: string) => { const u = new URL(t); return { id: u.pathname.split("/").pop()!, u: u.searchParams.get("u")!, s: u.searchParams.get("s")! }; };
  test("a link Seeds made forwards to the original link", () => {
    const p = parts(trackedUrl("s3cret", SITE, ID, url));
    expect(readTrackedUrl("s3cret", p.id, p.u, p.s)).toBe(url);
  });
  test("changing the destination, the email id or the secret is refused", () => {
    const p = parts(trackedUrl("s3cret", SITE, ID, url));
    const evil = parts(trackedUrl("other", SITE, ID, "https://evil.example/")).u;
    expect(readTrackedUrl("s3cret", p.id, evil, p.s)).toBeNull();
    expect(readTrackedUrl("s3cret", "00000000-0000-4000-8000-000000000000", p.u, p.s)).toBeNull();
    expect(readTrackedUrl("other", p.id, p.u, p.s)).toBeNull();
    expect(readTrackedUrl("s3cret", p.id, p.u, "")).toBeNull();
  });
  test("a correctly signed non-https destination is still refused", () => {
    const p = parts(trackedUrl("s3cret", SITE, ID, "javascript:alert(1)"));
    expect(readTrackedUrl("s3cret", p.id, p.u, p.s)).toBeNull();
  });
  test("every https link in the email is swapped except unsubscribe and mailto", () => {
    const unsub = `${SITE}/api/public/email/unsubscribe?t=abc`;
    const html = `<a href="https://seeds.honest.money/news?a=1&amp;b=2">n</a><a href="${unsub}">u</a><a href="mailto:support@honest.money">m</a>`;
    const out = trackLinks(html, "s3cret", SITE, ID, [unsub]);
    expect(out).toContain(`href="${unsub}"`);
    expect(out).toContain('href="mailto:support@honest.money"');
    const m = /href="([^"]+click[^"]+)"/.exec(out);
    const p = parts(m![1]!.replace(/&amp;/g, "&"));
    expect(readTrackedUrl("s3cret", p.id, p.u, p.s)).toBe(url);
  });
  test("a news unsubscribe token names its list", () => {
    expect(readUnsubToken("s3cret", makeUnsubToken("s3cret", "news", ID))).toEqual({ list: "news", userId: ID });
  });
});

describe("the Templates list", () => {
  test("lists every template once, security first, in a fixed order", async () => {
    const { TEMPLATES, TEMPLATE_NAMES } = await import("./email/registry");
    const { templateRows, TEMPLATE_AUDIENCE } = await import("./email-admin");
    const rows = templateRows(TEMPLATE_NAMES.map((name) => {
      const t = TEMPLATES[name] as { label: string; sentWhen: string; category: string; subject: (p: unknown) => string; sample: unknown };
      return { name, label: t.label, sentWhen: t.sentWhen, category: t.category, subject: t.subject(t.sample) };
    }));
    expect(rows.length).toBe(TEMPLATE_NAMES.length);
    expect(new Set(rows.map((r) => r.name)).size).toBe(rows.length);
    expect(rows[0]!.category).toBe("security");
    // Every category the registry uses has a plain "who gets it" line, so no row shows a blank group.
    for (const r of rows) { expect(TEMPLATE_AUDIENCE[r.category]).toBeDefined(); expect(r.who.length).toBeGreaterThan(10); }
    // A withdrawal email is listed as its own notice, not as a settings change.
    expect(rows.find((r) => r.name === "account-notice")!.subject).toBe("Your withdrawal was sent");
  });
});
