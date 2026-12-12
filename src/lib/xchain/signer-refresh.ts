/** Refresh durable signer ownership immediately before each signature, never after it. */
export async function signWithCurrentSigner<T>(
  refresh: (() => Promise<void>) | undefined,
  sign: () => T,
): Promise<T> {
  await refresh?.();
  return sign();
}
