"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Address, Hex } from "viem";
import { api, ApiError, type DemoState, type HoldView } from "./api";

/**
 * Local UI state of the demo (this browser only): Alice's sent payments with their pairing codes, the mock chat
 * Bob sees, Mallory's attempts, and balance snapshots. No keys: the server signs for the demo roles.
 */

export interface SentHold {
  holdId: Hex | null;
  code: Hex | null;
  receiver: Address;
  amount: string;
  trustCap: string;
  timeout: number;
  mode: "held" | "direct" | "refused";
  txHash: Hex | null;
  at: number;
  refusal?: string;
  aliceBefore?: string;
  shared?: boolean;
  reported?: boolean;
}

export interface ChatMsg {
  id: string;
  at: number;
  holdId: Hex;
  code: Hex;
  amount: string;
}

export interface Attempt {
  plain?: string;
  code?: string;
  txHash?: Hex;
  status?: string;
  busy?: boolean;
}

interface Local {
  sent: SentHold[];
  chat: ChatMsg[];
  attempts: Record<string, Attempt>;
  returned: string;
  openClaim: Hex | null;
}

const EMPTY: Local = { sent: [], chat: [], attempts: {}, returned: "0", openClaim: null };
const KEY = "handshake-send:view:v1";

interface Ctx {
  state: DemoState | null;
  stateError: string | null;
  refresh: () => Promise<void>;
  local: Local;
  update: (fn: (l: Local) => Local) => void;
  reset: () => void;
  holdOf: (id: Hex | null | undefined) => HoldView | undefined;
  /** Aevum's latest block is over 120 s old: the chain is not producing blocks, so sends are disabled. */
  stalled: boolean;
}

const DemoCtx = createContext<Ctx | null>(null);

export function DemoProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<DemoState | null>(null);
  const [stateError, setStateError] = useState<string | null>(null);
  const [local, setLocal] = useState<Local>(EMPTY);
  const loaded = useRef(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) setLocal({ ...EMPTY, ...JSON.parse(raw) });
    } catch {
      /* ignore */
    }
    loaded.current = true;
  }, []);

  useEffect(() => {
    if (loaded.current) localStorage.setItem(KEY, JSON.stringify(local));
  }, [local]);

  const refresh = useCallback(async () => {
    try {
      setState(await api.state());
      setStateError(null);
    } catch (e) {
      setStateError(e instanceof ApiError ? e.plain : "Can't reach the relayer.");
    }
  }, []);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 3000);
    return () => clearInterval(t);
  }, [refresh]);

  const update = useCallback((fn: (l: Local) => Local) => setLocal((l) => fn(l)), []);
  const reset = useCallback(() => setLocal({ ...EMPTY }), []);
  const holdOf = useCallback(
    (id: Hex | null | undefined) => (id ? state?.holds.find((h) => h.holdId.toLowerCase() === id.toLowerCase()) : undefined),
    [state],
  );

  // An idle local fork only mines on demand, so its latest block is often old: only Aevum can stall.
  const stalled = Boolean(state?.network === "aevum" && state.lastBlock && state.now - state.lastBlock.timestamp > 120);
  const value = useMemo(
    () => ({ state, stateError, refresh, local, update, reset, holdOf, stalled }),
    [state, stateError, refresh, local, update, reset, holdOf, stalled],
  );
  return <DemoCtx.Provider value={value}>{children}</DemoCtx.Provider>;
}

export function useDemo(): Ctx {
  const c = useContext(DemoCtx);
  if (!c) throw new Error("useDemo outside DemoProvider");
  return c;
}

/** Re-renders every second (for countdowns). */
export function useNow(): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}
