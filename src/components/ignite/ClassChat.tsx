import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { MessageCircle, Pin, ShieldCheck } from "lucide-react";
import { useSession } from "@/hooks/use-session";
import { getClassChat, moderateClassChat, postClassChat, setClassChatPrefs, type ChatMessage } from "@/lib/class-chat.functions";
import { CHAT_MAX_LEN, type ChatTelegramPrefs } from "@/lib/class-chat-rules";
import { Link } from "@tanstack/react-router";
import type { PublicClass } from "@/lib/ignite.functions";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

const time = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** Private class chat: the server shows it only to confirmed students of this class and admins. */
export function ClassChat({ cls }: { cls: PublicClass }) {
  const { user } = useSession();
  const qc = useQueryClient();
  const fetchChat = useServerFn(getClassChat);
  const send = useServerFn(postClassChat);
  const moderate = useServerFn(moderateClassChat);
  const savePrefs = useServerFn(setClassChatPrefs);
  const key = ["class-chat", user?.id, cls.id];
  type Full = Extract<Awaited<ReturnType<typeof fetchChat>>, { unchanged: false }>;
  const chat = useQuery({
    queryKey: key,
    queryFn: async (): Promise<Full> => {
      const prev = qc.getQueryData<Full>(key);
      const r = await fetchChat({ data: { classId: cls.id, ...(prev ? { since: prev.version } : {}) } });
      return r.unchanged && prev ? prev : (r as Full);
    },
    enabled: !!user, refetchInterval: (q) => (q.state.status === "error" ? false : 10_000), retry: false,
  });
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const count = chat.data?.messages.length ?? 0;
  useEffect(() => { const el = listRef.current; if (el) el.scrollTop = el.scrollHeight; }, [count]);

  const post = useMutation({
    mutationFn: (body: string) => send({ data: { classId: cls.id, body } }),
    onSuccess: (r) => { if (r.ok) { setText(""); setErr(null); } else setErr(r.error); qc.invalidateQueries({ queryKey: key }); },
    onError: () => setErr("Couldn't send. Try again."),
  });
  const mod = useMutation({
    mutationFn: (v: { action: "remove" | "pin" | "unpin" | "mute" | "unmute" | "admins_only_on" | "admins_only_off"; messageId?: string; userId?: string }) => {
      const note = (window.prompt("Optional reason for the record (leave blank to skip):") ?? "").trim().slice(0, 200);
      return moderate({ data: { classId: cls.id, ...v, ...(note ? { note } : {}) } });
    },
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
    onError: (e) => setErr(e instanceof Error ? e.message : "Couldn't do that."),
  });

  const prefs = useMutation({
    mutationFn: (p: ChatTelegramPrefs) => savePrefs({ data: { classId: cls.id, ...p } }),
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
    onError: () => setErr("Couldn't save your Telegram choices."),
  });

  if (!user || !chat.data) return null;
  const d = chat.data;
  const pinned = d.messages.filter((m) => m.pinned);

  const Row = ({ m }: { m: ChatMessage }) => {
    const muted = !!m.userId && d.mutedIds.includes(m.userId);
    return (
      <li className="space-y-1">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span className="font-semibold text-foreground">{m.name}</span>
          {m.team ? <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 font-semibold text-primary"><ShieldCheck aria-hidden className="size-3" />Seeds team</span> : null}
          {m.pinned ? <Pin aria-label="Pinned" className="size-3" /> : null}
          <span>{time(m.createdAt)}</span>
        </div>
        <p className={`whitespace-pre-wrap break-words rounded-xl px-3 py-2 text-sm ${m.team ? "bg-primary/10" : m.mine ? "bg-muted" : "bg-background border border-border"}`}>{m.body}</p>
        {d.moderator ? (
          <div className="flex flex-wrap gap-3 text-xs">
            <button type="button" className="text-muted-foreground underline-offset-2 hover:underline" onClick={() => mod.mutate({ action: m.pinned ? "unpin" : "pin", messageId: m.id })}>{m.pinned ? "Unpin" : "Pin"}</button>
            <button type="button" className="text-destructive underline-offset-2 hover:underline" onClick={() => { if (confirm("Remove this message for everyone?")) mod.mutate({ action: "remove", messageId: m.id }); }}>Remove</button>
            {m.userId && !m.mine && !m.team ? <button type="button" className="text-muted-foreground underline-offset-2 hover:underline" onClick={() => mod.mutate({ action: muted ? "unmute" : "mute", userId: m.userId! })}>{muted ? `Unmute ${m.name}` : `Mute ${m.name}`}</button> : null}
          </div>
        ) : null}
      </li>
    );
  };

  return (
    <section aria-label="Class chat" className="mt-4 rounded-3xl border border-border bg-card p-6 shadow-glow">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
        <p className="flex min-w-0 items-center gap-2 text-xs font-semibold uppercase tracking-widest text-primary"><MessageCircle aria-hidden className="size-4 shrink-0" />Class chat</p>
        {d.moderator ? (
          <Button size="sm" variant="secondary" disabled={mod.isPending} onClick={() => mod.mutate({ action: d.adminsOnly ? "admins_only_off" : "admins_only_on" })}>
            {d.adminsOnly ? "Open chat to students" : "Announcements only"}
          </Button>
        ) : null}
      </div>
      {d.moderator && d.tgSkippedToday > 0 ? (
        <p className="mt-2 text-xs text-warn">Telegram limit reached today: {d.tgSkippedToday.toLocaleString("en-US")} student-message copies were skipped (still in this chat).</p>
      ) : null}
      {pinned.length ? (
        <ul className="mt-3 space-y-3 rounded-xl border border-primary/30 p-3">{pinned.map((m) => <Row key={`p-${m.id}`} m={m} />)}</ul>
      ) : null}
      <div ref={listRef} className="mt-3 max-h-[28rem] overflow-y-auto pr-1">
        {d.messages.length ? <ul className="space-y-4">{d.messages.map((m) => <Row key={m.id} m={m} />)}</ul>
          : <p className="py-6 text-center text-sm text-muted-foreground">No messages yet. Say hi to your class!</p>}
      </div>
      {d.adminLocked ? <p className="mt-3 text-xs text-muted-foreground">Unlock Admin with your authenticator code to post with the Seeds team badge and moderate.</p> : null}
      {d.canPost ? (
        <form className="mt-4 space-y-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) post.mutate(text); }}>
          <Textarea aria-label="Message your class" placeholder="Message your class…" value={text} maxLength={CHAT_MAX_LEN} rows={2}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (text.trim()) post.mutate(text); } }} />
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
            <p className="min-w-0 text-xs text-muted-foreground">Only your class and the Seeds team can see this. Messages are kept on record, even ones that are removed. The Seeds team will never ask you to send coins or share your recovery phrase.</p>
            <Button type="submit" disabled={post.isPending || !text.trim()}>Send</Button>
          </div>
        </form>
      ) : (
        <p className="mt-4 text-sm text-muted-foreground">{d.muted ? "You've been muted in this chat." : "The chat is in announcements-only mode right now."}</p>
      )}
      <fieldset className="mt-5 rounded-xl border border-border p-4">
        <legend className="px-1 text-sm font-semibold">Also send to my Telegram</legend>
        {d.telegram.connected ? (
          <div className="mt-1 space-y-2 text-sm">
            {([["announcements", "Seeds team announcements"], ["team", "All Seeds team messages"], ["students", "All student messages"]] as const).map(([k, label]) => (
              <label key={k} className="flex items-center gap-2">
                <input type="checkbox" className="size-4 accent-[var(--action)]" checked={d.telegram.prefs[k]} disabled={prefs.isPending}
                  onChange={(e) => prefs.mutate({ ...d.telegram.prefs, [k]: e.target.checked })} />
                {label}
              </label>
            ))}
            <p className="text-xs text-muted-foreground">Telegram only shows you messages. To reply, open the chat here on Seeds. Copies sent to Telegram can’t be taken back, even if a message is removed here.</p>
          </div>
        ) : (
          <p className="mt-1 text-sm text-muted-foreground">Connect Telegram in <Link to="/account" className="font-semibold text-primary underline-offset-4 hover:underline">your account</Link> to get class messages there.</p>
        )}
      </fieldset>
      {err ? <p role="alert" className="mt-2 text-sm text-destructive">{err}</p> : null}
    </section>
  );
}
