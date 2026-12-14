import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { capacityAddress, capacityAsset, capacityKey, type CapacityItem, type CapacityOwner, type ObservedCapacityItem } from "./capacity";

const clean = (message: string) => message.replace(/^.*?ERROR:\s*/i, "").trim();

/**
 * Begin every asset observation before reading any balance. The session prevents a
 * final release from making a stale pre-send balance look newly spendable.
 */
export async function observeAssetCapacity(userId: string, items: CapacityItem[]) {
  const positive = items.filter((item) => item.amount > 0);
  for (const item of items) if (!Number.isFinite(item.amount) || item.amount < 0) throw new Error("Invalid payment capacity. Nothing was sent.");
  const groups = new Map<string, { asset: string; address: string; token: string; readBalance: () => Promise<number | null> }>();
  for (const item of positive) {
    const asset = capacityAsset(item.asset), address = capacityAddress(item.address), key = capacityKey(asset, address);
    if (!groups.has(key)) groups.set(key, { asset, address, token: crypto.randomUUID(), readBalance: item.readBalance });
  }
  const sessions = [...groups.values()];
  const begun: typeof sessions = [];
  try {
    for (const session of sessions) {
      const { data, error } = await supabaseAdmin.rpc("begin_asset_capacity", {
        _user_id: userId, _asset: session.asset, _source_address: session.address, _token: session.token, _ttl_seconds: 30,
      });
      if (error || data !== true) throw new Error("Another payment is checking these coins. Try again in a few seconds; nothing was sent.");
      begun.push(session);
    }
    const balances = new Map<string, number>();
    for (const session of sessions) {
      const balance = await session.readBalance();
      if (balance === null || !Number.isFinite(balance) || balance < 0) throw new Error(`Could not read the ${session.asset} balance. Nothing was sent.`);
      balances.set(capacityKey(session.asset, session.address), balance);
    }
    return positive.map((item): ObservedCapacityItem => {
      const asset = capacityAsset(item.asset), address = capacityAddress(item.address), key = capacityKey(asset, address);
      const session = groups.get(key)!;
      return {
        phase: item.phase, asset, source_address: address, amount: item.amount.toString(),
        observed_balance: balances.get(key)!.toString(), session: session.token, ...(item.replace ? { replace: true } : {}),
      };
    });
  } catch (error) {
    await Promise.all(begun.map((session) => supabaseAdmin.rpc("abort_asset_capacity", {
      _user_id: userId, _asset: session.asset, _source_address: session.address, _token: session.token,
    }).then(() => undefined, () => undefined)));
    throw error;
  }
}

export async function abortObservedCapacity(userId: string, observed: ObservedCapacityItem[]) {
  await Promise.all(observed.map((item) => supabaseAdmin.rpc("abort_asset_capacity", {
    _user_id: userId, _asset: item.asset, _source_address: item.source_address, _token: item.session,
  }).then(() => undefined, () => undefined)));
}

export async function acquireAssetCapacity(userId: string, owner: CapacityOwner, items: CapacityItem[]) {
  const observed = await observeAssetCapacity(userId, items);
  if (!observed.length) return;
  const { error } = await supabaseAdmin.rpc("acquire_asset_capacity", {
    _user_id: userId, _owner_kind: owner.kind, _owner_id: owner.id, _holds: observed,
  });
  if (error) {
    await abortObservedCapacity(userId, observed);
    throw new Error(clean(error.message));
  }
}

export async function acquireEscrowAssetCapacity(userId: string, escrowId: string, claimedAt: string, items: CapacityItem[]) {
  const observed = await observeAssetCapacity(userId, items);
  if (!observed.length) return;
  // Installed with the reviewed QA-0121 migration; generated function types update then.
  const { error } = await supabaseAdmin.rpc("acquire_escrow_capacity" as never, {
    _user_id: userId, _escrow: escrowId, _claim: claimedAt, _holds: observed,
  } as never);
  if (error) {
    await abortObservedCapacity(userId, observed);
    throw new Error(clean(error.message));
  }
}

export async function releaseAssetCapacity(owner: CapacityOwner, reason: string, phase?: string) {
  const { error } = await supabaseAdmin.rpc("release_asset_capacity", {
    _owner_kind: owner.kind, _owner_id: owner.id, _reason: reason, ...(phase ? { _phase: phase } : {}),
  });
  if (error) throw new Error(`Could not reconcile the payment's coin reservation: ${clean(error.message)}`);
}

export async function loadAssetCapacityHolds(userId: string) {
  const { data, error } = await supabaseAdmin.from("asset_capacity_holds")
    .select("id,user_id,owner_kind,owner_id,phase,asset,source_address,amount,released_at")
    .eq("user_id", userId).is("released_at", null).limit(1001);
  if (error) throw new Error("Could not check coins reserved for other payments. Nothing was sent.");
  if ((data?.length ?? 0) > 1000) throw new Error("Too many unresolved coin reservations to check safely. The team must reconcile them first.");
  return data ?? [];
}
