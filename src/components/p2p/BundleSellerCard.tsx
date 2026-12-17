import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { BadgeCheck, PackageCheck } from "lucide-react";
import { toast } from "sonner";
import { Link } from "@tanstack/react-router";
import { requestBundleSeller } from "@/lib/p2p-bundle-sellers.functions";
import { BUNDLE_SELLER_STATUS_LABEL, canRequestBundleSeller } from "@/lib/billing/bundles";
import { Card, Note } from "@/components/account/ui";
import { Button } from "@/components/ui/button";
import { P2P_ME_QUERY, type P2pDeskData } from "@/components/p2p/desk";

/** Seller opt-in and team-review status. No bundle order or payment is opened here. */
export function BundleSellerCard({ data }: { data: P2pDeskData }) {
  const qc = useQueryClient();
  const request = useServerFn(requestBundleSeller);
  const apply = useMutation({
    mutationFn: () => request(),
    onSuccess: () => {
      toast.success("Application sent to the Seeds team");
      qc.invalidateQueries({ queryKey: P2P_ME_QUERY });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Couldn't send your application."),
  });
  const seller = data.bundleSeller;
  const status = seller?.status ?? null;

  return (
    <Card
      title="Sell starter bundles"
      desc="Approved P2P sellers can be matched with newcomers who want a ready-made mix of coins. Seeds arranges the purchase; you supply the coins and receive the buyer's payment."
    >
      <div className="flex items-start gap-3">
        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-primary/10 text-primary"><PackageCheck className="h-5 w-5" /></div>
        <div className="min-w-0 flex-1 text-sm text-muted-foreground">
          <p>Approval is only the first step. Before any order is offered, you must still prove that your trading pocket can deliver <b className="text-foreground">every coin on its named network</b>. Exact amounts, payment details and delivery steps will be shown before a buyer pays.</p>
        </div>
      </div>

      {!data.profile ? (
        <p className="mt-4 text-sm text-muted-foreground">Create your <Link to="/account/p2p" className="font-semibold text-primary underline-offset-4 hover:underline">trader profile</Link> first, then apply here.</p>
      ) : (
        <div className="mt-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <BadgeCheck className={`h-4 w-4 ${status === "approved" ? "text-primary" : "text-muted-foreground"}`} />
            <span className="font-semibold text-foreground">{status ? BUNDLE_SELLER_STATUS_LABEL[status] : "Not applied"}</span>
            {seller?.reviewedAt ? <span className="text-xs text-muted-foreground">Reviewed {new Date(seller.reviewedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</span> : null}
          </div>
          {status === "requested" ? <Note>Your application is with the Seeds team. You have not been matched with a bundle order.</Note> : null}
          {status === "approved" ? <Note tone="ok">You're approved for seller matching. Bundle orders are not open yet, and approval does not guarantee an order. Every coin and network will be checked again first.</Note> : null}
          {status === "paused" ? <Note tone="warn">Your bundle seller approval is paused. You can apply again for the team to review.</Note> : null}
          {status === "declined" ? <Note tone="warn">This application was not approved. You can apply again after addressing the team's note.</Note> : null}
          {seller?.adminNote && status !== "approved" ? <p className="text-sm text-muted-foreground"><b className="text-foreground">Team note:</b> {seller.adminNote}</p> : null}
          {canRequestBundleSeller(status) ? (
            <Button onClick={() => apply.mutate()} disabled={apply.isPending}>
              {apply.isPending ? "Sending…" : status ? "Apply again" : "Apply to sell bundles"}
            </Button>
          ) : null}
        </div>
      )}
      <p className="mt-4 text-xs text-muted-foreground">Bundle buying is still being built. Applying does not create a listing, reserve coins or authorize a payment.</p>
    </Card>
  );
}
