/** Browser-only popup lifecycle; completing it never bypasses the server's security check. */
export const HME_POPUP_TIMEOUT_MS = 10 * 60_000;

type PopupHost = Pick<Window, "location" | "open" | "addEventListener" | "removeEventListener" | "setInterval" | "clearInterval" | "setTimeout" | "clearTimeout">;

export function signInAgainWithHme(refreshSession: () => Promise<void>, host: PopupHost = window): Promise<void> {
  return new Promise((resolve, reject) => {
    const callback = `${host.location.origin}/sso?popup=1`;
    const url = `https://honest.money/sso-login?popup=1&prompt=login&return_to=${encodeURIComponent(callback)}`;
    const popup = host.open(url, "hm-sso", "width=440,height=720");
    if (!popup) {
      reject(new Error("Your browser blocked the sign-in window. Allow pop-ups for Seeds, then try again."));
      return;
    }
    let finished = false;
    let poll: number | undefined;
    let deadline: number | undefined;
    const cleanup = () => {
      host.removeEventListener("message", onMessage);
      if (poll !== undefined) host.clearInterval(poll);
      if (deadline !== undefined) host.clearTimeout(deadline);
    };
    const fail = (message: string) => {
      if (finished) return;
      finished = true;
      cleanup();
      reject(new Error(message));
    };
    const onMessage = (event: MessageEvent) => {
      if (finished || event.origin !== host.location.origin || event.source !== popup || event.data?.type !== "seeds-sso-done") return;
      finished = true;
      cleanup();
      // Catch session-read failures too, rather than leaving the caller disabled forever.
      Promise.resolve().then(refreshSession).then(resolve, reject);
    };
    host.addEventListener("message", onMessage);
    poll = host.setInterval(() => {
      // Some browsers isolate the popup: a missed message still must not strand the button.
      try {
        if (popup.closed) fail("The sign-in window closed without confirming here. Try signing in again, or use one of the other checks below.");
      } catch { /* Cross-origin window access: the deadline remains the fallback. */ }
    }, 500);
    deadline = host.setTimeout(() => fail("The sign-in check timed out. Try again, or use one of the other checks below."), HME_POPUP_TIMEOUT_MS);
  });
}