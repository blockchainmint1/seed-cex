import { useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMutation } from "@tanstack/react-query";
import { joinCoinWaitlist } from "@/lib/coin-waitlist.functions";
import { COIN_CONSENT, COIN_JOINED } from "@/lib/coin-waitlist";

export function CoinWaitlist() {
  const [email, setEmail] = useState("");
  const [consent, setConsent] = useState(false);
  const [website, setWebsite] = useState("");
  const join = useServerFn(joinCoinWaitlist);
  const request = useMutation({ mutationFn: (data: { email: string; consent: true; website: string }) => join({ data }) });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!consent || request.isPending) return;
    request.mutate({ email, consent: true, website });
  };
  return (
    <form className="wait" aria-label="SEEDS coin waitlist" onSubmit={submit}>
      <label htmlFor="coin-email">Be first to hear when pre-orders open.</label>
      <div className="wait-row">
        <input id="coin-email" type="email" autoComplete="email" placeholder="Your email address" maxLength={254} required value={email} disabled={request.isPending} onChange={(e) => { setEmail(e.target.value); request.reset(); }} />
        <button className="btn btn-primary" type="submit" disabled={!consent || request.isPending}>{request.isPending ? "Joining…" : "Join the waitlist"}</button>
      </div>
      <label className="coin-consent"><input type="checkbox" checked={consent} required onChange={(e) => setConsent(e.target.checked)} /><span>{COIN_CONSENT}</span></label>
      <div hidden aria-hidden="true"><input tabIndex={-1} autoComplete="off" aria-label="Leave this field empty" value={website} onChange={(e) => setWebsite(e.target.value)} /></div>
      <p className="wait-msg">Confirm by email before receiving coin updates—not the general Seeds news list. <Link to="/privacy">Privacy</Link></p>
      {request.isSuccess ? <p className="wait-msg ok" role="status">{COIN_JOINED}</p> : null}
      {request.error ? <p className="wait-msg err" role="alert">{request.error instanceof Error ? request.error.message : "Couldn't save your request. Please try again."}</p> : null}
    </form>
  );
}