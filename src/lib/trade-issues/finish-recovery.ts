/** Recovery ordering, independent of database, Telegram and coin sending for regression tests. */
export async function guardIssueAction<T>(steps: {
  claim: () => Promise<boolean>;
  release: () => Promise<void>;
  run: () => Promise<T>;
}): Promise<{ claimed: false } | { claimed: true; result: T }> {
  if (!(await steps.claim())) return { claimed: false };
  try {
    return { claimed: true, result: await steps.run() };
  } finally {
    await steps.release();
  }
}

export async function recoverOrderFinish<A, T>(steps: {
  closePrevious: () => Promise<void>;
  derive: () => Promise<A | null>;
  resume: () => Promise<T | null>;
  cancelDerived: (approval: A) => Promise<void>;
  recordResume: (approval: A) => Promise<void>;
  notify: (approval: A) => Promise<void>;
  advance: (trade: T) => Promise<void>;
}): Promise<"unavailable" | "changed" | "resumed"> {
  // Close the previous finish request before calculating the remaining order cap.
  await steps.closePrevious();
  const approval = await steps.derive();
  if (!approval) return "unavailable";
  let trade: T | null;
  try {
    trade = await steps.resume();
  } catch (error) {
    await steps.cancelDerived(approval);
    throw error;
  }
  if (!trade) {
    await steps.cancelDerived(approval);
    return "changed";
  }
  await steps.recordResume(approval);
  // A delivery failure must never stop an already-authorized payment.
  await steps.notify(approval).catch((error) => console.error("[finish] restart notice failed", error instanceof Error ? error.message : "delivery failed"));
  await steps.advance(trade);
  return "resumed";
}