import { useEffect, useState } from "react";
import { copyOrThrow } from "@/lib/clipboard";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Check, Copy, Search, Mail, MessageCircle } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { getAdminMemberAddresses } from "@/lib/admin-members.functions";
import { Loading } from "@/components/admin/ui";
import { Button } from "@/components/ui/button";
import { MemberContactComposer } from "@/components/admin/MemberContactComposer";

/** Every receive address of one member's trading pocket, each with a copy button. */
export function MemberAddressesDialog({ member, onClose }: { member: { userId: string; name: string } | null; onClose: () => void }) {
  const fetchAddrs = useServerFn(getAdminMemberAddresses);
  const [filter, setFilter] = useState("");
  const [channel, setChannel] = useState<"email" | "telegram" | null>(null);
  const [idCopied, setIdCopied] = useState(false);
  useEffect(() => { setFilter(""); setChannel(null); setIdCopied(false); }, [member?.userId]);
  const q = useQuery({
    queryKey: ["admin-member-addresses", member?.userId],
    queryFn: () => {
      if (!member) throw new Error("Pick a member.");
      return fetchAddrs({ data: { userId: member.userId } });
    },
    enabled: Boolean(member),
    retry: false,
  });
  const d = q.data;
  const term = filter.trim().toLowerCase();
  const addresses = d?.link?.addresses.filter((a) => [a.pocket, a.name, ...a.covers, a.pocket === "EVM" ? "ZCU ZeroChill Base" : "", a.address].join(" ").toLowerCase().includes(term)) ?? [];
  return (
    <Dialog open={Boolean(member)} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="flex max-h-[85dvh] w-[calc(100%_-_2rem)] max-w-2xl flex-col gap-0 overflow-hidden p-0">
        <DialogHeader className="shrink-0 border-b border-border p-5 pr-12 text-left">
          <DialogTitle className="break-words">{member?.name ?? ""}</DialogTitle>
          <DialogDescription>
            {channel ? "Message from the Seeds team" : "Member details & trading pocket"}
          </DialogDescription>
          <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
            <code className="min-w-0 break-all">{member?.userId}</code>
            <Button type="button" variant="ghost" size="icon" className="h-7 w-7 shrink-0" aria-label="Copy member ID" title="Copy member ID" onClick={async () => {
              if (!member) return;
              try { await copyOrThrow(member.userId); setIdCopied(true); } catch { setIdCopied(false); }
            }}>{idCopied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}</Button>
          </div>
        </DialogHeader>
        <div className="min-h-0 overflow-y-auto p-5">
        {q.isPending ? <Loading /> : q.isError || !d ? (
          <p role="alert" className="text-sm text-destructive">{q.error instanceof Error ? q.error.message : "Couldn't load addresses."}</p>
        ) : channel ? (
          <MemberContactComposer key={`${d.userId}:${channel}`} userId={d.userId} name={d.displayName} channel={channel} contact={d.contact} onCancel={() => setChannel(null)} />
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="outline" size="sm" disabled={!d.contact.email} onClick={() => setChannel("email")}><Mail className="h-4 w-4" />Email</Button>
              <Button type="button" variant="outline" size="sm" disabled={!d.contact.telegram} onClick={() => setChannel("telegram")}><MessageCircle className="h-4 w-4" />Telegram</Button>
            </div>
            <p className="break-all text-xs text-muted-foreground">{d.contact.email ?? "No confirmed email"}{" · "}{d.contact.telegram ? "Telegram connected" : "Telegram not connected"}</p>
            {d.link ? (
              <>
                <p className="text-xs text-muted-foreground">
                  Linked {new Date(d.link.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
                  {" · "}{d.link.mode === "access" ? "Instant trades" : "Approve in HME Wallet · swaps unavailable"}
                  {d.link.vaultName ? ` · ${d.link.vaultName}` : ""}
                </p>
                <p className="text-xs text-muted-foreground">TSD and other TEXITcoin-network coins use the TXC address.</p>
                <div className="relative"><Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                  <input aria-label="Find a pocket address" placeholder="Find a coin, network or address" value={filter} onChange={(e) => setFilter(e.target.value)} className="w-full rounded-md border border-input bg-background py-2 pr-3 pl-9 text-sm" />
                </div>
                <ul className="divide-y divide-border rounded-md border border-border">
                  {addresses.map((a) => (
                    <AddressRow key={a.pocket} label={a.pocket} sub={`${a.name} · ${a.covers.join(", ")}${a.pocket === "EVM" ? " · ZCU on ZeroChill; ETH on Base" : ""}`} address={a.address} />
                  ))}
                </ul>
                {!addresses.length ? <p className="text-sm text-muted-foreground">No addresses match.</p> : null}
              </>
            ) : (
              <p className="text-sm text-muted-foreground">No trading pocket linked, so Seeds has no live receive address for this member.</p>
            )}
            {d.legacy.length ? (
              <div className="space-y-2">
                <p className="font-mono text-[11px] text-muted-foreground">Old wallet record (before HME linking) — only use if the member confirms it:</p>
                <ul className="divide-y divide-border rounded-md border border-border">
                  {d.legacy.map((a) => <AddressRow key={a.coin} label={a.coin} sub="old wallet" address={a.address} />)}
                </ul>
              </div>
            ) : null}
          </div>
        )}
        </div>
        <div className="flex shrink-0 justify-end border-t border-border px-5 py-3"><Button type="button" variant="outline" onClick={onClose}>Close</Button></div>
      </DialogContent>
    </Dialog>
  );
}

function AddressRow({ label, sub, address }: { label: string; sub: string; address: string }) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  return (
    <li className="flex items-start gap-3 px-3 py-3">
      <div className="min-w-0 flex-1 space-y-1">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <div className="font-display text-sm font-bold">{label}</div>
        <div className="break-words text-[11px] text-muted-foreground">{sub}</div>
      </div>
      <code className="block font-mono text-[11px] break-all">{address}</code>
      {copyError ? <p role="alert" className="text-xs text-destructive">Couldn't copy. Select the address to copy it.</p> : null}
      </div>
      <Button type="button" variant="ghost" size="icon" aria-label={`Copy ${label} address`} title={`Copy ${label} address`}
        onClick={async () => { try { await copyOrThrow(address); setCopied(true); setCopyError(false); setTimeout(() => setCopied(false), 1500); } catch { setCopyError(true); } }}
        className="h-8 w-8 shrink-0 text-muted-foreground">
        {copied ? <Check className="h-3.5 w-3.5 text-primary" /> : <Copy className="h-3.5 w-3.5" />}
      </Button>
    </li>
  );
}

