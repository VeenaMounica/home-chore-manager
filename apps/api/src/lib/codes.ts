/**
 * Sign-in codes.
 * - Join codes (pairing a new device, or an invite): 8 characters from a
 *   32-letter alphabet without look-alikes (no 0/O, 1/I), shown as "ABCD-EFGH".
 *   That's 40 bits, too many to guess even over an invite's 7-day lifetime.
 * - Email codes: 6 digits, tied to one user and limited to 5 attempts.
 * Only hashes are stored.
 */
import { hashToken } from "./tokens";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const JOIN_LENGTH = 8;

function randomIndex(n: number): number {
  // Rejection sampling keeps every value equally likely.
  const limit = Math.floor(256 / n) * n;
  for (;;) {
    const [b] = crypto.getRandomValues(new Uint8Array(1));
    if (b! < limit) return b! % n;
  }
}

export function generateJoinCode(): string {
  let s = "";
  for (let i = 0; i < JOIN_LENGTH; i++) s += ALPHABET[randomIndex(ALPHABET.length)];
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

/** Uppercases and drops spaces/dashes. Returns null if it can't be a join code. */
export function normalizeJoinCode(input: string): string | null {
  const s = input.toUpperCase().replace(/[\s-]/g, "");
  if (s.length !== JOIN_LENGTH || [...s].some((ch) => !ALPHABET.includes(ch))) return null;
  return s;
}

export function generateEmailCode(): string {
  let s = "";
  for (let i = 0; i < 6; i++) s += String(randomIndex(10));
  return s;
}

export const hashJoinCode = (normalized: string) => hashToken(`join:${normalized}`);
/** Email codes are hashed with the user id, so two users' codes never collide. */
export const hashEmailCode = (userId: string, code: string) => hashToken(`email:${userId}:${code}`);
