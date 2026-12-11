import "server-only";
import { erc20Abi, handshakeSendAbi } from "@aevum-kit/aevum";
import { type Address, type Hex } from "viem";
import { explorer, isFork, publicClient, tokenAddress } from "@/lib/server/chain";
import {
  invoiceById,
  invoiceIdFromRef,
  REASONS,
  reasonText,
  type AgentState,
  type Level,
  type MandateView,
  type PayeeRow,
  type PendingRequest,
} from "@/lib/agent";
import { loadLogs, type ChainLog } from "./logs";
import { claimCode, claimPath, hsAddress, knownName, roleAddress, vendorBook } from "./server";

const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

interface HoldView {
  payer: Address;
  amount: bigint;
  receiver: Address;
  expiry: number;
  createdAt: number;
  state: number;
  kind: number;
  codeCommit: Hex;
}

/** Holds that are Released, Cancelled or Refunded never change again: read them once, not on every 3 s poll. */
const closedHolds = new Map<string, HoldView>();

async function getHold(holdId: Hex): Promise<HoldView> {
  const key = holdId.toLowerCase();
  const done = closedHolds.get(key);
  if (done) return done;
  const h = (await publicClient.readContract({ address: hsAddress(), abi: handshakeSendAbi, functionName: "getHold", args: [holdId] })) as unknown as HoldView;
  const view = { ...h, expiry: Number(h.expiry), createdAt: Number(h.createdAt), state: Number(h.state), kind: Number(h.kind) };
  if (view.state >= 2) closedHolds.set(key, view);
  return view;
}

/** Agent requests of `owner` that are still Held (waiting for the owner, or approved and waiting for the receiver). */
export async function pendingRequests(owner: Address, logs?: ChainLog[]): Promise<PendingRequest[]> {
  const all = logs ?? (await loadLogs());
  const held = all.filter((l) => l.eventName === "AgentHeld" && eq(String(l.args.owner), owner));
  const book = vendorBook();
  const out: PendingRequest[] = [];
  await Promise.all(
    held.map(async (l) => {
      const holdId = l.args.holdId as Hex;
      const h = await getHold(holdId);
      if (h.state !== 1) return;
      const ref = l.args.invoiceRef as Hex;
      const id = invoiceIdFromRef(ref);
      const inv = id ? invoiceById(id) : undefined;
      const saved = inv ? (book.find((v) => v.name === inv.vendor)?.address ?? null) : null;
      const code = Number(l.args.reason);
      const approved = h.codeCommit !== `0x${"0".repeat(64)}`;
      out.push({
        holdId,
        payee: h.receiver,
        amount: h.amount.toString(),
        invoiceId: id,
        vendor: inv?.vendor ?? null,
        savedAddress: saved,
        mismatch: Boolean(saved && !eq(saved, h.receiver)),
        reason: REASONS[code] ?? String(code),
        plain: reasonText(code, { amount: h.amount }),
        approved,
        claimLink: approved ? claimPath(holdId, await claimCode(holdId)) : null,
        expiry: h.expiry,
        txHash: l.txHash,
      });
    }),
  );
  return out.sort((a, b) => b.expiry - a.expiry);
}

/** "Unknown, looks like Bob Design" for an address sharing the first and last 3 hex digits with a saved one. */
function lookalikeOf(addr: Address): string | null {
  const a = addr.toLowerCase();
  const v = vendorBook().find((x) => {
    const b = x.address.toLowerCase();
    return b !== a && a.slice(2, 5) === b.slice(2, 5) && a.slice(-3) === b.slice(-3);
  });
  return v ? `Unknown, looks like ${v.name}` : null;
}

export async function agentState(): Promise<AgentState> {
  const owner = roleAddress("alice");
  const agent = roleAddress("agent");
  const hs = hsAddress();
  const block = await publicClient.getBlock();
  const now = Number(block.timestamp);
  const base: AgentState = {
    network: isFork ? "fork" : "aevum",
    explorer: Boolean(explorer),
    now,
    owner,
    agent,
    vendorBook: vendorBook(),
    ownerBalance: "0",
    ownerAllowance: "0",
    mandate: null,
    payees: [],
    pending: [],
  };
  if (!owner) return { ...base, error: "Alice's key is not configured on the server." };

  const logs = await loadLogs();
  const [mo, balance, allowance] = await Promise.all([
    publicClient.readContract({ address: hs, abi: handshakeSendAbi, functionName: "mandateOf", args: [owner] }),
    publicClient.readContract({ address: tokenAddress, abi: erc20Abi, functionName: "balanceOf", args: [owner] }),
    publicClient.readContract({ address: tokenAddress, abi: erc20Abi, functionName: "allowance", args: [owner, hs] }),
  ]);
  const [m, spent24h, spendable] = mo as unknown as [
    { agent: Address; perPayCap: bigint; dailyCap: bigint; budgetLeft: bigint; expiry: number; epoch: number; revoked: boolean },
    bigint,
    bigint,
  ];

  let mandate: MandateView | null = null;
  if (m.agent !== "0x0000000000000000000000000000000000000000") {
    const set = [...logs].reverse().find((l) => l.eventName === "MandateSet" && eq(String(l.args.owner), owner) && Number(l.args.epoch) === Number(m.epoch));
    mandate = {
      agent: m.agent,
      perPayCap: m.perPayCap.toString(),
      dailyCap: m.dailyCap.toString(),
      budgetLeft: m.budgetLeft.toString(),
      budget: set ? String(set.args.budget) : null,
      expiry: Number(m.expiry),
      epoch: Number(m.epoch),
      revoked: m.revoked,
      live: !m.revoked && Number(m.expiry) > now,
      spent24h: spent24h.toString(),
      spendable: spendable.toString(),
    };
  }

  // Contacts: the vendor book, plus every address Alice has a trust, payee or agent request with.
  const contacts = new Map<string, Address>();
  for (const v of vendorBook()) contacts.set(v.address.toLowerCase(), v.address);
  const lookalike = roleAddress("mallory"); // invoice #2's pay-to address, listed so the owner sees it is L0
  if (lookalike) contacts.set(lookalike.toLowerCase(), lookalike);
  for (const l of logs) {
    const a = l.args;
    let addr: unknown = null;
    if (l.eventName === "TrustSet" && eq(String(a.from), owner)) addr = a.to;
    else if (l.eventName === "PayeeSet" && eq(String(a.owner), owner)) addr = a.payee;
    else if (l.eventName === "AgentHeld" && eq(String(a.owner), owner)) addr = a.payee;
    if (typeof addr === "string") contacts.set(addr.toLowerCase(), addr as Address);
  }
  const payees: PayeeRow[] = await Promise.all(
    [...contacts.values()].map(async (address) => {
      const [t, p] = await Promise.all([
        publicClient.readContract({ address: hs, abi: handshakeSendAbi, functionName: "trust", args: [owner, address] }),
        publicClient.readContract({ address: hs, abi: handshakeSendAbi, functionName: "payees", args: [owner, address] }),
      ]);
      const [tCap, tUntil] = t as unknown as [bigint, number];
      const [pCap, pUntil] = p as unknown as [bigint, number];
      const l1 = Number(tUntil) > now;
      const l2 = Number(pUntil) > now;
      const level: Level = l2 ? "L2" : l1 ? "L1" : "L0";
      return {
        name: knownName(address) ?? lookalikeOf(address) ?? "Unknown address",
        address,
        level,
        trustCap: l1 ? tCap.toString() : null,
        trustUntil: l1 ? Number(tUntil) : null,
        payeeCap: l2 ? pCap.toString() : null,
        payeeUntil: l2 ? Number(pUntil) : null,
      };
    }),
  );
  const known = new Set(vendorBook().map((v) => v.address.toLowerCase()));
  payees.sort((a, b) => (known.has(a.address.toLowerCase()) ? 0 : 1) - (known.has(b.address.toLowerCase()) ? 0 : 1));

  return {
    ...base,
    ownerBalance: (balance as bigint).toString(),
    ownerAllowance: (allowance as bigint).toString(),
    mandate,
    payees,
    pending: await pendingRequests(owner, logs),
  };
}
