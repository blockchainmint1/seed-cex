import { newCoinConfirmation, coinConfirmationHash } from "./coin-confirmation";
import { SITE } from "./email/components";

export async function requestCoinConfirmation(email: string): Promise<void> {
  const { sesConfigured } = await import("./email/ses.server");
  if (!sesConfigured()) throw new Error("Confirmation emails aren't available right now. Please try again later.");
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { token, hash } = newCoinConfirmation();
  // Atomic row lock + cooldown: duplicate/concurrent requests cannot send repeatedly.
  const { data: id, error } = await supabaseAdmin.rpc("claim_coin_confirmation", { _email: email, _hash: hash });
  if (error) throw new Error("Couldn't save your request. Please try again.");
  if (!id) return; // Identical public reply for confirmed, unsubscribed and cooldown.
  const { deliver } = await import("./email/send.server");
  try {
    await deliver(email, "coin-confirmation", { confirmationUrl: `${SITE}/api/public/email/coin-confirm?t=${token}` });
  } catch {
    // Keep the claim on an uncertain send. Never retry and risk repeated mail.
    console.error("[coin-confirmation] delivery failed; see email history", id);
    throw new Error("We couldn't send the confirmation. Please try again after 24 hours.");
  }
}

export async function confirmCoinEmail(token: string): Promise<boolean> {
  const hash = coinConfirmationHash(token);
  if (!hash) return false;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin.rpc("confirm_coin_waitlist", { _hash: hash });
  if (error) throw new Error("Couldn't confirm right now. Please try again later.");
  return data === true;
}