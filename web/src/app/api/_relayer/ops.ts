import "server-only";
import { isAddress, parseAbiItem, parseSignature, type Address, type Hex } from "viem";
import { eip3009Abi } from "@aevum-kit/aevum";
import { chain, deployBlock, publicClient, tokenAddress } from "@/lib/server/chain";
import {
  computeCommit,
  computeHoldId,
  computeNonce,
  DEMO_MAX_AMOUNT,
  DUST,
  isBytes32,
  MAX_AUTH_WINDOW_S,
  type HoldParams,
} from "@/lib/handshake";
import {
  contract,
  handshakeAbi,
  holdTxsOf,
  cachedResult,
  once,
  readHold,
  recordHoldTx,
  Refusal,
  send,
  type ChainHold,
  type SendResult,
} from "./rails";
import { handshakeSendAbi } from "@aevum-kit/aevum";

/** The relayed operations: deposit, accept, cancelWithSig, refund. Used by the public API and the demo API. */

export interface AuthSig {
  validAfter: bigint;
  validBefore: bigint;
  v: number;
  r: Hex;
  s: Hex;
}

let bounds: { min: number; max: number } | null = null;
async function timeoutBounds() {
  if (!bounds) {
    const c = contract();
    const [min, max] = await Promise.all([
      publicClient.readContract({ address: c, abi: handshakeSendAbi, functionName: "minTimeout" }),
      publicClient.readContract({ address: c, abi: handshakeSendAbi, functionName: "maxTimeout" }),
    ]);
    bounds = { min: Number(min), max: Number(max) };
  }
  return bounds;
}

export function holdIdOf(p: HoldParams): Hex {
  return computeHoldId(contract(), chain.id, p);
}

export function splitSig(sig: Hex): { v: number; r: Hex; s: Hex } {
  const { v, r, s, yParity } = parseSignature(sig);
  return { v: v !== undefined ? Number(v) : 27 + (yParity ?? 0), r, s };
}

/** Checks a hold request (amount within the demo cap, timeout in bounds, short auth window). Throws a Refusal. */
export async function checkHoldParams(p: HoldParams, codeCommit: Hex, auth: AuthSig) {
  if (!isAddress(p.sender) || !isAddress(p.receiver)) throw new Refusal("Sender and receiver must be addresses.", 400);
  if (p.amount < DUST) throw new Refusal("The smallest payment is 0.01 tUSD8.", 400, "BadParams");
  if (p.amount > DEMO_MAX_AMOUNT) throw new Refusal("This demo relays at most 1.00 tUSD8 per payment.", 400, "BadParams");
  if (p.trustCap > DEMO_MAX_AMOUNT * 100n) throw new Refusal("The trust cap is too large.", 400, "BadParams");
  if (!isBytes32(codeCommit) || codeCommit === `0x${"0".repeat(64)}`) throw new Refusal("Missing code commitment.", 400);
  const { min, max } = await timeoutBounds();
  if (p.timeout < min || p.timeout > max)
    throw new Refusal(`The timeout must be between ${min} s and ${Math.round(max / 3600)} h.`, 400, "BadParams");
  const now = BigInt(Math.floor(Date.now() / 1000));
  if (auth.validBefore <= now) throw new Refusal("The payment signature already expired. Sign again.", 422, "SigExpired");
  if (auth.validBefore > now + BigInt(MAX_AUTH_WINDOW_S))
    throw new Refusal("The payment signature may be valid for at most 15 minutes.", 400, "BadParams");
}

export interface HoldResult {
  holdId: Hex;
  mode: "held" | "direct";
  txHash: Hex | null;
  status: string;
}

export async function relayDeposit(p: HoldParams, codeCommit: Hex, auth: AuthSig): Promise<HoldResult> {
  await checkHoldParams(p, codeCommit, auth);
  const holdId = holdIdOf(p);
  return once(`hold:${holdId}`, async () => {
    const existing = await readHold(holdId);
    if (existing.state !== 0) {
      // Idempotent: the same signed payment was already submitted.
      return {
        holdId,
        mode: existing.state === 2 && existing.expiry === existing.createdAt ? "direct" : "held",
        txHash: holdTxsOf(holdId).deposit ?? null,
        status: "confirmed",
      } as HoldResult;
    }
    const r = await send({
      address: contract(),
      abi: handshakeAbi,
      functionName: "deposit",
      args: [p, codeCommit, auth],
      event: "Deposit",
      label: (res) => ((res as [Hex, boolean] | undefined)?.[1] ? "Paid direct (trusted pair)" : "Held for the receiver"),
      holdId,
    });
    recordHoldTx(holdId, "deposit", r.txHash);
    if (r.status === "reverted")
      throw new Refusal("The payment transaction reverted on chain; nothing moved. Please try again.", 422, "Reverted", {
        txHash: r.txHash,
      });
    rememberHold(holdId, p.receiver, p.sender);
    // The mode is what the chain now says, not a guess: confirmed → read the hold; still pending → the simulation.
    let direct = Boolean((r.result as [Hex, boolean] | undefined)?.[1]);
    if (r.status === "confirmed") {
      const h = await readHold(holdId);
      if (h.state !== 0) direct = h.state === 2 && h.expiry === h.createdAt;
    }
    return { holdId, mode: direct ? "direct" : "held", txHash: r.txHash, status: r.status };
  });
}

export async function relayAccept(holdId: Hex, code: Hex, deadline: bigint, signature: Hex, opts: { force?: boolean; key?: string } = {}) {
  const key = opts.key ?? `accept:${holdId}`;
  const prior = cachedResult<SendResult>(key);
  if (prior) return prior;
  const hold = await readHold(holdId);
  assertHeld(hold);
  // A reverted tx still publishes its calldata. Never broadcast a real pairing code unless simulation passed:
  // a forced (unsimulated) accept is allowed only with a code that does NOT match the hold's commitment.
  if (opts.force && computeCommit(holdId, code).toLowerCase() === hold.codeCommit.toLowerCase())
    throw new Refusal("Refused: a forced accept may never carry the real pairing code (it would be public on chain).", 422, "ForceWithCode");
  return once(key, async () => {
    const r = await send({
      address: contract(),
      abi: handshakeAbi,
      functionName: "accept",
      args: [holdId, code, deadline, signature],
      event: opts.force ? "Accept without the code" : "Released: receiver accepted",
      holdId,
      force: opts.force,
      ctx: { receiver: hold.receiver },
    });
    recordHoldTx(holdId, r.status === "reverted" ? "failed" : "accept", r.txHash);
    return r;
  });
}

export async function relayCancel(holdId: Hex, deadline: bigint, signature: Hex) {
  const prior = cachedResult<SendResult>(`cancel:${holdId}`);
  if (prior) return prior;
  const hold = await readHold(holdId);
  assertHeld(hold);
  return once(`cancel:${holdId}`, async () => {
    const r = await send({
      address: contract(),
      abi: handshakeAbi,
      functionName: "cancelWithSig",
      args: [holdId, deadline, signature],
      event: "Cancelled by sender",
      holdId,
    });
    recordHoldTx(holdId, "cancel", r.txHash);
    return r;
  });
}

export async function relayRefund(holdId: Hex) {
  const prior = cachedResult<SendResult>(`refund:${holdId}`);
  if (prior) return prior;
  const hold = await readHold(holdId);
  assertHeld(hold);
  if (Date.now() / 1000 < hold.expiry) throw new Refusal("Not expired yet: a refund is possible only after the timeout.", 422, "NotExpired");
  return once(`refund:${holdId}`, async () => {
    const r = await send({ address: contract(), abi: handshakeAbi, functionName: "refund", args: [holdId], event: "Refunded after timeout", holdId });
    recordHoldTx(holdId, "refund", r.txHash);
    return r;
  });
}

/** Demo only: a relayed EIP-3009 transferWithAuthorization (Bob returns test funds to Alice). */
export async function relayTransfer(
  from: Address,
  to: Address,
  value: bigint,
  validAfter: bigint,
  validBefore: bigint,
  nonce: Hex,
  sig: Hex,
  event = "Bob returned test funds to Alice",
) {
  const { v, r, s } = splitSig(sig);
  return send({
    address: tokenAddress,
    abi: eip3009Abi,
    functionName: "transferWithAuthorization",
    args: [from, to, value, validAfter, validBefore, nonce, v, r, s],
    event,
  });
}

export function assertHeld(h: ChainHold) {
  if (h.state === 0) throw new Refusal("No payment with this id exists on this network.", 404, "NotFound");
  if (h.state !== 1) throw new Refusal(`Already settled: ${h.stateName.toLowerCase()}.`, 422, "NotHeld");
}

// ------------------------------------------------------------------ hold index (for inboxes)

const known = new Map<string, { holdId: Hex; receiver: Address; payer?: Address; seenAt: number }>();
function rememberHold(holdId: Hex, receiver: Address, payer?: Address) {
  const k = known.get(holdId.toLowerCase());
  if (!k) known.set(holdId.toLowerCase(), { holdId, receiver, payer, seenAt: Date.now() });
  else if (payer && !k.payer) k.payer = payer;
}

const holdCreated = parseAbiItem(
  "event HoldCreated(bytes32 indexed holdId, address indexed payer, address indexed receiver, uint96 amount, uint40 expiry, uint8 kind)",
);
const paidDirect = parseAbiItem("event PaidDirect(bytes32 indexed holdId, address indexed sender, address indexed receiver, uint96 amount)");

let scannedTo: bigint | null = null;
let scanning: Promise<void> | null = null;
let lastScan = 0;

/** Incremental log scan (≤1,000 blocks per call, Aevum's limit) so holds made by other clients show up too. */
async function scan() {
  if (Date.now() - lastScan < 3_000) return;
  if (scanning) return scanning;
  scanning = (async () => {
    try {
      const head = await publicClient.getBlockNumber();
      let from = scannedTo === null ? (deployBlock > 0n ? deployBlock : head > 5000n ? head - 5000n : 0n) : scannedTo + 1n;
      // With a known deploy block, read every log since it (the reset needs the full set). Without one, never a huge
      // backfill on a public RPC.
      if (deployBlock === 0n && head - from > 20_000n) from = head - 20_000n;
      for (let start = from; start <= head; start += 1000n) {
        const end = start + 999n > head ? head : start + 999n;
        const logs = await publicClient.getLogs({ address: contract(), events: [holdCreated, paidDirect], fromBlock: start, toBlock: end });
        for (const l of logs) {
          const a = l.args as { holdId?: Hex; receiver?: Address; payer?: Address; sender?: Address };
          if (a.holdId && a.receiver) {
            rememberHold(a.holdId, a.receiver, a.payer ?? a.sender);
            const t = holdTxsOf(a.holdId);
            if (!t.deposit && l.transactionHash) recordHoldTx(a.holdId, "deposit", l.transactionHash);
          }
        }
        scannedTo = end;
      }
      lastScan = Date.now();
    } catch (e) {
      console.error("[holds] scan", e instanceof Error ? e.message : e);
    } finally {
      scanning = null;
    }
  })();
  return scanning;
}

export interface HoldView extends ChainHold {
  holdId: Hex;
  direct: boolean;
  secondsLeft: number;
  txs: ReturnType<typeof holdTxsOf>;
}

export function holdView(holdId: Hex, h: ChainHold): HoldView {
  return {
    holdId,
    ...h,
    direct: h.state === 2 && h.expiry === h.createdAt && h.kind === 0,
    secondsLeft: h.state === 1 ? Math.max(0, h.expiry - Math.floor(Date.now() / 1000)) : 0,
    txs: holdTxsOf(holdId),
  };
}

/** Every hold still Held whose payer is `payer`, from all logs since the deploy block (not only the recent ones). */
export async function openHoldsOf(payer: Address): Promise<HoldView[]> {
  await scan();
  const mine = [...known.values()].filter((k) => !k.payer || k.payer.toLowerCase() === payer.toLowerCase());
  const views = await Promise.all(mine.map(async (k) => holdView(k.holdId, await readHold(k.holdId))));
  return views.filter((v) => v.state === 1 && v.payer.toLowerCase() === payer.toLowerCase());
}

/** The most recent holds (newest first) with live chain state, optionally only those to `receivers`. */
export async function recentHolds(limit = 30): Promise<HoldView[]> {
  await scan();
  const items = [...known.values()].sort((a, b) => b.seenAt - a.seenAt).slice(0, limit);
  const views = await Promise.all(items.map(async (k) => holdView(k.holdId, await readHold(k.holdId))));
  return views.filter((v) => v.state !== 0).sort((a, b) => b.createdAt - a.createdAt);
}
