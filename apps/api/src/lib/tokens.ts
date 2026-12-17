/**
 * Personal API tokens. Only the SHA-256 hash is stored; the plain token is shown
 * once when it's created. The token has 256 bits of randomness, so a fast hash
 * is enough (no need for a slow password hash).
 *
 * Uses only Web Crypto, so it runs both in the Worker and in Node (admin scripts).
 */
const PREFIX = "hc_";

export function generateToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  const base64url = btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return PREFIX + base64url;
}

export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function looksLikeToken(value: string): boolean {
  return value.startsWith(PREFIX) && value.length >= PREFIX.length + 40 && value.length <= 100;
}
