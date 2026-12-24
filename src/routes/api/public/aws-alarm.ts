import { createFileRoute } from "@tanstack/react-router";

/**
 * Amazon SNS → Seeds Telegram group (audit M1). AWS CloudWatch alarms on the pocket-key KMS key
 * publish to one SNS topic; this page accepts only messages signed by SNS for exactly that topic
 * (SEEDS_ALARM_SNS_TOPIC_ARN), confirms the subscription once, and posts alarms to the group.
 * Alarms change nothing else; the alarm also reaches the team by email/text straight from AWS.
 * HME Sentinel cutoff notices (src/lib/aws-alarm/sentinel.ts) arrive on the same topic; each is recorded once,
 * pauses new orders and matching, and is relayed once (src/lib/sentinel/pause.ts).
 */
export const Route = createFileRoute("/api/public/aws-alarm")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      POST: async ({ request }) => {
        const topic = process.env.SEEDS_ALARM_SNS_TOPIC_ARN?.trim();
        // 404 (not 503) while the alarm topic isn't configured: the page is simply not switched on yet.
        if (!topic) return new Response("Not set up", { status: 404 });
        const raw = await request.text();
        if (raw.length > 64_000) return new Response("Too large", { status: 413 });
        const { parseSnsMessage, snsFresh, isSnsUrl, alarmText } = await import("@/lib/aws-alarm/sns");
        let body: unknown;
        try { body = JSON.parse(raw); } catch { return new Response("Bad request", { status: 400 }); }
        const m = parseSnsMessage(body);
        // Cheap checks first, so random posts never make Seeds fetch anything.
        if (!m || m.TopicArn !== topic || !snsFresh(m.Timestamp, Date.now())) return new Response("Unauthorized", { status: 401 });
        // The topic name isn't secret, so cap per connection before any certificate fetch or signature work.
        const [{ ipAllowed }, { IP_LIMITS }] = await Promise.all([import("@/lib/ip-rate.server"), import("@/lib/ip-rate")]);
        if (!(await ipAllowed("aws-alarm", request.headers, IP_LIMITS.awsAlarm))) return new Response("Too many requests", { status: 429 });
        const { verifySnsSignature } = await import("@/lib/aws-alarm/sns.server");
        if (!(await verifySnsSignature(m))) return new Response("Unauthorized", { status: 401 });

        if (m.Type === "SubscriptionConfirmation") {
          if (!isSnsUrl(m.SubscribeURL, "subscribe")) return new Response("Unauthorized", { status: 401 });
          const r = await fetch(m.SubscribeURL!, { signal: AbortSignal.timeout(5_000), redirect: "manual" });
          console.log("[aws-alarm] subscription confirm", r.status);
          return Response.json({ ok: r.ok });
        }
        if (m.Type !== "Notification") return Response.json({ ok: true });

        const { postToQaGroup } = await import("@/lib/qa/qa.server");
        const tellTeam = async (text: string) => {
          if (await postToQaGroup(text)) return true;
          const { alertAdmins } = await import("@/lib/alerts.server");
          return alertAdmins(text).then(() => true).catch((e) => { console.error("[aws-alarm] admin alert failed", e); return false; });
        };

        // HME Sentinel cutoff notices arrive on the same topic. Sentinel has already cut the keys in AWS.
        // Seeds records each notice once, pauses new orders and matching, and tells the team once
        // (src/lib/sentinel/pause.ts). It changes no key, order, trade or link.
        const { parseSentinelNotice, sentinelText } = await import("@/lib/aws-alarm/sentinel");
        const notice = parseSentinelNotice(m.Message);
        if (notice) {
          const [{ relayStep }, { recordSentinelNotice, markSentinelNoticeRelayed }] = await Promise.all([import("@/lib/sentinel/pause"), import("@/lib/sentinel/pause.server")]);
          const step = relayStep(await recordSentinelNotice(topic, notice));
          if (!step.send) return Response.json({ ok: step.status === 200, posted: false }, { status: step.status });
          const sent = await tellTeam(sentinelText(m.Message)!);
          const marked = sent && step.markAfter ? await markSentinelNoticeRelayed(topic, notice) : false;
          // Anything short of "sent and marked" asks SNS to deliver again; the record stops a second message.
          const done = sent && marked;
          return Response.json({ ok: done, posted: sent }, { status: done ? step.okStatus : step.failStatus });
        }

        const text = alarmText(m.Message);
        if (!text) return Response.json({ ok: true, posted: false });
        const posted = await tellTeam(text);
        return Response.json({ ok: true, posted });
      },
    },
  },
});
