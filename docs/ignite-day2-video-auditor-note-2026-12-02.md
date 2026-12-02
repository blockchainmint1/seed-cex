# Ignite Day 2 video — auditor note

## Scope
Added Bobby's supplied Day 2 StreamTXC recording to `CLASS_RECORDINGS.ignite` in `src/lib/ignite.functions.ts`, labelled Class 2 of 5. Day 1 and its student PDF remain unchanged. No database, payment, registration or authorization logic changed.

## Access
The existing authenticated `getMyIgnite` handler returns recordings only to a confirmed registrant of the requested class or a Seeds admin. The existing iframe renderer embeds the returned recording. This limits discovery through Seeds; it does not add authorization to StreamTXC itself, so a recipient could share the external video URL, as with Day 1.

## Verification
- 23 existing registration/class-audit tests passed; preview reports build OK.
- Real requester session on `/to-the-moon/ignite`: both recording iframes and the existing student PDF link present; Day 2 iframe source exactly matches the supplied URL.
- Signed-out class page: zero recording iframes and no Day 2 URL in rendered HTML.
- The iframe appeared black in sandbox Chromium; actual StreamTXC playback remains unverified. No claim that playback was tested.
- No coins moved, no member records edited, no publication performed.

Independent review is required before publication. The accompanying auditor copy records the exact commit.