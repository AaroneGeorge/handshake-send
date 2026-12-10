import "server-only";
import { handshakeSendAbi, MAX_LOG_RANGE } from "@aevum-kit/aevum";
import { decodeEventLog, type Address, type Hex } from "viem";
import { deployBlock, explorer, isFork, publicClient } from "@/lib/server/chain";
import { fmt, invoiceById, invoiceIdFromRef, REASONS, reasonText, short, type FeedRow } from "@/lib/agent";
import { hsAddress, knownName, vendorBook } from "./server";

/**
 * Every HandshakeSend event since the deploy block, decoded, oldest first. On Aevum one Blockscout getLogs call;
 * on the fork (no explorer) eth_getLogs in <= 1,000-block chunks, scanned incrementally. Cached 3 s.
 */
export interface ChainLog {
  eventName: string;
  args: Record<string, unknown>;
  txHash: Hex;
  block: number;
  logIndex: number;
  at: number;
}

interface Cache {
  key: string;
  logs: ChainLog[];
  scannedTo: bigint; // fork: last block scanned
  fetchedAt: number;
  inflight: Promise<ChainLog[]> | null;
  blockTimes: Map<bigint, number>;
}

const g = globalThis as unknown as { __hsLogCache?: Cache };
const TTL_MS = 3_000;

function decode(topics: readonly (Hex | null)[], data: Hex): { eventName: string; args: Record<string, unknown> } | null {
  const t = topics.filter((x): x is Hex => Boolean(x));
  if (t.length === 0) return null;
  try {
    const d = decodeEventLog({ abi: handshakeSendAbi, topics: t as [Hex, ...Hex[]], data });
    return { eventName: d.eventName as string, args: (d.args ?? {}) as Record<string, unknown> };
  } catch {
    return null;
  }
}

async function fromBlockscout(address: Address): Promise<ChainLog[]> {
  const url = `${explorer}/api?module=logs&action=getLogs&address=${address}&fromBlock=${deployBlock}&toBlock=latest`;
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`explorer ${res.status}`);
  const body = (await res.json()) as {
    status: string;
    message: string;
    result: { topics: (Hex | null)[]; data: Hex; blockNumber: string; timeStamp: string; transactionHash: Hex; logIndex: string }[] | null;
  };
  if (!Array.isArray(body.result)) {
    if (/no (records|logs) found/i.test(body.message ?? "")) return [];
    throw new Error(`explorer: ${body.message}`);
  }
  const out: ChainLog[] = [];
  for (const r of body.result) {
    const d = decode(r.topics, r.data);
    if (!d) continue;
    out.push({
      ...d,
      txHash: r.transactionHash,
      block: Number(BigInt(r.blockNumber)),
      logIndex: r.logIndex && r.logIndex !== "0x" ? Number(BigInt(r.logIndex)) : 0,
      at: Number(BigInt(r.timeStamp)),
    });
  }
  return out;
}

async function scanFork(c: Cache, address: Address): Promise<ChainLog[]> {
  const head = await publicClient.getBlockNumber();
  const fresh: ChainLog[] = [];
  for (let start = c.scannedTo + 1n; start <= head; start += MAX_LOG_RANGE) {
    const stop = start + MAX_LOG_RANGE - 1n > head ? head : start + MAX_LOG_RANGE - 1n;
    const logs = await publicClient.getLogs({ address, fromBlock: start, toBlock: stop });
    for (const l of logs) {
      const d = decode(l.topics, l.data);
      if (!d || l.blockNumber === null) continue;
      let at = c.blockTimes.get(l.blockNumber);
      if (at === undefined) {
        at = Number((await publicClient.getBlock({ blockNumber: l.blockNumber })).timestamp);
        c.blockTimes.set(l.blockNumber, at);
      }
      fresh.push({ ...d, txHash: l.transactionHash!, block: Number(l.blockNumber), logIndex: l.logIndex ?? 0, at });
    }
    c.scannedTo = stop;
  }
  return [...c.logs, ...fresh];
}

export async function loadLogs(force = false): Promise<ChainLog[]> {
  const address = hsAddress();
  const key = `${isFork ? "fork" : "aevum"}:${address}`;
  if (!g.__hsLogCache || g.__hsLogCache.key !== key) {
    g.__hsLogCache = { key, logs: [], scannedTo: deployBlock - 1n, fetchedAt: 0, inflight: null, blockTimes: new Map() };
  }
  const c = g.__hsLogCache;
  if (!force && Date.now() - c.fetchedAt < TTL_MS) return c.logs;
  if (c.inflight) return c.inflight;
  c.inflight = (async () => {
    try {
      const logs = isFork || !explorer ? await scanFork(c, address) : await fromBlockscout(address);
      logs.sort((a, b) => a.block - b.block || a.logIndex - b.logIndex);
      c.logs = logs;
      c.fetchedAt = Date.now();
      return logs;
    } finally {
      c.inflight = null;
    }
  })();
  return c.inflight;
}

/** Called after a send so the next read sees the new events at once. */
export function invalidateLogs() {
  if (g.__hsLogCache) g.__hsLogCache.fetchedAt = 0;
}

// ------------------------------------------------------------------ the audit feed

const eq = (a: unknown, b: string | null | undefined) => typeof a === "string" && !!b && a.toLowerCase() === b.toLowerCase();

function who(addr: unknown): string {
  const a = String(addr);
  return knownName(a) ?? short(a);
}

/** How the owner sees a payee on an agent invoice: the vendor name if the ref says which invoice, plus a warning if
 *  the address is not the one saved for that vendor. */
function agentPayee(payee: string, ref: Hex): { label: string; invoice: string; mismatch: boolean } {
  const id = invoiceIdFromRef(ref);
  const inv = id ? invoiceById(id) : undefined;
  const saved = inv ? vendorBook().find((v) => v.name === inv.vendor) : undefined;
  const mismatch = Boolean(saved && !eq(payee, saved.address));
  const invoice = inv ? ` (invoice #${inv.id} "${inv.vendor}")` : "";
  const label = inv && !mismatch ? inv.vendor : who(payee);
  return { label, invoice, mismatch };
}

export interface FeedFilter {
  owner?: string | null;
  addr?: string | null;
}

/** One plain-language row per event, newest first. Keeps running context (mandate caps, payee caps, hold kinds). */
export function buildFeed(logs: ChainLog[], filter: FeedFilter = {}): FeedRow[] {
  const mandates = new Map<string, { perPayCap: bigint; dailyCap: bigint }>();
  const payeeCaps = new Map<string, bigint>();
  const holds = new Map<string, { kind: number; payer: string; receiver: string }>();
  const rows: (FeedRow & { parties: string[] })[] = [];

  for (const l of logs) {
    const a = l.args;
    const base = { event: l.eventName, txHash: l.txHash, at: l.at, block: l.block };
    let row: (FeedRow & { parties: string[] }) | null = null;
    switch (l.eventName) {
      case "MandateSet": {
        mandates.set(String(a.owner).toLowerCase(), { perPayCap: a.perPayCap as bigint, dailyCap: a.dailyCap as bigint });
        const until = new Date(Number(a.expiry) * 1000).toISOString().slice(11, 16);
        row = {
          ...base,
          reason: null,
          tone: "info",
          plain: `Mandate set: per payment ${fmt(a.perPayCap as bigint)}, 24 h cap ${fmt(a.dailyCap as bigint)}, budget ${fmt(a.budget as bigint)}, until ${until} UTC`,
          parties: [String(a.owner), String(a.agent)],
        };
        break;
      }
      case "MandateRevoked":
        row = { ...base, reason: null, tone: "bad", plain: "Mandate revoked: the agent can pay nothing", parties: [String(a.owner), String(a.agent)] };
        break;
      case "PayeeSet":
        payeeCaps.set(`${String(a.owner).toLowerCase()}:${String(a.payee).toLowerCase()}`, a.cap as bigint);
        row = {
          ...base,
          reason: null,
          tone: "good",
          plain: `${who(a.payee)} promoted to agent payee (L2), cap ${fmt(a.cap as bigint)}`,
          parties: [String(a.owner), String(a.payee)],
        };
        break;
      case "PayeeRemoved":
        row = { ...base, reason: null, tone: "info", plain: `${who(a.payee)} is no longer an agent payee`, parties: [String(a.owner), String(a.payee)] };
        break;
      case "AgentPaid": {
        const p = agentPayee(String(a.payee), a.invoiceRef as Hex);
        row = {
          ...base,
          reason: null,
          tone: "good",
          plain: `Paid ${p.label} ${fmt(a.amount as bigint)}${p.invoice}`,
          parties: [String(a.owner), String(a.agent), String(a.payee)],
        };
        break;
      }
      case "AgentHeld": {
        const code = Number(a.reason);
        const p = agentPayee(String(a.payee), a.invoiceRef as Hex);
        const cap = payeeCaps.get(`${String(a.owner).toLowerCase()}:${String(a.payee).toLowerCase()}`);
        const head = reasonText(code, { amount: a.amount as bigint, payeeCap: cap });
        const tail = code === 10 ? `: ${p.mismatch ? "" : `${p.label} `}${short(String(a.payee))} ${fmt(a.amount as bigint)}${p.invoice}` : `${p.invoice}`;
        row = {
          ...base,
          reason: REASONS[code] ?? String(code),
          tone: "warn",
          plain: `${head}${tail}${p.mismatch ? ". Address differs from the saved one" : ""}`,
          holdId: a.holdId as Hex,
          parties: [String(a.owner), String(a.agent), String(a.payee)],
        };
        break;
      }
      case "Refused": {
        const code = Number(a.reason);
        const m = mandates.get(String(a.owner).toLowerCase());
        const p = agentPayee(String(a.payee), a.invoiceRef as Hex);
        row = {
          ...base,
          reason: REASONS[code] ?? String(code),
          tone: "bad",
          plain: `${reasonText(code, { amount: a.amount as bigint, perPayCap: m?.perPayCap, dailyCap: m?.dailyCap })}${p.invoice}`,
          parties: [String(a.owner), String(a.agent), String(a.payee)],
        };
        break;
      }
      case "OwnerApproved": {
        const h = holds.get(String(a.holdId));
        row = {
          ...base,
          reason: null,
          tone: "info",
          plain: `You approved the request${h ? ` to ${short(h.receiver)}` : ""}: claim link sent to the saved contact`,
          holdId: a.holdId as Hex,
          parties: [String(a.owner), ...(h ? [h.receiver] : [])],
        };
        break;
      }
      case "HoldCreated": {
        holds.set(String(a.holdId), { kind: Number(a.kind), payer: String(a.payer), receiver: String(a.receiver) });
        if (Number(a.kind) === 1) break; // agent requests are shown by their AgentHeld row
        row = {
          ...base,
          reason: null,
          tone: "warn",
          plain: `Held: ${who(a.payer)} sent ${fmt(a.amount as bigint)} to ${who(a.receiver)}, waiting for the receiver to confirm`,
          holdId: a.holdId as Hex,
          parties: [String(a.payer), String(a.receiver)],
        };
        break;
      }
      case "PaidDirect":
        row = {
          ...base,
          reason: null,
          tone: "good",
          plain: `Paid ${who(a.receiver)} ${fmt(a.amount as bigint)} directly (handshaken, within the cap)`,
          holdId: a.holdId as Hex,
          parties: [String(a.sender), String(a.receiver)],
        };
        break;
      case "Released": {
        const h = holds.get(String(a.holdId));
        row = {
          ...base,
          reason: null,
          tone: "good",
          plain: `Released ${fmt(a.amount as bigint)} to ${who(a.receiver)}: the receiver confirmed with the code`,
          holdId: a.holdId as Hex,
          parties: [String(a.receiver), ...(h ? [h.payer] : [])],
        };
        break;
      }
      case "Cancelled": {
        const h = holds.get(String(a.holdId));
        const agent = h?.kind === 1;
        row = {
          ...base,
          reason: null,
          tone: "info",
          plain: agent
            ? `Cancelled the agent's request${h ? ` to ${short(h.receiver)}` : ""}: nothing paid, ${fmt(a.amount as bigint)} back in the budget`
            : `Cancelled: ${fmt(a.amount as bigint)} back to ${who(a.payer)}`,
          holdId: a.holdId as Hex,
          parties: [String(a.payer), ...(h ? [h.receiver] : [])],
        };
        break;
      }
      case "Refunded": {
        const h = holds.get(String(a.holdId));
        row = {
          ...base,
          reason: null,
          tone: "info",
          plain: `Expired and refunded: ${fmt(a.amount as bigint)} back to ${who(a.payer)}`,
          holdId: a.holdId as Hex,
          parties: [String(a.payer), ...(h ? [h.receiver] : [])],
        };
        break;
      }
      case "RefundOwed":
        row = {
          ...base,
          reason: null,
          tone: "warn",
          plain: `Refund of ${fmt(a.amount as bigint)} owed to ${who(a.payer)} (withdraw to collect)`,
          holdId: a.holdId as Hex,
          parties: [String(a.payer)],
        };
        break;
      case "OwedWithdrawn":
        row = { ...base, reason: null, tone: "info", plain: `${who(a.to)} withdrew an owed refund of ${fmt(BigInt(a.amount as bigint))}`, parties: [String(a.to)] };
        break;
      case "TrustSet":
        row = {
          ...base,
          reason: null,
          tone: "good",
          plain: `Handshake done: ${who(a.from)} now pays ${who(a.to)} directly up to ${fmt(a.cap as bigint)} (L1, 30 days)`,
          parties: [String(a.from), String(a.to)],
        };
        break;
      case "TrustRevoked":
        row = { ...base, reason: null, tone: "info", plain: `Trust ended: ${who(a.from)} to ${who(a.to)}`, parties: [String(a.from), String(a.to)] };
        break;
    }
    if (row) rows.push(row);
  }

  const wanted = [filter.owner, filter.addr].filter((x): x is string => Boolean(x));
  const kept = wanted.length ? rows.filter((r) => r.parties.some((p) => wanted.some((w) => eq(p, w)))) : rows;
  return kept.reverse().map(({ parties: _parties, ...r }) => r);
}
