import { createFileRoute } from "@tanstack/react-router";
import shareCard from "@/assets/share/seeds-share.jpg.asset.json";
import homeCss from "@/styles/home-s36.css?url";
import { IgnitePromo } from "@/components/ignite/IgnitePromo";
import { StudioHome } from "@/components/home/StudioHome";
import { liveAdsQuery } from "@/components/ads/live-ads";

const HOME_TITLE = "Seeds — Trade Crypto. Keep Your Keys.";
const HOME_DESCRIPTION =
  "Trade on a live order book and settle straight from your own wallet. Seeds is the non-custodial crypto exchange: trades settle wallet to wallet, and your coins stay yours.";
/** Branded 1200x630 share card; link previews need an absolute address. */
const HOME_SHARE_IMAGE = `https://seeds.honest.money${shareCard.url}`;

export const Route = createFileRoute("/")({
  staticData: { sitemap: true },
  head: () => ({
    meta: [
      { title: HOME_TITLE },
      { name: "description", content: HOME_DESCRIPTION },
      { property: "og:type", content: "website" },
      { property: "og:title", content: HOME_TITLE },
      { property: "og:description", content: HOME_DESCRIPTION },
      { property: "og:url", content: "https://seeds.honest.money/" },
      { property: "og:image", content: HOME_SHARE_IMAGE },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      { property: "og:image:alt", content: "Seeds: Trade crypto. Keep your keys." },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: HOME_TITLE },
      { name: "twitter:description", content: HOME_DESCRIPTION },
      { name: "twitter:image", content: HOME_SHARE_IMAGE },
    ],
    links: [
      { rel: "canonical", href: "https://seeds.honest.money/" },
      { rel: "stylesheet", href: homeCss },
    ],
  }),
  // Sponsored spots render on the server too, so the page never jumps when they arrive.
  loader: async ({ context }) => ({
    ads: await context.queryClient.ensureQueryData(liveAdsQuery).catch(() => null),
  }),
  component: Index,
});

function Index() {
  const { ads } = Route.useLoaderData();
  return (
    <>
      <IgnitePromo />
      <StudioHome ads={ads} />
    </>
  );
}
