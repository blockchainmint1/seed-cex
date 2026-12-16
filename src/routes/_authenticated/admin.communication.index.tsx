import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/_authenticated/admin/communication/")({
  staticData: { sitemap: false },
  beforeLoad: () => { throw redirect({ to: "/admin/communication/email" }); },
});
