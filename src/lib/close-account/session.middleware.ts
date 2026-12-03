import { createMiddleware } from "@tanstack/react-start";

/** Global function guard without changing the generated authentication middleware. */
export const closedSessionMiddleware = createMiddleware({ type: "function" }).server(async ({ next, serverFnMeta }) => {
  const { getRequestHeader } = await import("@tanstack/react-start/server");
  const { guardSessionAccount } = await import("./session-guard.server");
  await guardSessionAccount(serverFnMeta, getRequestHeader("authorization"));
  return next();
});