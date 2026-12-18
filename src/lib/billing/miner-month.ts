import { qualifiesForMinerGift, type MinerMonthStatus } from "./miner-gift";

/** Only the explicit Start action calls this; a read or failed eligibility check never grants access. */
export async function activateMinerMonth(status: MinerMonthStatus, deps: {
  total: () => Promise<number | null>;
  claim: () => Promise<string>;
}): Promise<{ ok: boolean; message: string }> {
  if (status === "used") return { ok: false, message: "You already received your complimentary miner month. It is available once per member." };
  if (status === "no_hme") return { ok: false, message: "This gift needs an Honest.Money membership so we can verify your mining." };
  if (status === "unavailable") return { ok: false, message: "We couldn't check your gift. Nothing was started. Try again later." };
  const total = await deps.total();
  if (total === null) return { ok: false, message: "Honest.Money couldn't verify your mining right now. Nothing was started. Try again later." };
  if (!qualifiesForMinerGift(total)) return { ok: false, message: "This gift requires at least 100 MH/s across your Honest.Money chains. Nothing was started." };
  const code = await deps.claim();
  if (code === "ok") return { ok: true, message: "Your complimentary Pro month has started. Nothing was charged; any existing plan time is preserved." };
  if (code === "already_used") return { ok: false, message: "Your complimentary miner month was already started. No extra month was added." };
  return { ok: false, message: "We couldn't start your month. Try again later." };
}