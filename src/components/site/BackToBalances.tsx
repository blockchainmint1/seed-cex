import { Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useSession } from "@/hooks/use-session";

/** "← Back to balances" for signed-in members, so they don't need the browser's back button (QA 5ffccd91). */
export function BackToBalances() {
  const { user } = useSession();
  if (!user) return null;
  return (
    <Link to="/account/balances" className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
      <ArrowLeft className="h-4 w-4" /> Back to balances
    </Link>
  );
}
