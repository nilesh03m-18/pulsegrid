import { scryptSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  hashPassword,
  verifyDummyPassword,
  verifyPassword,
} from "./password.js";

describe("@pulsegrid/shared/password scrypt utility", () => {
  it("hashes passwords with random 16-byte hex salts and verifies matches", async () => {
    const hashA = await hashPassword("correct-horse-battery-staple");
    const hashB = await hashPassword("correct-horse-battery-staple");

    expect(hashA).not.toBe(hashB);
    expect(hashA).toMatch(/^scrypt\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
    expect(await verifyPassword("correct-horse-battery-staple", hashA)).toBe(
      true,
    );
    expect(await verifyPassword("wrong-password", hashA)).toBe(false);
  });

  it("supports deterministic seed salts matching legacy scryptSync output", async () => {
    const seedSalt = "pulsegrid_demo_salt_v1";
    const expected = `scrypt$${seedSalt}$${scryptSync("pulsegrid-demo-password", seedSalt, 32).toString("hex")}`;
    const unified = await hashPassword("pulsegrid-demo-password", seedSalt);

    expect(unified).toBe(expected);
    expect(await verifyPassword("pulsegrid-demo-password", unified)).toBe(true);
    expect(await verifyPassword("not-the-demo-password", unified)).toBe(false);
  });

  it("rejects malformed hashes cleanly and runs dummy verification", async () => {
    expect(await verifyPassword("secret", "invalid")).toBe(false);
    expect(await verifyPassword("secret", "bcrypt$salt$1234")).toBe(false);
    expect(await verifyPassword("secret", "scrypt$$1234")).toBe(false);
    expect(await verifyPassword("secret", "scrypt$salt$abc")).toBe(false);
    expect(await verifyPassword("secret", "scrypt$salt$zzzz")).toBe(false);
    await expect(verifyDummyPassword("any-password")).resolves.toBeUndefined();
  });
});
