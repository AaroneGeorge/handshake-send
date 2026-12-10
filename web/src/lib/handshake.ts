/**
 * Handshake Send helpers shared by the browser and the server. No secrets, no network calls.
 *
 * Mirrors the HandshakeSend contract's view helpers exactly (computeHoldId / computeCommit / computeNonce and the
 * EIP-712 Accept / Cancel structs), so the app never needs a round trip to hash a hold.
 */
import {
  encodeAbiParameters,
  formatUnits,
  isAddress,
  isHex,
  keccak256,
  parseUnits,
  type Address,
  type Hex,
} from "viem";

export const TOKEN_DECIMALS = 6;
export const DUST = 10_000n; // 0.01 tUSD8
export const DEMO_MAX_AMOUNT = 1_000_000n; // 1.00 tUSD8 per relayed hold (demo cap)
export const MAX_AUTH_WINDOW_S = 15 * 60; // the contract refuses a 3009 auth valid for longer
export const ZERO_HASH = `0x${"0".repeat(64)}` as Hex;

export const HOLD_STATE = ["None", "Held", "Released", "Cancelled", "Refunded"] as const;
export type HoldStateName = (typeof HOLD_STATE)[number];
export const HOLD_KIND = ["Sender", "Agent"] as const;

export interface HoldParams {
  sender: Address;
  receiver: Address;
  amount: bigint; // uint96, 6 decimals
  timeout: number; // uint40 seconds
  trustCap: bigint; // uint96
  salt: Hex; // bytes32
}

// ------------------------------------------------------------------ ids

export function computeHoldId(contract: Address, chainId: number, p: HoldParams): Hex {
  return keccak256(
    encodeAbiParameters(
      [
        { type: "address" },
        { type: "uint256" },
        { type: "address" },
        { type: "address" },
        { type: "uint96" },
        { type: "uint40" },
        { type: "uint96" },
        { type: "bytes32" },
      ],
      [contract, BigInt(chainId), p.sender, p.receiver, p.amount, p.timeout, p.trustCap, p.salt],
    ),
  );
}

export function computeCommit(holdId: Hex, code: Hex): Hex {
  return keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32" }], [holdId, code]));
}

export function computeNonce(holdId: Hex, codeCommit: Hex): Hex {
  return keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32" }], [holdId, codeCommit]));
}

/** 32 random bytes (pairing code or salt). Uses Web Crypto, available in browsers and Node 20+. */
export function random32(): Hex {
  const b = new Uint8Array(32);
  globalThis.crypto.getRandomValues(b);
  return `0x${Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("")}` as Hex;
}
export const newCode = random32;
export const newSalt = random32;

export const isBytes32 = (v: unknown): v is Hex => typeof v === "string" && isHex(v) && v.length === 66;

// ------------------------------------------------------------------ EIP-712

export function handshakeDomain(chainId: number, contract: Address) {
  return { name: "HandshakeSend", version: "1", chainId, verifyingContract: contract } as const;
}

export const acceptTypes = {
  Accept: [
    { name: "holdId", type: "bytes32" },
    { name: "payer", type: "address" },
    { name: "receiver", type: "address" },
    { name: "token", type: "address" },
    { name: "amount", type: "uint256" },
    { name: "code", type: "bytes32" },
    { name: "deadline", type: "uint64" },
  ],
} as const;

export const cancelTypes = {
  Cancel: [
    { name: "holdId", type: "bytes32" },
    { name: "deadline", type: "uint64" },
  ],
} as const;

export const receiveWithAuthorizationTypes = {
  ReceiveWithAuthorization: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" },
    { name: "validBefore", type: "uint256" },
    { name: "nonce", type: "bytes32" },
  ],
} as const;

export const transferWithAuthorizationTypes = {
  TransferWithAuthorization: receiveWithAuthorizationTypes.ReceiveWithAuthorization,
} as const;

/** tUSD8's EIP-712 domain. Its eip712Domain() reverts, so it is hard-coded. */
export function tokenDomain(chainId: number, token: Address) {
  return { name: "tUSD8", version: "2", chainId, verifyingContract: token } as const;
}

export function acceptTypedData(
  chainId: number,
  contract: Address,
  m: { holdId: Hex; payer: Address; receiver: Address; token: Address; amount: bigint; code: Hex; deadline: bigint },
) {
  return { domain: handshakeDomain(chainId, contract), types: acceptTypes, primaryType: "Accept" as const, message: m };
}

export function cancelTypedData(chainId: number, contract: Address, m: { holdId: Hex; deadline: bigint }) {
  return { domain: handshakeDomain(chainId, contract), types: cancelTypes, primaryType: "Cancel" as const, message: m };
}

export interface Authorization {
  from: Address;
  to: Address;
  value: bigint;
  validAfter: bigint;
  validBefore: bigint;
  nonce: Hex;
}

/** The sender's 3009 authorization for `deposit`: to = HandshakeSend, nonce = computeNonce(holdId, codeCommit). */
export function depositAuthTypedData(chainId: number, token: Address, m: Authorization) {
  return {
    domain: tokenDomain(chainId, token),
    types: receiveWithAuthorizationTypes,
    primaryType: "ReceiveWithAuthorization" as const,
    message: m,
  };
}

export function transferAuthTypedData(chainId: number, token: Address, m: Authorization) {
  return {
    domain: tokenDomain(chainId, token),
    types: transferWithAuthorizationTypes,
    primaryType: "TransferWithAuthorization" as const,
    message: m,
  };
}

/** Deadline for a signature: now + seconds (unix seconds). */
export const deadlineIn = (seconds: number, nowMs = Date.now()) => BigInt(Math.floor(nowMs / 1000) + seconds);

// ------------------------------------------------------------------ claim links

/** /claim/<holdId>#c=<code>. The code sits in the fragment, which browsers never send to a server. */
export function claimLink(origin: string, holdId: Hex, code: Hex): string {
  return `${origin.replace(/\/+$/, "")}/claim/${holdId}#c=${code}`;
}

export function claimPath(holdId: Hex, code: Hex): string {
  return `/claim/${holdId}#c=${code}`;
}

/** Parses a claim link (full URL or path). Returns null if it is not one. */
export function parseClaimLink(link: string): { holdId: Hex; code: Hex | null } | null {
  const m = /\/claim\/(0x[0-9a-fA-F]{64})(?:[?][^#]*)?(?:#(.*))?$/.exec(link.trim());
  if (!m) return null;
  return { holdId: m[1] as Hex, code: codeFromHash(m[2] ?? "") };
}

/** Reads `c=<code>` from a URL fragment ("#c=0x…" or "c=0x…"). */
export function codeFromHash(hash: string): Hex | null {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const c = params.get("c");
  return c && isBytes32(c) ? (c as Hex) : null;
}

// ------------------------------------------------------------------ amounts and addresses

/** "0.10" style, always 2+ decimals (cents), trailing zeros beyond cents trimmed. */
export function fmtAmount(v: bigint | string | number | null | undefined, minDecimals = 2): string {
  if (v === null || v === undefined) return "–";
  const raw = formatUnits(BigInt(v), TOKEN_DECIMALS);
  const [int, frac = ""] = raw.split(".");
  let f = frac.replace(/0+$/, "");
  if (f.length < minDecimals) f = f.padEnd(minDecimals, "0");
  return `${int}.${f}`;
}

export function fmtNative(wei: bigint | string | null | undefined): string {
  if (wei === null || wei === undefined) return "–";
  const n = Number(formatUnits(BigInt(wei), 18));
  return n >= 100 ? n.toFixed(0) : n >= 1 ? n.toFixed(2) : n.toFixed(4);
}

/** Parses a user-typed tUSD8 amount ("0.1", "0.10") into base units, or null. */
export function parseAmount(s: string): bigint | null {
  const t = s.trim();
  if (!/^\d{1,9}(\.\d{0,6})?$/.test(t)) return null;
  try {
    return parseUnits(t, TOKEN_DECIMALS);
  } catch {
    return null;
  }
}

export const sameAddr = (a?: string | null, b?: string | null) => Boolean(a && b && a.toLowerCase() === b.toLowerCase());

/** Wallet-style short form, "0x204…5B5": exactly what an address poisoner imitates. */
export function shortAddr(a: string, head = 5, tail = 3): string {
  return a.length > head + tail + 2 ? `${a.slice(0, head)}…${a.slice(-tail)}` : a;
}

export function shortHash(h: string): string {
  return h.length > 14 ? `${h.slice(0, 6)}…${h.slice(-4)}` : h;
}

export interface AddrSegment {
  text: string;
  match: boolean;
}

/**
 * Splits `a` into segments that match `b` at the same position (prefix and suffix runs) and the differing middle.
 * Used to highlight the part of a lookalike address that differs.
 */
export function diffSegments(a: string, b: string): AddrSegment[] {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  let p = 0;
  while (p < x.length && p < y.length && x[p] === y[p]) p++;
  let s = 0;
  while (s < x.length - p && s < y.length - p && x[x.length - 1 - s] === y[y.length - 1 - s]) s++;
  const out: AddrSegment[] = [];
  if (p) out.push({ text: a.slice(0, p), match: true });
  if (a.length - p - s > 0) out.push({ text: a.slice(p, a.length - s), match: false });
  if (s) out.push({ text: a.slice(a.length - s), match: true });
  return out;
}

/** Longer form for sentences that compare two lookalikes ("0x204027d8…3D362A1E4f25B5"). */
export const longAddr = (a: string) => shortAddr(a, 10, 8);

/**
 * Same first 3 and last 3 hex characters (what wallets show: 0x204…5B5) but a different address: the poisoner's
 * pattern. 4 + 4 matches are stronger lookalikes and are caught too.
 */
export function isLookalike(a: string, b: string): boolean {
  if (!isAddress(a) || !isAddress(b) || sameAddr(a, b)) return false;
  const x = a.toLowerCase().slice(2);
  const y = b.toLowerCase().slice(2);
  return x.slice(0, 3) === y.slice(0, 3) && x.slice(-3) === y.slice(-3);
}

export interface Contact {
  name: string;
  address: Address;
}

/** The saved contact an address imitates, if any. */
export function lookalikeOf(addr: string, contacts: Contact[]): Contact | null {
  return contacts.find((c) => isLookalike(addr, c.address)) ?? null;
}

// ------------------------------------------------------------------ plain language

/** Reason codes of Refused / AgentHeld events. */
export const REASON_PLAIN: Record<number, string> = {
  1: "Refused: mandate revoked",
  2: "Refused: mandate expired",
  3: "Refused: duplicate invoice",
  4: "Refused: bad payee or amount",
  5: "Refused: over per-payment cap",
  6: "Refused: over budget",
  7: "Refused: over daily cap (or more than 8 agent payments in 24 h)",
  8: "Refused: owner's wallet lacks funds or allowance",
  9: "Refused: token transfer failed",
  10: "Held for you: new address, not an approved payee",
  11: "Held for you: over this payee's cap",
};

export function reasonPlain(code: number): string {
  return REASON_PLAIN[code] ?? `Reason ${code}`;
}

/** Custom errors of HandshakeSend, in words a payer or receiver can act on. */
export function errorPlain(name: string, ctx: { receiver?: string; state?: string } = {}): string {
  switch (name) {
    case "BadCode":
      return "This payment needs the pairing code that was sent to the real receiver.";
    case "BadSigner":
      return ctx.receiver ? `Only the owner of ${ctx.receiver} can accept this.` : "The signature is not from the right address.";
    case "Expired":
      return "This payment expired. It can only go back to the sender now.";
    case "NotHeld":
      return ctx.state ? `Already settled: ${ctx.state.toLowerCase()}.` : "Already settled.";
    case "NotPayer":
      return "Only the sender can do this.";
    case "NotExpired":
      return "Not expired yet: a refund is possible only after the timeout.";
    case "NotApproved":
      return "The owner has not approved this request yet.";
    case "SigExpired":
      return "The signature expired before it was submitted. Sign again.";
    case "HoldExists":
      return "This payment was already submitted.";
    case "BadParams":
      return "The payment details were refused (amount, timeout or address).";
    case "TransferFailed":
      return "The token transfer failed.";
    default:
      return name;
  }
}

/** Token (FiatTokenV2) revert strings and node errors, in plain words. */
export function tokenErrorPlain(reason: string): string | null {
  if (/invalid signature/i.test(reason)) return "The sender's signature does not match this payment. Nothing was sent.";
  if (/authorization is used|authorization is (not yet valid|expired)/i.test(reason))
    return "This payment signature was already used or expired. Sign a new one.";
  if (/exceeds balance|insufficient balance|transfer amount exceeds/i.test(reason)) return "Not enough tUSD8 in the sender's wallet.";
  if (/insufficient funds/i.test(reason)) return "The relayer is out of gas (tQDAY). Try again later.";
  return null;
}
