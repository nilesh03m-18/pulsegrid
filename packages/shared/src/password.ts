import {
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
} from "node:crypto";

const SCRYPT_KEY_LENGTH = 32;
const SCRYPT_PREFIX = "scrypt";
const DUMMY_SALT = "pulsegrid_dummy_timing_salt";
const DUMMY_DERIVED_HEX =
  "0000000000000000000000000000000000000000000000000000000000000000";

function deriveScryptKey(
  password: string,
  salt: string,
  keyLength: number,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(password, salt, keyLength, (error, derivedKey) => {
      if (error !== null) {
        reject(error);
        return;
      }
      resolve(derivedKey);
    });
  });
}

export async function hashPassword(
  password: string,
  salt?: string,
): Promise<string> {
  const resolvedSalt = salt ?? randomBytes(16).toString("hex");
  if (resolvedSalt.length === 0 || resolvedSalt.includes("$")) {
    throw new Error("Invalid password salt");
  }
  const derivedKey = await deriveScryptKey(
    password,
    resolvedSalt,
    SCRYPT_KEY_LENGTH,
  );
  return `${SCRYPT_PREFIX}$${resolvedSalt}$${derivedKey.toString("hex")}`;
}

export async function verifyPassword(
  password: string,
  storedHash: string,
): Promise<boolean> {
  const parts = storedHash.split("$");
  if (parts.length !== 3) {
    return false;
  }

  const [prefix, salt, expectedHex] = parts;
  if (
    prefix !== SCRYPT_PREFIX ||
    salt === undefined ||
    salt.length === 0 ||
    expectedHex === undefined ||
    expectedHex.length === 0 ||
    expectedHex.length % 2 !== 0 ||
    !/^[0-9a-fA-F]+$/.test(expectedHex)
  ) {
    return false;
  }

  const expectedBuffer = Buffer.from(expectedHex, "hex");
  const actualBuffer = await deriveScryptKey(
    password,
    salt,
    expectedBuffer.length,
  );

  if (actualBuffer.length !== expectedBuffer.length) {
    return false;
  }

  return timingSafeEqual(actualBuffer, expectedBuffer);
}

export async function verifyDummyPassword(password: string): Promise<void> {
  const expectedBuffer = Buffer.from(DUMMY_DERIVED_HEX, "hex");
  const actualBuffer = await deriveScryptKey(
    password,
    DUMMY_SALT,
    expectedBuffer.length,
  );
  if (actualBuffer.length === expectedBuffer.length) {
    timingSafeEqual(actualBuffer, expectedBuffer);
  }
}
