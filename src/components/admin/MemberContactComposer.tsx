import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Mail, MessageCircle, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { sendAdminMemberMessage } from "@/lib/admin-members.functions";

export function MemberContactComposer({ userId, name, channel, contact, onCancel }: {
  userId: string; name: string; channel: "email" | "telegram";
  contact: { email: string | null; telegram: boolean }; onCancel: () => void;
}) {
  const send = useServerFn(sendAdminMemberMessage);
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [requestId] = useState(() => crypto.randomUUID());
  const [state, setState] = useState<"writing" | "sending" | "accepted" | "uncertain">("writing");
  const [error, setError] = useState<string | null>(null);
  const Icon = channel === "email" ? Mail : MessageCircle;
  return <form className="space-y-4" onSubmit={async (e) => {
    e.preventDefault();
    if (!confirm || state !== "writing") return;
    setState("sending"); setError(null);
    try {
      await send({ data: { userId, requestId, channel, subject, message } });
      setState("accepted");
    } catch (err) {
      setState("uncertain"); setError(err instanceof Error ? err.message : "Delivery could not be confirmed.");
    }
  }}>
    <p className="flex items-center gap-2 text-sm"><Icon className="h-4 w-4 shrink-0 text-primary" />
      <span className="min-w-0 break-all">To {channel === "email" ? contact.email : `${name} · verified Telegram`}</span>
    </p>
    {state === "accepted" ? <p role="status" className="text-sm text-primary">{channel === "email" ? "Accepted by the email service." : "Accepted by Telegram."} This does not confirm the member read it.</p> : <>
      <label className="block space-y-1 text-sm">Subject
        <input aria-label="Message subject" required maxLength={120} value={subject} disabled={state !== "writing"} onChange={(e) => { setSubject(e.target.value); setConfirm(false); }} className="w-full rounded-md border border-input bg-background px-3 py-2" />
      </label>
      <label className="block space-y-1 text-sm">Message
        <textarea aria-label="Message body" required maxLength={2000} rows={6} value={message} disabled={state !== "writing"} onChange={(e) => { setMessage(e.target.value); setConfirm(false); }} className="w-full resize-y rounded-md border border-input bg-background px-3 py-2" />
      </label>
      <p className="text-right text-xs text-muted-foreground tabular-nums">{message.length.toLocaleString()} / 2,000</p>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirm} disabled={state !== "writing"} onChange={(e) => setConfirm(e.target.checked)} className="mt-1" />
        <span>Send this message to {name} by {channel === "email" ? "email" : "Telegram"}.</span>
      </label>
    </>}
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    <div className="flex flex-wrap justify-end gap-2">
      <Button type="button" variant="outline" disabled={state === "sending"} onClick={onCancel}>{state === "accepted" || state === "uncertain" ? "Back to member" : "Cancel"}</Button>
      {state === "writing" || state === "sending" ? <Button type="submit" disabled={!confirm || !subject.trim() || !message.trim() || state === "sending"}><Send className="h-4 w-4" />{state === "sending" ? "Sending…" : "Send message"}</Button> : null}
    </div>
  </form>;
}