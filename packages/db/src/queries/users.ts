import { eq } from "drizzle-orm";
import type { PulseGridDb } from "../client.js";
import { users, type User } from "../schema/index.js";

export interface CreateUserParams {
  readonly email: string;
  readonly passwordHash: string;
}

export async function createUser(
  db: PulseGridDb,
  params: CreateUserParams,
): Promise<User> {
  const normalizedEmail = params.email.trim().toLowerCase();
  const rows = await db
    .insert(users)
    .values({
      email: normalizedEmail,
      passwordHash: params.passwordHash,
    })
    .returning();

  const created = rows[0];
  if (created === undefined) {
    throw new Error(`Failed to create user for email "${normalizedEmail}"`);
  }

  return created;
}

export async function getUserByEmail(
  db: PulseGridDb,
  email: string,
): Promise<User | null> {
  const normalizedEmail = email.trim().toLowerCase();
  const rows = await db
    .select()
    .from(users)
    .where(eq(users.email, normalizedEmail))
    .limit(1);

  return rows[0] ?? null;
}

export async function getUserById(
  db: PulseGridDb,
  userId: string,
): Promise<User | null> {
  const rows = await db
    .select()
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  return rows[0] ?? null;
}
