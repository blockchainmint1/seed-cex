export type P2pErrorAction = "listing" | "profile" | "availability" | "trade" | "desk";

export type P2pErrorDetails = {
  title: string;
  description: string;
  field?: "instructions" | "methods" | "range";
};

const FALLBACKS: Record<P2pErrorAction, string> = {
  listing: "Couldn't save your listing",
  profile: "Couldn't save your trader profile",
  availability: "Couldn't update your online status",
  trade: "That P2P action didn't go through",
  desk: "Couldn't load your P2P desk",
};

/** Pull human-readable validation messages out of server-function error payloads. */
function validationMessages(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((issue) => {
      if (!issue || typeof issue !== "object") return [];
      const message = (issue as { message?: unknown }).message;
      return typeof message === "string" && message.trim() ? [message.trim()] : [];
    });
  } catch {
    return [];
  }
}

function rawMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return "";
}

/**
 * P2P server functions can return Zod's issue array as the Error message. Never
 * show that JSON to a trader: turn known validation failures into next steps and
 * use a plain, action-specific fallback for anything unfamiliar.
 */
export function p2pErrorDetails(error: unknown, action: P2pErrorAction): P2pErrorDetails {
  const raw = rawMessage(error).trim();
  const issues = validationMessages(raw);
  const messages = issues.length ? issues : raw && !raw.startsWith("[") ? [raw] : [];
  const combined = messages.join(" ").toLowerCase();

  if (combined.includes("add payment instructions")) {
    return {
      title: "Add your payment instructions",
      description: "Tell buyers where and how to pay you — for example, your Zelle email and what to put in the memo. These details are only shown to your buyer.",
      field: "instructions",
    };
  }
  if (combined.includes("max must be at least the min")) {
    return {
      title: "Check your trade range",
      description: "The maximum trade amount must be the same as or more than the minimum. Change either amount and save again.",
      field: "range",
    };
  }
  if (combined.includes("array must contain at least 1") || combined.includes("choose at least one payment")) {
    return {
      title: "Choose a payment method",
      description: "Select at least one way buyers can pay you, or add another method in the box below.",
      field: "methods",
    };
  }
  if (combined.includes("handle is taken")) {
    return { title: "That public name is taken", description: "Choose a different handle and save your profile again." };
  }
  if (combined.includes("create your trader profile first")) {
    return { title: "Set up your trader profile first", description: "Save your public trader name on the Trader profile tab, then come back to create your listing." };
  }
  if (combined.includes("ad is no longer available") || combined.includes("isn't available any more")) {
    return { title: "This listing is no longer available", description: "Go back to the P2P marketplace and choose another listing. No trade was opened." };
  }
  if (combined.includes("file is over 8 mb")) {
    return { title: "That file is too large", description: "Choose a photo or PDF smaller than 8 MB and try again." };
  }

  const nextStep = action === "listing" || action === "profile"
    ? "Your entries are still here. Check the current status before trying again."
    : action === "desk"
      ? "Refresh the page to try again."
      : "Check the current status before trying again.";
  return {
    title: FALLBACKS[action],
    description: messages.length
      ? `${messages.join(" ")} ${nextStep}`
      : `${nextStep} If it keeps happening, send a report from the Help page.`,
  };
}
