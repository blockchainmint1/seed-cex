import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

/** Every minute: move open TSD swaps and token swaps forward (bridge payouts, THORChain progress, pool swaps, gas confirmations). */
export const Route = createFileRoute("/api/public/jobs/tsd-routes")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      POST: async ({ request }) => {
        const authFailure = await authenticateCronRequest(request);
        if (authFailure) return authFailure;
        // Seeds AI plan trades first: approved ones start here as ordinary TSD swaps, finished ones are recorded.
        const { advanceAiMoves } = await import("@/lib/ai/execute.server");
        const ai = await advanceAiMoves().catch((e) => { console.error("[ai-exec] job failed", e); return null; });
        const { advanceOpenRoutes } = await import("@/lib/xchain/tsd-route.server");
        const result = await advanceOpenRoutes();
        // Uniswap / PancakeSwap / PulseX token swaps (their TSD Bridge steps are ordinary routes, moved above).
        const { advanceOpenDexSwaps } = await import("@/lib/dex/swap.server");
        const dex = await advanceOpenDexSwaps().catch((e) => { console.error("[dex-swap] job failed", e); return null; });
        // Two-step swaps (pool hop + THORChain/Maya hop under one tap); their hops are moved by the lines above too.
        const { advanceOpenTwoSteps } = await import("@/lib/two-step/two-step.server");
        const twoStep = await advanceOpenTwoSteps().catch((e) => { console.error("[two-step] job failed", e); return null; });
        // Relay swaps (ETH on Ethereum <-> HYPE on HyperEVM).
        const { advanceOpenHypeChains } = await import("@/lib/hype-chain/hype-chain.server");
        await advanceOpenHypeChains().catch((e) => { console.error("[hype-chain] job failed", e); return null; });
        // One-tap TSD -> TXC through wTXC (pool swap step is moved above; this sends to the bridge and watches the payout).
        const { advanceOpenWrappedChains } = await import("@/lib/wrapped-route/chain.server");
        await advanceOpenWrappedChains().catch((e) => { console.error("[wrapped-chain] job failed", e); return null; });
        const { advanceOpenRelaySwaps } = await import("@/lib/relay/relay.server");
        const relay = await advanceOpenRelaySwaps().catch((e) => { console.error("[relay-swap] job failed", e); return null; });
        // Omni token launches (owner-approved creation, confirmation and property id).
        const { advanceOpenTokenLaunches } = await import("@/lib/tokens/launch.server");
        const tokenLaunches = await advanceOpenTokenLaunches().catch((e) => { console.error("[token-launch] job failed", e); return null; });
        // Native-USDC Circle/LI.FI transfers; the execution gate stays closed until review and funded tests.
        const { advanceOpenEvmBridges } = await import("@/lib/evm-bridge/execution.server");
        const evmBridges = await advanceOpenEvmBridges().catch((e) => { console.error("[evm-bridge] job failed", e); return null; });
        return Response.json({ ok: true, ...result, ai, dex, twoStep, relay, tokenLaunches, evmBridges });
      },
    },
  },
});
