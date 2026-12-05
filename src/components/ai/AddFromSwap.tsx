import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { searchDexCoins } from "@/lib/dex/dex.functions";
import { addAiSwapCoin } from "@/lib/ai/ai.functions";
import { inputCls } from "./ui";

const NET_LABEL: Record<string, string> = { ethereum: "Ethereum", base: "Base", bsc: "BNB Chain", pulsechain: "PulseChain" };

/** Search Swap's coins and add one to the plan builder (priced from its deepest pool; plan-and-test only). */
export function AddFromSwap({ signedIn, onAdded }: { signedIn: boolean; onAdded: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const qc = useQueryClient();
  const search = useServerFn(searchDexCoins);
  const add = useServerFn(addAiSwapCoin);
  const found = useQuery({ queryKey: ["ai-add-search", term], queryFn: () => search({ data: { q: term } }), enabled: term.length >= 2, staleTime: 60_000 });
  const adding = useMutation({
    mutationFn: (c: { network: "ethereum" | "base" | "bsc" | "pulsechain"; address: string; symbol: string; name: string }) => add({ data: c }),
    onSuccess: async (r, c) => {
      if (!r.ok) { setMsg(r.error); return; }
      setMsg(`${c.symbol} added. Seeds can't buy it for you yet — plan and test only.`);
      await qc.invalidateQueries({ queryKey: ["ai-coins"] });
      onAdded(r.id);
    },
    onError: () => setMsg("Couldn't add that coin. Try again."),
  });

  if (!open) return <button type="button" className="mt-2 text-xs font-medium text-primary underline-offset-2 hover:underline" onClick={() => setOpen(true)}>+ Add a coin from Swap</button>;
  if (!signedIn) return <p className="mt-2 text-xs text-muted-foreground">Sign in to add a coin from Swap.</p>;
  const rows = (found.data ?? []).filter((r) => r.address && /^0x[0-9a-fA-F]{40}$/.test(r.address)).slice(0, 8);
  return (
    <div className="mt-2 rounded-lg border border-border p-2">
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setMsg(null); setTerm(q.trim()); }}>
        <input aria-label="Search Swap coins" className={inputCls} placeholder="Name, symbol or contract address" value={q} onChange={(e) => setQ(e.target.value)} />
        <button type="submit" className="shrink-0 rounded-md bg-action px-3 text-xs font-semibold text-action-foreground">Search</button>
      </form>
      <p className="mt-1.5 text-xs text-muted-foreground">Needs a pool with at least $25,000 in it and 30 days of price history.</p>
      {found.isFetching ? <p className="mt-2 text-xs text-muted-foreground">Searching…</p> : null}
      {term.length >= 2 && !found.isFetching && !rows.length ? <p className="mt-2 text-xs text-muted-foreground">No coins found.</p> : null}
      <ul className="mt-2 space-y-1">
        {rows.map((r) => (
          <li key={`${r.network}-${r.address}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 text-sm">
            <span className="min-w-0 truncate"><b>{r.symbol}</b> <span className="text-muted-foreground">{r.name} · {NET_LABEL[r.network] ?? r.network}</span></span>
            <button type="button" disabled={adding.isPending} className="shrink-0 rounded-md border border-border px-2 py-0.5 text-xs disabled:opacity-50"
              onClick={() => { setMsg(null); adding.mutate({ network: r.network, address: r.address, symbol: r.symbol, name: r.name }); }}>
              {adding.isPending && adding.variables?.address === r.address ? "Adding…" : "Add"}
            </button>
          </li>
        ))}
      </ul>
      {msg ? <p className="mt-2 text-xs" role="status">{msg}</p> : null}
    </div>
  );
}
