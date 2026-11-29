import { z } from 'zod';
import { PAIRS } from '@/lib/chains';
import { THOR_MARKETS, THOR_MARKET_SLUGS } from '@/lib/markets/thor-markets';
import { AD_SPOTS, SPOT_INFO, safeAdLink } from '../ad-rules';

export const ELIGIBLE_COINS = [...new Map([...PAIRS.map(p => ({ slug: p.slug, label: p.label })), ...THOR_MARKETS.map(m => ({ slug: m.slug, label: `${m.base} — ${m.name}` }))].map(c => [c.slug, c])).values()];
export const REQUEST_STATES = ['Draft','Submitted','Needs changes','Approved','Rejected','Cancelled'] as const;
export const editable = (status: string) => ['Draft','Needs changes','Approved'].includes(status);
export function portalDestination(raw: string): string | null {
  const safe = safeAdLink(raw);
  if (!safe) return null;
  if (safe.startsWith('/')) {
    const path = safe.split(/[?#]/)[0] ?? '';
    const fixed = ['/', '/list', '/markets', '/p2p', '/about/ads', '/how-it-works', '/to-the-moon', '/brand', '/manifesto', '/help'];
    return fixed.includes(path) || THOR_MARKETS.some(m => path === `/markets/${m.slug}`) || PAIRS.some(p => path === `/trade/${p.slug}`) || /^\/to-the-moon\/[a-z0-9-]+$/.test(path) ? safe : null;
  }
  const host = new URL(safe).hostname.toLowerCase();
  return /^[0-9.]+$/.test(host) || /(^localhost$|\.(local|internal|test|invalid)$)/.test(host) ? null : safe;
}
const time = z.string().max(40).refine(s => s === '' || /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(Z|[+-]\d{2}:\d{2})$/.test(s) && Number.isFinite(Date.parse(s)), 'Use an ISO date with Z or an explicit UTC offset.');
export const payloadSchema = z.object({
  advertiser: z.string().trim().max(80), headline: z.string().trim().max(90), description: z.string().trim().max(200), cta: z.string().trim().max(30), destination: z.string().trim().max(500),
  placements: z.array(z.object({ spot: z.enum(AD_SPOTS), coin_slug: z.string().max(80).nullable(), asset_id: z.string().uuid().nullable() }).strict()).max(5),
  starts_at: time, ends_at: time,
  timezone: z.string().max(80).refine(s => { try { new Intl.DateTimeFormat('en', { timeZone: s }); return true; } catch { return false; } }, 'Choose a valid time zone.'),
  permission: z.string().trim().max(2000), compliance: z.boolean(),
}).strict().superRefine((d, ctx) => {
  if (d.destination && !portalDestination(d.destination)) ctx.addIssue({ code: 'custom', path: ['destination'], message: 'Use a supported Seeds page or safe HTTPS destination.' });
  if (new Set(d.placements.map(p => p.spot)).size !== d.placements.length) ctx.addIssue({ code: 'custom', path: ['placements'], message: 'Choose each placement once.' });
  for (const p of d.placements) if (SPOT_INFO[p.spot].coinTargeted && (!p.coin_slug || !THOR_MARKET_SLUGS.includes(p.coin_slug))) ctx.addIssue({ code: 'custom', path: ['placements'], message: 'Choose a supported coin page for each coin placement.' });
  if (d.starts_at && d.ends_at && Date.parse(d.ends_at) <= Date.parse(d.starts_at)) ctx.addIssue({ code: 'custom', path: ['ends_at'], message: 'Requested end must be after requested start.' });
});
export type CampaignPayload = z.infer<typeof payloadSchema>;
export const blankPayload = (advertiser: string): CampaignPayload => ({ advertiser, headline:'', description:'', cta:'Learn more', destination:'', placements:[], starts_at:'', ends_at:'', timezone:'UTC', permission:'', compliance:false });
export function submissionProblem(p: CampaignPayload): string | null {
  if (!p.advertiser || !p.headline || !p.cta || !p.destination) return 'Complete advertiser, headline, button words and destination.';
  if (!p.placements.length || p.placements.some(x => !x.asset_id)) return 'Attach artwork to every requested placement.';
  if (!p.starts_at || !p.ends_at || Date.parse(p.ends_at) <= Date.parse(p.starts_at)) return 'Choose requested start and end dates with an explicit time zone.';
  if (p.permission.length < 10 || !p.compliance) return 'Add written artwork permission and confirm the compliance review.';
  return null;
}
export const inviteSchema = z.object({ recipient_id:z.string().uuid(), advertiser_name:z.string().trim().min(1).max(80), advertiser_kind:z.enum(['ecosystem','listed_coin']), eligibility_evidence:z.string().trim().min(10).max(1000), listed_coin_slug:z.string().nullable(), campaign_label:z.string().trim().min(1).max(100), expires_at:z.string().datetime() }).strict().superRefine((d,c) => {
  if (d.advertiser_kind==='listed_coin' && !ELIGIBLE_COINS.some(x=>x.slug===d.listed_coin_slug)) c.addIssue({code:'custom',path:['listed_coin_slug'],message:'Select a coin currently offered on Seeds.'});
});