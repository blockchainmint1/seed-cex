import { isClosedAccount } from "@/lib/close-account/closed-guard.server";
import { apiError, ERR } from "./v1.server";

/** API keys are independent of session expiry, so check their owner on every call. */
export async function closedApiKeyResponse(userId: string, closed = isClosedAccount): Promise<Response | null> {
  try {
    if (!(await closed(userId))) return null;
  } catch {
    // Never treat an unavailable account-state read as permission to trade.
  }
  return apiError(ERR.BAD_API_KEY, "Invalid or disabled API key", 401);
}