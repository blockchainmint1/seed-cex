import { describe, it, expect } from "bun:test";
import { brainAnalysisResponse } from "./brain-stream.server";
describe("Private conversation analysis endpoint", () => {
  it("refuses unauthenticated analysis before reading a conversation or calling AI", async () => {
    const response = await brainAnalysisResponse(
      new Request("http://localhost/api/brain-analyze", {
        method: "POST",
        body: JSON.stringify({ id: "af83e5b2-6635-4dbf-a0f3-3b906601bc3d" }),
      }),
    );
    expect(response.status).toBe(401);
    expect(await response.text()).toBe("Sign in required.");
  });
  it("does not treat a shared API key as a member session", async () => {
    const response = await brainAnalysisResponse(
      new Request("http://localhost/api/brain-analyze", {
        method: "POST",
        headers: { Authorization: "ApiKey arbitrary" },
        body: "{}",
      }),
    );
    expect(response.status).toBe(401);
  });
});
