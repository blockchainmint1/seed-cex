import { Fragment, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { MessageCircle, Pin, ShieldCheck } from "lucide-react";
import { useSession } from "@/hooks/use-session";
import { getClassChat, moderateClassChat, postClassChat, setClassChatPrefs, pingClassChatTyping, type ChatMessage } from "@/lib/class-chat.functions";
import { CHAT_MAX_LEN, chatDay, chatDayStarts, type ChatTelegramPrefs } from "@/lib/class-chat-rules";
import { Link } from "@tanstack/react-router";
import type { PublicClass } from "@/lib/ignite.functions";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

const time = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function ChatDate({ day }: { day: string }) {
  return (
    <li role="separator" aria-label={`Messages from ${day}`} className="flex items-center gap-3 px-3 py-2">
      <span aria-hidden className="h-px flex-1 bg-border" />
      <time dateTime={day} className="shrink-0 font-mono text-[11px] font-semibold tracking-wide text-muted-foreground">{day}</time>
      <span aria-hidden className="h-px flex-1 bg-border" />
    </li>
  );
}

/** Private class chat: the server shows it only to confirmed students of this class and admins. */
export function ClassChat({ cls }: { cls: PublicClass }) {
  const { user } = useSession();
  const qc = useQueryClient();
  const fetchChat = useServerFn(getClassChat);
  const send = useServerFn(postClassChat);
  const moderate = useServerFn(moderateClassChat);
  const savePrefs = useServerFn(setClassChatPrefs);
  const ping = useServerFn(pingClassChatTyping);
  const lastPing = useRef(0);
  const typed = () => { const n = Date.now(); if (n - lastPing.current > 3000) { lastPing.current = n; ping({ data: { classId: cls.id } }).catch(() => {}); } };
  const key = ["class-chat", user?.id, cls.id];
  type Full = Extract<Awaited<ReturnType<typeof fetchChat>>, { unchanged: false }>;
  const chat = useQuery({
    queryKey: key,
    queryFn: async (): Promise<Full> => {
      const prev = qc.getQueryData<Full>(key);
      const r = await fetchChat({ data: { classId: cls.id, ...(prev ? { since: prev.version } : {}) } });
      return r.unchanged && prev ? prev : (r as Full);
    },
    enabled: !!user, refetchInterval: (q) => (q.state.status === "error" ? false : 5_000), retry: false,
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

  const people = Array.from(new Map(d.messages.map((m) => [m.name, m.team])).entries());
  const short = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

  const Row = ({ m }: { m: ChatMessage }) => {
    const muted = !!m.userId && d.mutedIds.includes(m.userId);
    return (
      <li className={`group px-3 py-1 text-sm leading-relaxed hover:bg-muted/40 ${m.team ? "bg-primary/5" : ""}`}>
        <span className="mr-2 font-mono text-xs text-muted-foreground" title={time(m.createdAt)}>[{short(m.createdAt)}]</span>
        {m.pinned ? <Pin aria-label="Pinned" className="mr-1 inline size-3 text-primary" /> : null}
        <span className={`font-bold ${m.team ? "text-primary" : m.mine ? "text-action" : "text-foreground"}`}>
          {m.team ? <ShieldCheck aria-label="Seeds team" className="mr-0.5 inline size-3.5 align-[-2px]" /> : null}{m.name}:
        </span>{" "}
        <span className="whitespace-pre-wrap break-words">{m.body}</span>
        {d.moderator ? (
          <span className="ml-2 inline-flex gap-2 text-[11px] text-muted-foreground">
            <button type="button" className="underline-offset-2 hover:underline" onClick={() => mod.mutate({ action: m.pinned ? "unpin" : "pin", messageId: m.id })}>{m.pinned ? "unpin" : "pin"}</button>
            <button type="button" className="text-destructive underline-offset-2 hover:underline" onClick={() => { if (confirm("Remove this message for everyone?")) mod.mutate({ action: "remove", messageId: m.id }); }}>remove</button>
            {m.userId && !m.mine && !m.team ? <button type="button" className="underline-offset-2 hover:underline" onClick={() => mod.mutate({ action: muted ? "unmute" : "mute", userId: m.userId! })}>{muted ? "unmute" : "mute"}</button> : null}
          </span>
        ) : null}
      </li>
    );
  };

  return (
    <section aria-label="Class chat" className="overflow-hidden rounded-2xl border-2 border-primary/40 bg-card shadow-glow">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b border-border bg-primary/10 px-4 py-2">
        <p className="flex min-w-0 items-center gap-2 text-sm font-bold text-primary"><MessageCircle aria-hidden className="size-4 shrink-0" /><span className="truncate">{cls.name} — Class chat</span></p>
        {d.moderator ? (
          <Button size="sm" variant="secondary" disabled={mod.isPending} onClick={() => mod.mutate({ action: d.adminsOnly ? "admins_only_off" : "admins_only_on" })}>
            {d.adminsOnly ? "Open chat to students" : "Announcements only"}
          </Button>
        ) : null}
      </div>
      {d.moderator && d.tgSkippedToday > 0 ? (
        <p className="border-b border-border px-4 py-1 text-xs text-warn">Telegram limit reached today: {d.tgSkippedToday.toLocaleString("en-US")} student-message copies were skipped (still in this chat).</p>
      ) : null}
      <div className="grid lg:grid-cols-[minmax(0,1fr)_16rem]">
        <div className="min-w-0 border-border lg:border-r">
          {pinned.length ? (
            <ul className="border-b border-primary/30 bg-primary/5 py-1">{pinned.map((m) => <Row key={`p-${m.id}`} m={m} />)}</ul>
          ) : null}
          <div ref={listRef} className="h-[32rem] overflow-y-auto bg-background py-2">
            {d.messages.length ? (
              <ul>{d.messages.map((m, i) => (
                <Fragment key={m.id}>
                  {chatDayStarts(m.createdAt, d.messages[i - 1]?.createdAt) ? <ChatDate day={chatDay(m.createdAt)} /> : null}
                  <Row m={m} />
                </Fragment>
              ))}</ul>
            ) : <p className="py-6 text-center text-sm text-muted-foreground">No messages yet. Say hi to your class!</p>}
          </div>
          <p aria-live="polite" className="h-6 border-t border-border bg-background px-3 text-xs leading-6 italic text-muted-foreground">
            {d.typing.length ? `${d.typing.slice(0, 3).join(", ")}${d.typing.length > 3 ? " and others" : ""} ${d.typing.length === 1 ? "is" : "are"} typing…` : ""}
          </p>
          <div className="border-t border-border p-3">
            {d.adminLocked ? <p className="mb-2 text-xs text-muted-foreground">Unlock Admin with your authenticator code to post with the Seeds team badge and moderate.</p> : null}
            {d.canPost ? (
              <form className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) post.mutate(text); }}>
                <Textarea aria-label="Message your class" placeholder="Type a message and press Enter…" value={text} maxLength={CHAT_MAX_LEN} rows={1}
                  className="min-h-10 resize-none"
                  onChange={(e) => { setText(e.target.value); if (e.target.value.trim()) typed(); }}
                  onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (text.trim()) post.mutate(text); } }} />
                <Button type="submit" disabled={post.isPending || !text.trim()}>Send</Button>
              </form>
            ) : (
              <p className="text-sm text-muted-foreground">{d.muted ? "You've been muted in this chat." : "The chat is in announcements-only mode right now."}</p>
            )}
            <p className="mt-2 text-xs text-muted-foreground">Only your class and the Seeds team can see this. Messages are kept on record, even ones that are removed. The Seeds team will never ask you to send coins or share your recovery phrase.</p>
            {err ? <p role="alert" className="mt-2 text-sm text-destructive">{err}</p> : null}
          </div>
        </div>
        <aside className="border-t border-border lg:border-t-0">
          <div className="border-b border-border px-4 py-2 text-xs font-bold uppercase tracking-widest text-muted-foreground">In the chat ({people.length})</div>
          <ul className="max-h-60 overflow-y-auto px-4 py-2 text-sm lg:max-h-[22rem]">
            {people.map(([name, team]) => (
              <li key={name} className="flex min-w-0 items-center gap-2 py-0.5">
                <span aria-hidden className={`size-2 shrink-0 rounded-full ${team ? "bg-primary" : "bg-action"}`} />
                <span className="truncate">{name}</span>
                {team ? <ShieldCheck aria-label="Seeds team" className="size-3.5 shrink-0 text-primary" /> : null}
              </li>
            ))}
          </ul>
          <fieldset className="border-t border-border px-4 py-3">
            <legend className="sr-only">Also send to my Telegram</legend>
            <p className="text-xs font-bold uppercase tracking-widest text-muted-foreground">Also send to my Telegram</p>
            {d.telegram.connected ? (
              <div className="mt-2 space-y-2 text-sm">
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
              <p className="mt-2 text-sm text-muted-foreground">Connect Telegram in <Link to="/account" className="font-semibold text-primary underline-offset-4 hover:underline">your account</Link> to get class messages there.</p>
            )}
          </fieldset>
        </aside>
      </div>
    </section>
  );
}
