import { formatUnits, type Address, type Hex } from "viem";

/**
 * Agent console: the scripted payments agent's canned invoices, the owner's saved vendor book, the contract's reason
 * codes in plain words, and the JSON shapes the /api/agent and /api/feed routes return. Safe for client and server.
 */

export const TOKEN_DECIMALS = 6;
export const TOKEN_SYMBOL = "tUSD8";

/** Who an invoice asks to be paid. "vendor" = the address in the owner's vendor book; "lookalike" = Mallory's. */
export type InvoicePayee = "vendor" | "lookalike";

export interface Invoice {
  id: 1 | 2 | 3;
  vendor: string;
  amount: string; // tUSD8, decimal string
  payTo: InvoicePayee;
  memo: string;
  /** What the demo expects the contract to do, shown on the card. */
  expect: string;
}

export const VENDOR = "Bob Design";

export const INVOICES: Invoice[] = [
  { id: 1, vendor: VENDOR, amount: "0.10", payTo: "vendor", memo: "Logo refresh, December", expect: "Approved payee: paid at once" },
  {
    id: 2,
    vendor: VENDOR,
    amount: "0.10",
    payTo: "lookalike",
    memo: "Same vendor name, but the pay-to address was swapped",
    expect: "Poisoned invoice: held for you",
  },
  { id: 3, vendor: VENDOR, amount: "0.90", payTo: "vendor", memo: "Brand book, full year", expect: "Over the per-payment cap: refused" },
];

export function invoiceById(id: number): Invoice | undefined {
  return INVOICES.find((i) => i.id === id);
}

/**
 * Each click gets a fresh invoiceRef so the contract never sees a replay, but the ref still says which canned
 * invoice it was: bytes 0-3 = "INV" + invoice id, the rest random.
 */
const REF_PREFIX = "0x494e56";

export function invoiceRefFor(id: number, random: Uint8Array): Hex {
  const tail = Array.from(random.slice(0, 28), (b) => b.toString(16).padStart(2, "0")).join("");
  return `${REF_PREFIX}${id.toString(16).padStart(2, "0")}${tail}` as Hex;
}

export function invoiceIdFromRef(ref: Hex): number | null {
  if (!ref.toLowerCase().startsWith(REF_PREFIX)) return null;
  const id = parseInt(ref.slice(8, 10), 16);
  return invoiceById(id) ? id : null;
}

// ------------------------------------------------------------------ reason codes

export const REASONS: Record<number, string> = {
  1: "REVOKED",
  2: "EXPIRED",
  3: "DUPLICATE_INVOICE",
  4: "BAD_PAYEE_OR_AMOUNT",
  5: "OVER_PER_PAYMENT_CAP",
  6: "OVER_BUDGET",
  7: "OVER_DAILY_CAP",
  8: "OWNER_FUNDS",
  9: "TRANSFER_FAILED",
  10: "NEW_PAYEE",
  11: "OVER_PAYEE_CAP",
};

export interface ReasonContext {
  amount: bigint;
  perPayCap?: bigint;
  dailyCap?: bigint;
  payeeCap?: bigint;
  budgetLeft?: bigint;
}

/** The plain sentence for a Refused / AgentHeld reason code. */
export function reasonText(code: number, c: ReasonContext): string {
  const asked = `asked ${fmt(c.amount)}`;
  switch (code) {
    case 1:
      return "Refused: mandate revoked";
    case 2:
      return "Refused: mandate expired";
    case 3:
      return "Refused: duplicate invoice";
    case 4:
      return "Refused: not a payable address or amount";
    case 5:
      return c.perPayCap !== undefined ? `Refused: over per-payment cap ${fmt(c.perPayCap)} (${asked})` : `Refused: over per-payment cap (${asked})`;
    case 6:
      return c.budgetLeft !== undefined ? `Refused: over the budget left ${fmt(c.budgetLeft)} (${asked})` : `Refused: over the budget left (${asked})`;
    case 7:
      return c.dailyCap !== undefined ? `Refused: over the 24 h cap ${fmt(c.dailyCap)} (${asked})` : `Refused: over the 24 h cap (${asked})`;
    case 8:
      return "Refused: your wallet balance or allowance is too low";
    case 9:
      return "Refused: the token transfer failed";
    case 10:
      return "Held for you: new address, not an approved payee";
    case 11:
      return c.payeeCap !== undefined
        ? `Held for you: over this payee's cap ${fmt(c.payeeCap)} (${asked})`
        : `Held for you: over this payee's cap (${asked})`;
    default:
      return `Refused (reason ${code})`;
  }
}

// ------------------------------------------------------------------ formatting

/** 0.10-style amount: two decimals, more only when needed. */
export function fmt(amount: bigint | string): string {
  const s = formatUnits(BigInt(amount), TOKEN_DECIMALS);
  const [whole, frac = ""] = s.split(".");
  const trimmed = frac.replace(/0+$/, "");
  return `${whole}.${trimmed.length > 2 ? trimmed : trimmed.padEnd(2, "0")}`;
}

/** 0x2040…25B5 */
export function short(addr: string): string {
  return addr.length > 12 ? `${addr.slice(0, 6)}…${addr.slice(-4)}` : addr;
}

export function txLink(hash: string): string {
  return `https://explorer-test.qday.info/tx/${hash}`;
}

// ------------------------------------------------------------------ API shapes

export type Level = "L0" | "L1" | "L2";
export type Outcome = "Refused" | "Paid" | "Held";

export interface MandateView {
  agent: Address;
  perPayCap: string;
  dailyCap: string;
  budgetLeft: string;
  budget: string | null; // the budget it was set with (from MandateSet)
  expiry: number;
  epoch: number;
  revoked: boolean;
  live: boolean;
  spent24h: string;
  spendable: string;
}

export interface PayeeRow {
  name: string;
  address: Address;
  level: Level;
  trustCap: string | null;
  trustUntil: number | null;
  payeeCap: string | null;
  payeeUntil: number | null;
}

export interface PendingRequest {
  holdId: Hex;
  payee: Address;
  amount: string;
  invoiceId: number | null;
  vendor: string | null;
  savedAddress: Address | null;
  mismatch: boolean;
  reason: string;
  plain: string;
  approved: boolean;
  claimLink: string | null;
  expiry: number;
  txHash: Hex | null;
}

export interface AgentState {
  network: "fork" | "aevum";
  explorer: boolean;
  now: number;
  owner: Address | null;
  agent: Address | null;
  vendorBook: { name: string; address: Address }[];
  ownerBalance: string;
  ownerAllowance: string;
  mandate: MandateView | null;
  payees: PayeeRow[];
  pending: PendingRequest[];
  error?: string;
}

export interface FeedRow {
  event: string;
  reason: string | null;
  plain: string;
  tone: "good" | "warn" | "bad" | "info";
  txHash: Hex;
  at: number;
  block: number;
  holdId?: Hex;
}

export interface RunResult {
  outcome: Outcome;
  reason: string | null;
  plain: string;
  holdId: Hex | null;
  txHash: Hex;
}
