// Audit CA1: a closed account keeps a valid sign-in token for up to an hour; refuse it where it could
// put a key back or start a deal. Fails closed when the check can't be read.
import { supabaseAdmin } from "@/integrations/supabase/client.server";

export async function isClosedAccount(userId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin.from("profiles").select("closed_at").eq("id", userId).maybeSingle();
  if (error) return true;
  return !!data?.closed_at;
}

export async function refuseClosedAccount(userId: string): Promise<void> {
  if (await isClosedAccount(userId)) throw new Error("This Seeds account is closed. Sign in again to start a new one.");
}
