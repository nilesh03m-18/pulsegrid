import { describe, expect, it } from "vitest";
import { parseDatabaseUrl } from "./env.js";
import { splitSqlStatements } from "./migrate.js";

describe("@pulsegrid/db SQL statement splitter & env parser", () => {
  it("splits standard statements while preserving dollar-quoted blocks and string literals", () => {
    const sqlText = `
      -- Leading comment
      DO $$
      BEGIN
        CREATE TYPE test_enum AS ENUM ('A;B', 'C');
      EXCEPTION
        WHEN duplicate_object THEN NULL;
      END
      $$;

      CREATE TABLE example (
        id INT PRIMARY KEY,
        label TEXT DEFAULT 'hello;world'
      );
    `;

    const statements = splitSqlStatements(sqlText);
    expect(statements).toHaveLength(2);
    expect(statements[0]).toContain("CREATE TYPE test_enum");
    expect(statements[0]).toContain("EXCEPTION");
    expect(statements[1]).toContain("CREATE TABLE example");
    expect(statements[1]).toContain("'hello;world'");
  });

  it("validates postgres connection URLs and rejects invalid schemes", () => {
    expect(
      parseDatabaseUrl({
        DATABASE_URL: "postgresql://user:pass@localhost:5432/pulsegrid",
      }),
    ).toBe("postgresql://user:pass@localhost:5432/pulsegrid");

    expect(() =>
      parseDatabaseUrl({ DATABASE_URL: "mysql://user:pass@localhost:3306/db" }),
    ).toThrow();
    expect(() => parseDatabaseUrl({})).toThrow();
  });
});
