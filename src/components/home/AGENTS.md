# Homepage (Studio36 concept)

- StudioHome.tsx holds the markup in React with live Seeds figures only; styling is src/styles/home-s36.css, scoped under `.s36` (palette in src/styles.css); site header, footer and beta bar stay in __root. Why: the homepage must not restyle other pages.
- home-motion.ts (3D mark, 3D coin, scroll choreography; three + gsap from npm, no outside CDN) loads by import() from an effect and its returned stop function must end every frame loop, listener and scroll trigger. Why: it must never run on the server or keep running on other pages.
- Never show sample numbers, a Seeds sign-up, one-click browser wallet connect, WalletConnect or "0 keys held by Seeds" here; the true line is "0 member coins held", with the locked time-limited pocket key explained and linked to /custody. Why: the mockup's claims did not match how Seeds works.
- Paid homepage spotlight ads still render (after the "ways in" section); Seeds' own fill-ins are replaced by the two "also" links.
- GenesisHero.tsx (video hero) is used only by /home2.
