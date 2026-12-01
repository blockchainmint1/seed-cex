import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { requireStepUp, stepUpSince, type StepUpProof } from "@/lib/step-up/step-up.server";
import { hashPin } from "./hash.server";
import { PIN_EXECUTION_ENABLED, pinProblem } from "./rules";

export async function myPinStatus(userId: string) {
  // Deliberately never select the salt or hash for a browser-facing read.
  const { data, error } = await supabaseAdmin.from("approval_pins").select("revision").eq("user_id", userId).maybeSingle();
  if (error) throw new Error("Couldn't check your PIN. Try again.");
  return { configured: data != null, revision: data?.revision ?? 0, executionEnabled: PIN_EXECUTION_ENABLED };
}

export async function savePin(p: {
  userId: string; claims: unknown; pin: string; revision: number; intent: string | null; proof: StepUpProof; pepper: string;
}) {
  const problem = pinProblem(p.pin);
  if (problem) throw new Error(problem);
  // This confirmation has its OWN purpose; wallet/link/chat proofs cannot enroll a PIN.
  const since = await stepUpSince(p.userId, "approval_pin", { kind: "intent", token: p.intent });
  if (since == null) throw new Error("Open PIN setup again before saving.");
  const state = await myPinStatus(p.userId);
  if (state.revision !== p.revision) throw new Error("Your PIN changed in another window. Refresh and try again.");
  if (p.pepper.length < 64) throw new Error("PIN setup is unavailable right now.");
  // Unconfirmed callers cannot repeatedly invoke the expensive hash.
  await requireStepUp(p.userId, p.claims, "approval_pin", p.proof, since);
  const result = await hashPin(p.pin, p.userId, p.pepper);
  const { data, error } = await supabaseAdmin.rpc("set_approval_pin", {
    _user_id: p.userId, _expected_revision: p.revision, _salt: result.salt, _hash: result.hash, _scheme: result.scheme,
  });
  if (error || data == null) throw new Error("Couldn't save your PIN. Refresh and confirm it's you again.");
  const { emailAccountChange } = await import("@/lib/email/send.server");
  await emailAccountChange(p.userId, "Seeds PIN", [p.revision === 0 ? "Created your Seeds PIN" : "Changed your Seeds PIN", "PIN trade approvals are not enabled yet; Telegram approvals and withdrawal checks are unchanged"],
    "sign out of Honest.Money everywhere and contact support@honest.money.").catch(() => undefined);
  return { configured: true, revision: data, executionEnabled: PIN_EXECUTION_ENABLED };
}