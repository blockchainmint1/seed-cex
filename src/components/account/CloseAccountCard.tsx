// Account → Security, last card: close this Seeds account (rules: src/lib/close-account/rules.ts).
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/account/ui";
import { closeAccountFn, sendCloseCodeFn } from "@/lib/close-account/close.functions";
import { CLOSE_PHRASE, phraseOk } from "@/lib/close-account/rules";
import { proveTwoFactor } from "@/components/account/two-factor";
import { signOutOfSeeds } from "@/lib/sign-out";

export function CloseAccountCard() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [ack, setAck] = useState(false);
  const [phrase, setPhrase] = useState("");
  const [emailCode, setEmailCode] = useState("");
  const [totp, setTotp] = useState("");
  const sendCode = useServerFn(sendCloseCodeFn);
  const close = useServerFn(closeAccountFn);
  const codeM = useMutation({ mutationFn: () => sendCode() });
  const closeM = useMutation({
    mutationFn: async () => {
      await proveTwoFactor(totp);
      return close({ data: { phrase, emailCode } });
    },
    onSuccess: () => { setTimeout(() => void signOutOfSeeds(qc), 4000); },
  });

  return (
    <Card title={<span className="flex items-center gap-2 text-destructive"><AlertTriangle className="h-4 w-4" /> Close account</span>} className="border-destructive/60">
      <div className="space-y-3 text-sm">
        <p className="font-semibold text-destructive">Danger zone. This can't be undone.</p>
        <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
          <li>Seeds <b>deletes its copy of your trading key</b> and revokes every wallet link. Seeds can never move anything in your wallet again.</li>
          <li>Your <b>wallet and coins are not touched</b>. They stay in your wallet, under your recovery phrase.</li>
          <li>Open orders are cancelled. API keys, PIN, two-factor and Telegram alerts are removed, and you're signed out everywhere.</li>
          <li>You can't close while a swap, trade, P2P deal, loan or withdrawal is still running.</li>
          <li>Your trade and security history is kept privately for audits. Referrals, class seats and history stay with the closed account and do <b>not</b> move to a new one.</li>
          <li>You can sign in again later to start a brand-new, empty Seeds account and link your wallet again.</li>
        </ul>
        {closeM.isSuccess ? (
          <p className="rounded-md border border-border p-3">Your account is closed. Seeds' access to your wallet was removed ({closeM.data.revoked} link(s) revoked). Signing you out…</p>
        ) : !open ? (
          <Button variant="destructive" onClick={() => setOpen(true)}>I want to close my account</Button>
        ) : (
          <div className="space-y-3 rounded-md border border-destructive/40 p-3">
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-1" checked={ack} onChange={(e) => setAck(e.target.checked)} />
              <span>I understand closing is permanent, and that my coins stay in my wallet, not on Seeds.</span>
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" disabled={!ack || codeM.isPending} onClick={() => codeM.mutate()}>
                {codeM.isSuccess ? "Send a new email code" : "Email me a code"}
              </Button>
              {codeM.isSuccess ? <span className="text-xs text-muted-foreground">Sent to {codeM.data.sentTo}</span> : null}
              {codeM.error ? <span className="text-xs text-destructive">{codeM.error.message}</span> : null}
            </div>
            <Input inputMode="numeric" placeholder="Code from the email" value={emailCode} onChange={(e) => setEmailCode(e.target.value)} disabled={!ack} />
            <Input inputMode="numeric" placeholder="Code from your authenticator app" value={totp} onChange={(e) => setTotp(e.target.value)} disabled={!ack} />
            <Input placeholder={`Type ${CLOSE_PHRASE}`} value={phrase} onChange={(e) => setPhrase(e.target.value)} disabled={!ack} />
            {closeM.error ? <p className="text-sm text-destructive">{closeM.error.message}</p> : null}
            <div className="flex flex-wrap gap-2">
              <Button variant="destructive" disabled={!ack || !phraseOk(phrase) || !emailCode || !totp || closeM.isPending} onClick={() => closeM.mutate()}>
                {closeM.isPending ? "Closing…" : "Close my account forever"}
              </Button>
              <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}
