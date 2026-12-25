/**
 * SEEDS-010: copy text and report whether the browser really did it. "Copied" is shown only on
 * true. A refused or missing clipboard returns false, so the page can tell the member to select
 * the text themselves instead of leaving an old clipboard in place behind a success message.
 */
export type ClipboardLike = { writeText(text: string): Promise<void> };
export const COPY_FAILED = "Couldn't copy. Select the text and copy it yourself.";

export async function copyText(text: string, clipboard: ClipboardLike | null | undefined = typeof navigator === "undefined" ? null : navigator.clipboard): Promise<boolean> {
  if (!clipboard || typeof clipboard.writeText !== "function") return false;
  try {
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** For callers already written as `try { await …; show success } catch { show failure }`. */
export async function copyOrThrow(text: string): Promise<void> {
  if (!(await copyText(text))) throw new Error(COPY_FAILED);
}
