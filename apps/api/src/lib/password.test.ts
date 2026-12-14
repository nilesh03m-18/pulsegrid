import { scryptSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { hashPassword, verifyDummyPassword, verifyPassword } from "./password.js";

describe("scrypt password utility", () => {
  it("hashes passwords with random salts and verifies matches", async () => {
    const hashA = await hashPassword("correct-horse-battery-staple");
    const hashB = await hashPassword("correct-horse-battery-staple");

    expect(hashA).not.toBe(hashB);
    expect(hashA.startsWith("scrypt$")).toBe(true);

    expect(await verifyPassword("correct-horse-battery-staple", hashA)).toBe(true);
    expect(await verifyPassword("wrong-password", hashA)).toBe(false);
  });

  it("verifies hashes produced in packages/db seed format", async () => {
    const seedSalt = "pulsegrid_demo_salt_v1";
    const seedDerived = scryptSync("pulsegrid-demo-password", seedSalt, 32).toString("hex");
    const seedHash = `scrypt$${seedSalt}$${seedDerived}`;

    expect(await verifyPassword("pulsegrid-demo-password", seedHash)).toBe(true);
    expect(await verifyPassword("not-the-demo-password", seedHash)).toBe(false);
  });

  it("rejects malformed stored hashes cleanly and completes dummy verification", async () => {
    expect(await verifyPassword("secret", "invalid-format")).toBe(false);
    expect(await verifyPassword("secret", "bcrypt$salt$1234")).toBe(false);
    expect(await verifyPassword("secret", "scrypt$salt$not-hex")).toBe(false);
    await expect(verifyDummyPassword("any-password")).resolves.toBeUndefined();
  });
});
