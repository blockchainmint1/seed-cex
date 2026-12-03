import { isClosedAccount } from "./closed-guard.server";

type FnMeta = { name: string; filename: string };
type GuardDeps = {
  verify: (token: string) => Promise<string | null>;
  closed: (userId: string) => Promise<boolean>;
};

/** Only the compiler-identified close action may finish an already-authorised closure. */
export function isCloseRetry(meta: FnMeta): boolean {
  return meta.name === "closeAccountFn" && meta.filename === "src/lib/close-account/close.functions.ts";
}

const dependencies: GuardDeps = {
  verify: async (token) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin.auth.getClaims(token);
    return error ? null : data?.claims.sub ?? null;
  },
  closed: isClosedAccount,
};

/** Public calls without a bearer remain public; supplied sessions must be valid and open. */
export async function guardSessionAccount(meta: FnMeta, authorization: string | undefined, deps: GuardDeps = dependencies): Promise<void> {
  // This action still runs the generated authentication middleware and its own retry gates.
  if (isCloseRetry(meta)) return;
  if (!authorization) return;
  if (!authorization.startsWith("Bearer ")) throw new Error("Unauthorized: Invalid session");
  const token = authorization.slice(7);
  if (!token || token.split(".").length !== 3) throw new Error("Unauthorized: Invalid session");
  const userId = await deps.verify(token);
  if (!userId) throw new Error("Unauthorized: Invalid session");
  if (await deps.closed(userId)) throw new Error("This Seeds account is closed. Sign in again to start a new one.");
}