import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { pilotTesterAccess } from "@/lib/admin-guard";
import { advanceTokenLaunch, cancelTokenLaunch, requestTokenLaunch, tokenStudioContext } from "./launch.server";
import { TOKEN_LAUNCH_CLOSED, tokenLaunchOpenTo } from "./launch-rules";

const LaunchInput = z.object({
  kind: z.enum(["fixed", "managed"]),
  name: z.string().max(100), category: z.string().max(100), subcategory: z.string().max(100),
  url: z.string().max(300), notes: z.string().max(500), iconUrl: z.string().max(300),
  divisible: z.boolean(), initialSupply: z.string().max(40),
}).strict();

export const getTokenStudio = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => tokenStudioContext(context.userId, await pilotTesterAccess(context)));

export const createTokenLaunch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => LaunchInput.parse(input))
  .handler(async ({ data, context }) => requestTokenLaunch(context.userId, await pilotTesterAccess(context), data));

export const advanceMyTokenLaunch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).strict().parse(input))
  .handler(async ({ data, context }) => {
    await advanceTokenLaunch(data.id, context.userId);
    return tokenStudioContext(context.userId, await pilotTesterAccess(context));
  });

export const cancelMyTokenLaunch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).strict().parse(input))
  .handler(async ({ data, context }) => {
    await cancelTokenLaunch(context.userId, data.id);
    return tokenStudioContext(context.userId, await pilotTesterAccess(context));
  });

function imageKind(bytes: Uint8Array, declared: string): "png" | "jpg" | "webp" | null {
  if (declared === "image/png" && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "png";
  if (declared === "image/jpeg" && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
  if (declared === "image/webp" && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") return "webp";
  return null;
}

export const uploadTokenIcon = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => {
    if (!(input instanceof FormData)) throw new Error("Choose an image to upload.");
    const file = input.get("file");
    if (!(file instanceof File)) throw new Error("Choose an image to upload.");
    return { file };
  })
  .handler(async ({ data, context }) => {
    if (!tokenLaunchOpenTo(await pilotTesterAccess(context))) throw new Error(TOKEN_LAUNCH_CLOSED);
    if (data.file.size <= 0 || data.file.size > 1_000_000) throw new Error("Choose an image smaller than 1 MB.");
    const bytes = new Uint8Array(await data.file.arrayBuffer());
    const kind = imageKind(bytes, data.file.type);
    if (!kind) throw new Error("Use a real PNG, JPEG or WebP image.");
    const path = `${crypto.randomUUID()}.${kind}`;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.storage.from("token-icons").upload(path, bytes, { contentType: data.file.type, upsert: false });
    if (error) throw new Error("Could not save that icon. Please try again.");
    const origin = new URL(getRequest().url).origin;
    return { url: `${origin}/api/public/token-icon/${path}` };
  });
