// Which experience an installed (home-screen) Seeds opens.
//
// The manifest's start_url covers Android/Chrome installs. iOS "Add to Home
// Screen" ignores start_url and re-opens whatever page was open, so the root
// layout also asks this question before the homepage is usable. Normal browser
// tabs are never redirected — only an app launched from a home-screen icon.

/** True when this page is running as an installed app, not in a browser tab. */
export function isInstalledApp(): boolean {
  if (typeof window === "undefined") return false;
  try {
    // Chrome/Android and desktop installs report the display mode here.
    if (window.matchMedia?.("(display-mode: standalone)").matches) return true;
    // Older iOS Safari exposes the same fact as a plain flag.
    if ((navigator as unknown as { standalone?: boolean }).standalone === true) return true;
  } catch {
    /* matchMedia blocked (privacy mode): treat as a normal browser tab */
  }
  return false;
}

/**
 * True when an installed app has landed on the full homepage and should be
 * shown the phone model instead. Only the homepage counts, so the phone model
 * itself and every other page are left exactly where they are.
 */
export function shouldOpenMobileHome(pathname: string, installed: boolean): boolean {
  if (!installed) return false;
  const path = pathname.replace(/\/+$/, "") || "/";
  return path === "/" || path === "/index.html";
}
