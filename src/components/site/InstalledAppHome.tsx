import { useEffect } from "react";
import { useRouter } from "@tanstack/react-router";
import { isInstalledApp, shouldOpenMobileHome } from "@/lib/app-mode";

/**
 * Seeds installed on a phone home screen opens the phone model (/mobile)
 * instead of the full homepage. Nothing renders; a normal browser tab is
 * never moved. Rollback = delete this line from __root.tsx.
 */
export function InstalledAppHome() {
  const router = useRouter();

  useEffect(() => {
    if (!shouldOpenMobileHome(window.location.pathname, isInstalledApp())) return;
    void router.navigate({ to: "/mobile", replace: true });
  }, [router]);

  return null;
}
