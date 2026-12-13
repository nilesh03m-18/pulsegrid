import { describe, expect, it } from "vitest";
import { QUEUE_NAMES } from "@pulsegrid/shared";
import { getWebWorkspaceStatus } from "./workspace";

describe("@pulsegrid/web starter workspace", () => {
  it("resolves shared health contract and probe queue metadata", () => {
    const status = getWebWorkspaceStatus();
    expect(status).toEqual({
      status: "ok",
      service: "web",
      probeQueue: QUEUE_NAMES.probe,
    });
  });
});
