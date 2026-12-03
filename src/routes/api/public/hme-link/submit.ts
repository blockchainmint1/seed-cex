import { createFileRoute } from "@tanstack/react-router";
import {
  ACCEPTED_CHAINS, ALLOWED_CHAINS, type LinkChain, chainForPath, checkXprvMatches, delegateMessage, json,
  linkDomainFor, openSealed, canonicalLinkedPublicKey, sameLinkedPublicKey, payloadSha256, validAccount, verifyTxcMessage,
} from "@/lib/hme-link.server";
import { decryptDelegatedKey, encryptDelegatedKey } from "@/lib/delegation.server";
import { pocketNumberProblem, replaceProblem } from "@/lib/hme-link-rules";
import { LINKED_ELSEWHERE_CODE, moveBlockProblem, moveCooldownProblem, moveRequested } from "@/lib/move-link-rules";

type Body = {
  token?: string; mode?: string; account?: number; paths?: string[]; identity_address?: string;
  signature?: string; message?: string; payload?: string; xpubs?: Record<string, string>; move_link?: unknown;
};

export const Route = createFileRoute("/api/public/hme-link/submit")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      POST: async ({ request }) => {
        let b: Body;
        try { b = (await request.json()) as Body; } catch { return json({ error: "bad json" }, 400); }
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

        if (!b.token || !/^[A-Za-z0-9_-]{8,64}$/.test(b.token)) return json({ error: "bad token" }, 400);
        if (b.mode !== "access" && b.mode !== "approve") return json({ error: "bad mode" }, 400);
        // New "Approve every trade" (watch-only) links are refused: Seeds can't trade for them. Bobby, Dec 3 2026.
        if (b.mode === "approve") return json({ error: "Seeds needs Instant trades to trade for you. Choose Instant trades and link again — your coins never move, and you still approve each swap with a Telegram tap." }, 400);
        if (!validAccount(b.account)) return json({ error: "bad account" }, 400);
        const pocketProblem = pocketNumberProblem(b.account);
        if (pocketProblem) return json({ error: pocketProblem }, 400);
        if (!Array.isArray(b.paths) || b.paths.length === 0 || b.paths.length > ACCEPTED_CHAINS.length) return json({ error: "bad paths" }, 400);
        if (!b.identity_address || !b.signature || typeof b.message !== "string") return json({ error: "missing signature" }, 400);

        const { data: req } = await supabaseAdmin.from("hme_link_requests").select("*").eq("challenge_id", b.token).maybeSingle();
        if (!req || req.consumed_at || new Date(req.expires_at) < new Date()) return json({ error: "expired" }, 410);

        // Paths: allowed chains only, all on the account the wallet reports.
        const chains: LinkChain[] = [];
        for (const p of b.paths) {
          const c = chainForPath(p);
          if (!c || c.account !== b.account || chains.includes(c.chain)) return json({ error: `refused path ${p}` }, 400);
          // Approve-every-trade needs the wallet to sign; HME Wallet can't sign the optional coins.
          if (b.mode === "approve" && !(ALLOWED_CHAINS as readonly string[]).includes(c.chain)) return json({ error: `${c.chain} needs instant access` }, 400);
          chains.push(c.chain);
        }
        const xpubs: Record<string, string> = {};
        for (const c of chains) {
          const x = b.xpubs?.[c];
          if (!x) return json({ error: `missing xpub ${c}` }, 400);
          try { xpubs[c] = canonicalLinkedPublicKey(c, x); } catch { return json({ error: `bad xpub ${c}` }, 400); }
        }

        const payloadSha = b.mode === "access" ? (b.payload ? payloadSha256(b.payload) : "") : "none";
        if (b.mode === "access" && !payloadSha) return json({ error: "missing payload" }, 400);
        const expected = delegateMessage({ domain: linkDomainFor(request), challenge: req.challenge, mode: b.mode, paths: b.paths, payloadSha, moveLink: moveRequested(b.move_link),
          moveTo: moveRequested(b.move_link) ? await (await import("@/lib/move-link.server")).accountLabelFor(req.user_id) : undefined });
        if (b.message !== expected) return json({ error: "message mismatch" }, 400);
        if (!verifyTxcMessage(b.identity_address, b.message, b.signature)) return json({ error: "bad signature" }, 401);

        // One wallet links to one Seeds account: refuse if this wallet identity
        // is already actively linked to a different account.
        const { data: clash, error: clashErr } = await supabaseAdmin.from("hme_links")
          .select("user_id").eq("identity_address", b.identity_address).eq("status", "active").maybeSingle();
        // Audit ML6: a failed read must refuse, never look like "not linked anywhere".
        if (clashErr) return json({ error: "Seeds couldn't check this wallet's link right now. Nothing was changed. Try again in a minute." }, 503);
        // Move-link: the signature above covers the exact Move-Link line, so only the seed's holder can ask.
        const moveFrom = clash && clash.user_id !== req.user_id && moveRequested(b.move_link) ? clash.user_id : null;
        if (clash && clash.user_id !== req.user_id && !moveFrom) {
          // Forgot which account: the wallet signature above proves it's this wallet, so remind the
          // owning account by its own email (never shown here), at most once an hour.
          const { data: owner } = await supabaseAdmin.from("profiles").select("display_name, hm_member_id").eq("id", clash.user_id).maybeSingle();
          const { emailUser } = await import("@/lib/email/send.server");
          const sent = await emailUser(clash.user_id, "account-reminder", (r) => ({
            name: r.name, accountName: owner?.display_name || r.name,
            signInWith: owner?.hm_member_id ? "Honest.Money" : "your coin or wallet (Sign in with a coin)",
          }), { dedupe: `wallet-reminder:${new Date().toISOString().slice(0, 13)}` });
          const { accountLabelFor } = await import("@/lib/move-link.server");
          return json({ code: LINKED_ELSEWHERE_CODE, linked_account: await accountLabelFor(clash.user_id), error: sent === "failed"
            ? "This wallet is already linked to another Seeds account. Sign in to that account instead; if you can't remember it, contact support@honest.money."
            : "This wallet is already linked to another Seeds account. We've emailed that account a reminder of how to sign in — check your inbox (and spam). If no email arrives, contact support@honest.money." }, 409);
        }

        // Replacing a live link: same pocket only, and never fewer coins (Seeds would wipe keys to coins HME Wallet can't move).
        const { data: active } = await supabaseAdmin.from("hme_links")
          .select("id, account, paths, mode, key_ciphertext, source, xpubs").eq("user_id", req.user_id).eq("status", "active").maybeSingle();
        // A pocket from a coin, Vault or outside wallet has different keys: switching is a deliberate revoke first, never a silent swap.
        if (active?.source === "seeds_key")
          return json({ error: "Your trading pocket comes from a coin or wallet you linked. Stop Seeds' access to it in Account → Security first, then link HME Wallet." }, 409);
        const problem = replaceProblem(
          active ? { account: active.account, paths: active.paths as string[], mode: active.mode, hasKey: Boolean(active.key_ciphertext), xpubs: (active.xpubs ?? {}) as Record<string, string> } : null,
          { account: b.account, chains, mode: b.mode, xpubs },
          sameLinkedPublicKey,
        );
        if (problem) return json({ error: problem }, 409);

        // The new link's id is chosen here so its key can be bound to it before the row exists.
        const newLinkId = crypto.randomUUID();
        let keyCiphertext: string | null = null;
        if (b.mode === "access") {
          let xprvs: Record<string, string>;
          try {
            const plain = openSealed(b.payload!, await decryptDelegatedKey(req.recipient_priv_ciphertext, `link-request:${b.token}`), req.recipient_pubkey);
            xprvs = JSON.parse(plain);
          } catch { return json({ error: "cannot open payload" }, 400); }
          for (const c of chains) {
            if (!xprvs[c] || !checkXprvMatches(c, xprvs[c], xpubs[c])) return json({ error: `xprv mismatch ${c}` }, 400);
          }
          const keep: Record<string, string> = {};
          for (const c of ACCEPTED_CHAINS) if (xprvs[c] && chains.includes(c)) keep[c] = xprvs[c];
          keyCiphertext = await encryptDelegatedKey(JSON.stringify(keep), `link:${newLinkId}`);
        }

        // Burn challenge first (single use), then retire any previous link.
        const burn = async () => {
          const { data: burned } = await supabaseAdmin.from("hme_link_requests")
            .update({ consumed_at: new Date().toISOString() }).eq("challenge_id", b.token!).is("consumed_at", null).select("challenge_id");
          return Boolean(burned?.length);
        };
        if (moveFrom) {
          // Audit ML3: hold the old account's spend lock from the "anything running?" check through the revoke,
          // so it can't start a swap or withdrawal in between.
          const { oldAccountActivity, lastMoveAt, endOldLink } = await import("@/lib/move-link.server");
          const identity = b.identity_address!;
          const { withPocketSpendLock } = await import("@/lib/set-asides.server");
          let refusal: Response | null = null;
          try {
            refusal = await withPocketSpendLock(moveFrom, async () => {
              const blocked = moveCooldownProblem(await lastMoveAt(identity), new Date())
                ?? moveBlockProblem(await oldAccountActivity(moveFrom!));
              if (blocked) return json({ error: blocked }, 409);
              if (!(await burn())) return json({ error: "already used" }, 409);
              await endOldLink(moveFrom!, identity);
              return null;
            });
          } catch (e) {
            return json({ error: e instanceof Error ? e.message : "Seeds couldn't move the link. Nothing was changed. Try again." }, 409);
          }
          if (refusal) return refusal;
        } else if (!(await burn())) return json({ error: "already used" }, 409);

        const { data: retired } = await supabaseAdmin.from("hme_links")
          .update({ status: "revoked", revoked_at: new Date().toISOString(), revoked_by: "replaced", key_ciphertext: null })
          .eq("user_id", req.user_id).eq("status", "active").select("id");
        // Approvals waiting on the old link can no longer be answered; close them like a revoke does.
        for (const r of retired ?? []) {
          await supabaseAdmin.from("hme_trade_proposals").update({ status: "expired" }).eq("link_id", r.id).eq("status", "pending");
        }

        const { data: link, error } = await supabaseAdmin.from("hme_links").insert({
          id: newLinkId, user_id: req.user_id, mode: b.mode, account: b.account!, paths: b.paths,
          identity_address: b.identity_address, xpubs, key_ciphertext: keyCiphertext,
        }).select("id").single();
        if (error || !link) return json({ error: "store failed" }, 500);
        const { saveLinkAddressesById } = await import("@/lib/pockets/link-addresses.server");
        await saveLinkAddressesById(link.id);
        const { emailAccountChange } = await import("@/lib/email/send.server");
        await emailAccountChange(req.user_id, "HME Wallet link", [
          active
            ? `Updated the link on pocket #${b.account} (same pocket and addresses — no coins moved)`
            : `Linked pocket #${b.account} (${b.mode === "access" ? "instant trades — Seeds can sign" : "you approve every trade"})`,
          `Coins: ${chains.join(", ")}`,
        ], "revoke the link in HME Wallet right away, then contact support@honest.money.");
        if (moveFrom) {
          const { warnMoveBoth } = await import("@/lib/move-link.server");
          await warnMoveBoth(moveFrom, req.user_id);
        }
        return json({ linked_to: "Seeds Exchange", link_id: link.id });
      },
    },
  },
});
