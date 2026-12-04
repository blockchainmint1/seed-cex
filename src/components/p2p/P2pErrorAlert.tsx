import { CircleAlert } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import type { P2pErrorDetails } from "@/lib/p2p-errors";

export function P2pErrorAlert({ error, id }: { error: P2pErrorDetails; id?: string }) {
  return (
    <Alert id={id} variant="destructive" className="border-destructive/40 bg-destructive/5">
      <CircleAlert className="h-4 w-4" />
      <AlertTitle className="font-display text-sm font-bold">{error.title}</AlertTitle>
      <AlertDescription className="text-muted-foreground">{error.description}</AlertDescription>
    </Alert>
  );
}
