import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { listMyWrapOrders } from "@/lib/wrap.functions";
import { WRAP_STATUS_LABELS } from "@/lib/wrap-config";
import { fmtAmount, truncateMiddle } from "@/lib/format";

/** Retired desk: history only. Never advertise a deposit or offer another wrap. */
export function WrapDesk() {
  const fetchOrders = useServerFn(listMyWrapOrders);
  const orders = useQuery({ queryKey: ["wrap-orders"], queryFn: () => fetchOrders() });
  return (
    <section id="wrap-desk" className="rounded-sm border border-border bg-surface">
      <header className="border-b border-border px-5 py-3">
        <h2 className="font-display text-sm font-bold text-foreground">Retired wrap desk</h2>
      </header>
      <div className="space-y-4 p-5">
        <p className="text-sm text-muted-foreground">
          The TEXITcoin Bitcoin, Ether and Litecoin wraps are retired. No new wrap, unwrap or deposit is available here. Native coins stay on their own networks.
        </p>
        <h3 className="text-sm font-semibold text-foreground">Your historical wrap orders</h3>
        {orders.isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : orders.isError ? (
          <p className="text-sm text-destructive">Could not read your wrap history.</p>
        ) : !orders.data?.length ? <p className="text-sm text-muted-foreground">No wrap orders.</p> : (
          <ul className="space-y-3">
            {orders.data.map((o) => (
              <li key={o.id} className="rounded-sm border border-border px-4 py-3 text-sm">
                <p className="text-foreground">{o.direction === "wrap" ? `${o.base_symbol} → ${o.wrapped_symbol}` : `${o.wrapped_symbol} → ${o.base_symbol}`} · {fmtAmount(Number(o.amount_expected ?? 0))}</p>
                <p className="text-muted-foreground">{WRAP_STATUS_LABELS[o.status]}</p>
                {o.deposit_txid && <p className="text-muted-foreground">Deposit: {truncateMiddle(o.deposit_txid, 16)}</p>}
                {o.delivery_txid && <p className="text-muted-foreground">Delivery: {truncateMiddle(o.delivery_txid, 16)}</p>}
                {o.error && <p className="text-destructive">{o.error}</p>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
