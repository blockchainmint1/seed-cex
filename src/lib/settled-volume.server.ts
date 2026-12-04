import { createClient } from "@supabase/supabase-js";

/** Dollar value of settled, non-demo trades in the last 24h across all Seeds order books (summed in SQL; audit VL1). */
export async function fetchSettledVolume24h(): Promise<number> {
  const supabase = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false },
  });
  const { data, error } = await supabase.rpc("settled_volume_24h");
  if (error) {
    console.error("[settled-volume] read failed", error);
    return 0;
  }
  const v = Number(data);
  return Number.isFinite(v) && v > 0 ? v : 0;
}
