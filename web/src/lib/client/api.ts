"use client";

import type { Address, Hex } from "viem";

/** Browser-side calls to the relayer and demo API. Every amount arrives as a decimal string (base units). */

export interface Bal {
  tusd8: string;
  native: string;
}
export interface TrustView {
  cap: string;
  until: number;
  live: boolean;
}
export interface HoldView {
  holdId: Hex;
  payer: Address;
  amount: string;
  receiver: Address;
  expiry: number;
  createdAt: number;
  state: number;
  stateName: "None" | "Held" | "Released" | "Cancelled" | "Refunded";
  kind: number;
  trustCap: string;
  codeCommit: Hex;
  direct: boolean;
  secondsLeft: number;
  txs: { deposit?: Hex; accept?: Hex; cancel?: Hex; refund?: Hex; failed?: Hex[] };
}
export interface TxEntry {
  at: number;
  event: string;
  hash?: Hex;
  status: "confirmed" | "reverted" | "pending" | "dropped" | "info";
  holdId?: Hex;
}
export interface DemoState {
  network: "fork" | "aevum";
  chainId: number;
  contract: Address | null;
  token: Address;
  explorer: string | null;
  now: number;
  roles: { alice: Address | null; bob: Address | null; mallory: Address | null; relayer: Address | null };
  balances: { alice: Bal | null; bob: Bal | null; mallory: Bal | null };
  relayer: { address: Address | null; native: string | null; low: boolean };
  trust: { bob: TrustView | null; mallory: TrustView | null };
  contacts: { name: string; address: Address }[];
  holds: HoldView[];
  txs: TxEntry[];
  reset?: { running: boolean; lastAt: number | null };
  lastBlock?: { number: string; timestamp: number };
}

export class ApiError extends Error {
  constructor(
    public plain: string,
    public code: string,
    public status: number,
    public body: Record<string, unknown> = {},
  ) {
    super(plain);
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) }, cache: "no-store" });
  } catch {
    throw new ApiError("Can't reach the relayer. Check your connection and retry.", "Offline", 0);
  }
  let body: Record<string, unknown> = {};
  try {
    body = await res.json();
  } catch {
    /* non-JSON error page */
  }
  if (!res.ok) {
    const plain = typeof body.plain === "string" ? body.plain : res.status >= 500 ? "The relayer is down right now. Retry in a moment." : "Request refused.";
    throw new ApiError(plain, typeof body.error === "string" ? body.error : "Error", res.status, body);
  }
  return body as T;
}

const post = <T>(path: string, body: unknown) => call<T>(path, { method: "POST", body: JSON.stringify(body) });

export interface TxResult {
  txHash: Hex;
  status: "confirmed" | "reverted" | "pending";
}

export const api = {
  state: () => call<DemoState>("/api/demo/state"),
  hold: (id: Hex) => call<HoldView>(`/api/hold/${id}`),
  demoSend: (b: { receiver: Address; amount: string; trustCap: string; timeout: number; codeCommit: Hex; salt: Hex }) =>
    post<{ holdId: Hex; mode: "held" | "direct"; txHash: Hex | null; status: string }>("/api/demo/send", b),
  demoAccept: (b: { as: "bob" | "mallory"; holdId: Hex; code?: Hex; force?: boolean }) => post<TxResult>("/api/demo/accept", b),
  demoCancel: (holdId: Hex) => post<TxResult>("/api/demo/cancel", { holdId }),
  demoReturn: (amount: string) => post<TxResult>("/api/demo/return", { amount }),
  demoReset: () => post<{ started: boolean }>("/api/demo/reset", {}),
  accept: (b: { holdId: Hex; code: Hex; deadline: string; signature: Hex }) => post<TxResult>("/api/accept", b),
  refund: (holdId: Hex) => post<TxResult>("/api/refund", { holdId }),
};
