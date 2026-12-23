/**
 * The locks between a phone and the office computer. Everything a person writes is sealed
 * before it leaves the device, so the website in the middle only ever holds sealed boxes.
 */
const te = new TextEncoder(), td = new TextDecoder();
type Bytes = Uint8Array<ArrayBuffer>;
export const b64 = (b: Uint8Array): string => { let s = ""; for (const x of b) s += String.fromCharCode(x); return btoa(s).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, ""); };
export const unb64 = (s: string): Bytes => Uint8Array.from(atob(s.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
export const random = (n: number): Bytes => crypto.getRandomValues(new Uint8Array(n));
export const sha = async (s: string): Promise<string> => b64(new Uint8Array(await crypto.subtle.digest("SHA-256", te.encode(s))));

/** How the website keeps a code or key it must check: only its fingerprint. */
export const print = async (s: string): Promise<string> => [...new Uint8Array(await crypto.subtle.digest("SHA-256", te.encode(s)))].map((x) => x.toString(16).padStart(2, "0")).join("");

export const openKey = (raw: Bytes): Promise<CryptoKey> => crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
/** `about` says what the box is and whose it is. A box moved to another place will not open. */
export async function seal(key: CryptoKey, about: string, value: unknown): Promise<string> {
  const iv = random(12), box = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: te.encode(about) }, key, te.encode(JSON.stringify(value))));
  const out = new Uint8Array(12 + box.length); out.set(iv); out.set(box, 12); return b64(out);
}
export async function unseal<T>(key: CryptoKey, about: string, box: string): Promise<T> {
  const b = unb64(box); return JSON.parse(td.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: b.slice(0, 12), additionalData: te.encode(about) }, key, b.slice(12)))) as T;
}

export interface Login { /** Shown to the website to prove who this is. */ auth: string; /** Never leaves the device. */ lock: CryptoKey }
/** One slow step makes guessing expensive; two separate keys come out of it. */
async function stretch(secret: string, salt: string, use: string, rounds = 600_000): Promise<Login> {
  const base = await crypto.subtle.importKey("raw", te.encode(secret.normalize("NFKC")), "PBKDF2", false, ["deriveBits"]);
  const root = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: te.encode(`${use}|${salt}`), iterations: rounds }, base, 256);
  const hk = await crypto.subtle.importKey("raw", root, "HKDF", false, ["deriveBits"]);
  const part = async (info: string) => new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: te.encode(info) }, hk, 256));
  return { auth: b64(await part("backbone clock sign-in")), lock: await openKey(await part("backbone clock lock")) };
}
export const tidyUser = (u: string) => u.trim().toLowerCase();
/** The website knows a person by this, not by their username. */
export const userTag = (salt: string, user: string) => sha(`user|${salt}|${tidyUser(user)}`);
export const fromPassword = (salt: string, user: string, password: string) => stretch(password, `${salt}|${tidyUser(user)}`, "password");
export const fromCode = (salt: string, code: string) => stretch(tidyCode(code), salt, "code");

/** Letters and digits that are hard to mix up when read aloud or typed. */
const ABC = "23456789ABCDEFGHJKMNPQRSTVWXYZ";
export function newCode(): string { let s = ""; while (s.length < 10) for (const x of random(16)) if (x < 240 && s.length < 10) s += ABC[x % 30]; return s; }
export const tidyCode = (c: string) => c.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
export const showCode = (c: string) => `${c.slice(0, 5)}-${c.slice(5)}`;
