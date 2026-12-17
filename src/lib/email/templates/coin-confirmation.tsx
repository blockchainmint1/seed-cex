import { Cta, Layout, Note, P } from "../components";

export type CoinConfirmationProps = { confirmationUrl: string };
export function CoinConfirmationEmail(p: CoinConfirmationProps) {
  return <Layout preview="Confirm your email before receiving SEEDS coin updates." eyebrow="SEEDS coin waitlist" title="Confirm your email" footer="coin-confirmation">
    <P>Someone entered this email address on the SEEDS coin waitlist. If that was you, use the link below and press Confirm coin emails.</P>
    <Cta href={p.confirmationUrl}>Confirm my email</Cta>
    <P>The link expires after 48 hours and works once. You'll receive only SEEDS coin pre-order updates—not general Seeds news. Joining is not an order or payment.</P>
    <Note>If you didn't request this, ignore this email. You won't receive coin updates without confirming. This link cannot sign you in or switch an unsubscribe back on.</Note>
  </Layout>;
}