/** Read/simulate official Solana SPL stablecoins before any pocket key is opened. */
import { sol, solBlockhash, solLamports, solSigStatus } from "@/lib/xchain/send-io.server";
import { readSolStatus } from "@/lib/withdraw/confirm-rules";
import {
  readSolSplTransaction, solAssociatedTokenAddress, solBytes, solSplDestinationProblem, solSplToken,
  SOL_SPL_ACCOUNT_BYTES, SOL_SPL_MAX_FEE_LAMPORTS, SOL_TOKEN_2022_PROGRAM, SOL_TOKEN_PROGRAM, unsignedSolSplTransaction,
  type SolSplSymbol,
} from "./solana-spl";

type TokenInfo = { mint?: string; owner?: string; state?: string; tokenAmount?: { amount?: string; decimals?: number } };
type Account = { owner?: string; data?: { program?: string; parsed?: { type?: string; info?: TokenInfo } } };
type AccountAnswer = { value: Account | null };

async function accountInfo(address: string, commitment: "confirmed" | "finalized"): Promise<Account | null> {
  solBytes(address);
  const r = await sol<AccountAnswer>("getAccountInfo", [address, { encoding: "jsonParsed", commitment }]);
  if (!r || typeof r !== "object" || !("value" in r)) throw new Error("Solana returned an incomplete account answer.");
  return r.value;
}

function tokenAmount(account: Account | null, owner: string, mint: string): bigint {
  if (!account) return 0n;
  const info = account.data?.parsed?.info;
  const amount = info?.tokenAmount;
  if (account.owner !== SOL_TOKEN_PROGRAM || account.data?.program !== "spl-token" || account.data?.parsed?.type !== "account"
    || info?.mint !== mint || info.owner !== owner || info.state !== "initialized"
    || amount?.decimals !== 6 || !amount.amount || !/^\d+$/.test(amount.amount)) throw new Error("Solana returned an unexpected token account. Nothing was sent.");
  return BigInt(amount.amount);
}

/** Display read: only the canonical associated token account, never the native SOL balance. */
export async function solSplBalance(owner: string, symbol: SolSplSymbol): Promise<bigint | null> {
  try {
    const token = solSplToken(symbol);
    if (!token) return null;
    const ata = solAssociatedTokenAddress(owner, token.mint);
    return tokenAmount(await accountInfo(ata, "finalized"), owner, token.mint);
  } catch { return null; }
}

export async function readSolSplSpendable(owner: string, symbol: SolSplSymbol): Promise<{ units: bigint; feeUnits: bigint }> {
  const token = solSplToken(symbol);
  if (!token) throw new Error("Unsupported Solana token");
  const ata = solAssociatedTokenAddress(owner, token.mint);
  const [account, feeUnits] = await Promise.all([accountInfo(ata, "confirmed"), solLamports(owner)]);
  return { units: tokenAmount(account, owner, token.mint), feeUnits };
}

/** A token account or mint is not a wallet owner for this form. */
export async function solSplDestinationAccountProblem(to: string): Promise<string | null> {
  const account = await accountInfo(to, "confirmed");
  if (account?.owner === SOL_TOKEN_PROGRAM || account?.owner === SOL_TOKEN_2022_PROGRAM) return "That's a Solana token account or mint, not a receiving wallet. Enter the wallet's main Solana address.";
  return null;
}

export type SolSplPreparation = { source: string; destination: string; blockhash: string; feeLamports: bigint };

/** Fresh balances, recipient account state, rent, and an unsigned execution test. */
export async function prepareSolSplSend(from: string, to: string, symbol: SolSplSymbol, units: bigint): Promise<SolSplPreparation> {
  const token = solSplToken(symbol);
  if (!token || units <= 0n) throw new Error("Invalid Solana token payment. Nothing was sent.");
  const why = solSplDestinationProblem(to, from);
  if (why) throw new Error(why);
  const destinationProblem = await solSplDestinationAccountProblem(to);
  if (destinationProblem) throw new Error(destinationProblem);
  const source = solAssociatedTokenAddress(from, token.mint), destination = solAssociatedTokenAddress(to, token.mint);
  const [sourceAccount, destinationAccount, lamports, rent, blockhash] = await Promise.all([
    accountInfo(source, "confirmed"), accountInfo(destination, "confirmed"), solLamports(from),
    sol<number>("getMinimumBalanceForRentExemption", [SOL_SPL_ACCOUNT_BYTES, { commitment: "confirmed" }]), solBlockhash(),
  ]);
  const balance = tokenAmount(sourceAccount, from, token.mint);
  if (balance < units) throw new Error(`Your Solana pocket no longer holds that much ${symbol}. Nothing was sent.`);
  if (destinationAccount) tokenAmount(destinationAccount, to, token.mint);
  if (!Number.isSafeInteger(rent) || rent <= 0) throw new Error("Solana's token-account cost couldn't be checked. Nothing was sent.");
  // One signature, plus recipient associated-account rent only when it does not exist yet.
  const feeLamports = BigInt(rent) * (destinationAccount ? 0n : 1n) + 5_000n;
  if (feeLamports > SOL_SPL_MAX_FEE_LAMPORTS) throw new Error("Solana's token-account cost is above Seeds' 0.003 SOL safety limit. Nothing was sent.");
  if (lamports < feeLamports) throw new Error(`This send needs up to ${Number(feeLamports) / 1e9} SOL for the network and recipient token account. Nothing was sent.`);
  const unsigned = unsignedSolSplTransaction({ from, to, symbol, units, recentBlockhash: blockhash });
  const simulation = await sol<{ value?: { err?: unknown; logs?: string[] } }>("simulateTransaction", [unsigned, {
    encoding: "base64", sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed",
  }]);
  if (simulation.value?.err !== null || !Array.isArray(simulation.value?.logs)) throw new Error("Solana refused the test run of this token send. Nothing was sent.");
  return { source, destination, blockhash, feeLamports };
}

export async function solSplTxStatus(txid: string, from: string, to: string, symbol: SolSplSymbol, units: bigint) {
  try {
    // getTransaction has no confirmationStatus field: finality comes from the signature-status read.
    const status = readSolStatus(await solSigStatus(txid));
    if (!status || status.success !== true) return status;
    const tx = await sol<unknown>("getTransaction", [txid, { encoding: "jsonParsed", commitment: "finalized", maxSupportedTransactionVersion: 0 }]);
    return readSolSplTransaction(tx, from, to, symbol, units, true);
  } catch { return null; }
}
