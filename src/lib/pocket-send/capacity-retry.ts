/** Only the capacity writer's explicit pre-broadcast refusal may keep an unsigned approval.
 * Unknown/network errors may have submitted a payment and must never gain this exception.
 */
export function keepApprovalForCapacityRetry(error: unknown, evidenceSaved: boolean): boolean {
  return !evidenceSaved && error instanceof Error
    && /^Some [A-Z0-9_.:-]+ coins are already committed to another payment\. Nothing was sent\.$/.test(error.message);
}