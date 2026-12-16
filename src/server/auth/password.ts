import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

const N = 32768;
const R = 8;
const P = 1;
const SALT_BYTES = 16;
const KEY_BYTES = 64;
// scrypt needs about 128 * N * r bytes (32 MiB); Node's default maxmem is too small.
const MAXMEM = 64 * 1024 * 1024;

/** Precomputed hash used to keep timing constant when an account has no password. */
export const DUMMY_PASSWORD_HASH =
  "scrypt$32768$8$1$w9/hoDTCeLRuIXuo8e5rpA==$ju2BqH83C0ONS5XrNaG6UDJwBa8c70nT3Rb6PnRh06qa+T01GsQYKE9VTo3m97CrThcr2LJNk1Y8NSK5ykBR5A==";

function deriveKey(password: string, salt: Buffer, n: number, r: number, p: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, KEY_BYTES, { N: n, r, p, maxmem: MAXMEM }, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
}

/** Format: scrypt$N$r$p$<saltB64>$<hashB64>. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const key = await deriveKey(password, salt, N, R, P);
  return `scrypt$${N}$${R}$${P}$${salt.toString("base64")}$${key.toString("base64")}`;
}

/** A null stored hash is checked against DUMMY_PASSWORD_HASH (constant timing) and returns false. */
export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  const hash = stored ?? DUMMY_PASSWORD_HASH;
  const parts = hash.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [n, r, p] = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
  if (![n, r, p].every((v) => Number.isInteger(v) && v > 0)) return false;
  const salt = Buffer.from(parts[4], "base64");
  const expected = Buffer.from(parts[5], "base64");
  if (expected.length !== KEY_BYTES || salt.length === 0) return false;
  let actual: Buffer;
  try {
    actual = await deriveKey(password, salt, n, r, p);
  } catch {
    return false;
  }
  const match = timingSafeEqual(actual, expected);
  return stored !== null && match;
}
