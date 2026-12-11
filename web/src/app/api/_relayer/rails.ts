import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { NextResponse } from "next/server";
import {
  BaseError,
  ContractFunctionRevertedError,
  HttpRequestError,
  InvalidInputRpcError,
  InvalidParamsRpcError,
  TimeoutError,
  WaitForTransactionReceiptTimeoutError,
  encodeFunctionData,
  keccak256,
  type Abi,
  type Address,
  type Hex,
} from "viem";
import { nonceManager, type PrivateKeyAccount } from "viem/accounts";
import { handshakeSendAbi } from "@aevum-kit/aevum";
import {
  chain,
  handshakeAddress,
  isFork,
  publicClient,
  relayerAccount,
  serial,
  walletFor,
} from "@/lib/server/chain";
import { errorPlain, HOLD_STATE, longAddr, tokenErrorPlain } from "@/lib/handshake";

/**
 * Relayer rails shared by every Handshake Send route. The relayer only ever builds calldata for deposit, accept,
 * cancelWithSig and refund on our contract (plus the demo's token transferWithAuthorization for Bob's return).
 *
 * In-memory state (rate limits, in-flight map, cached results, tx log) lives in this one long-lived Node process.
 */

export const MAX_BODY_BYTES = 8 * 1024;
const PER_IP_PER_MINUTE = 30;
const DEMO_PER_IP_PER_MINUTE = 10;
const MAX_TX_PER_DAY = 400; // every tx this process sends, all callers, per UTC day
const RESET_RESERVE = 30; // the last 30 of those are kept for Reset demo, so a reset can always run
const MAX_TX_PER_MINUTE = 40;
const PER_IP_PER_DAY = 60; // POSTs to /api/demo/* and /api/agent/* per client IP per UTC day (each sends at most one tx; Reset is once a minute)
const LIMIT_PLAIN = "The demo relayer has hit its limit; try again later";
const IP_DAY_PLAIN = "Daily demo limit reached for your connection; try again tomorrow";
const MIN_RELAYER_WEI = 50_000_000_000_000_000n; // 0.05 tQDAY
const FORCED_GAS = 300_000n;
const MAX_GAS_PRICE_WEI = 10_000_000_000n; // 10 gwei; Aevum runs at about 1 gwei
const GAS_PRICE_PLAIN = "The network's gas price is unusually high right now; please try again later";

// ------------------------------------------------------------------ responses

export class Refusal extends Error {
  constructor(
    public plain: string,
    public status = 422,
    public code = "Refused",
    public extra: Record<string, unknown> = {},
  ) {
    super(plain);
  }
}

export const fail = (plain: string, status = 400, code = "BadRequest") =>
  NextResponse.json({ error: code, plain }, { status });

export function failFrom(e: unknown) {
  if (e instanceof Refusal) return NextResponse.json({ error: e.code, plain: e.plain, ...e.extra }, { status: e.status });
  const d = decodeError(e);
  return NextResponse.json({ error: d.code, plain: d.plain }, { status: d.status });
}

/** JSON-safe: bigints become decimal strings. */
export function json(data: unknown, status = 200) {
  return new NextResponse(JSON.stringify(data, (_k, v) => (typeof v === "bigint" ? v.toString() : v)), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

// ------------------------------------------------------------------ request rails

/** Token bucket per client IP: 30 requests a minute, refilled continuously. */
const buckets = new Map<string, { tokens: number; at: number }>();
export function rateLimited(req: Request, perMinute = PER_IP_PER_MINUTE, scope = "post"): boolean {
  const key = `${scope}:${clientIp(req)}`;
  const now = Date.now();
  const b = buckets.get(key) ?? { tokens: perMinute, at: now };
  b.tokens = Math.min(perMinute, b.tokens + ((now - b.at) / 60_000) * perMinute);
  b.at = now;
  const limited = b.tokens < 1;
  if (!limited) b.tokens -= 1;
  buckets.set(key, b);
  if (buckets.size > 10_000) for (const [k, v] of buckets) if (now - v.at > 120_000) buckets.delete(k);
  return limited;
}

/** Per-IP daily cap on the POSTs that make the relayer sign and send, so one visitor can't use up the day's budget. */
let ipDay = "";
const ipCounts = new Map<string, number>();
export function takeIpDaily(req: Request) {
  const day = new Date().toISOString().slice(0, 10);
  if (day !== ipDay) {
    ipDay = day;
    ipCounts.clear();
  }
  const ip = clientIp(req);
  const n = ipCounts.get(ip) ?? 0;
  if (n >= PER_IP_PER_DAY) throw new Refusal(IP_DAY_PLAIN, 429, "DailyLimit");
  ipCounts.set(ip, n + 1);
}

/**
 * Clients can write any X-Forwarded-For; only the last entry (appended by our own proxy) is trusted. On the public
 * host, the Tailscale Funnel sidecar in front of the app OVERWRITES X-Forwarded-For with the real visitor IP
 * (verified on that server), so the last entry is the visitor there. Elsewhere set TRUSTED_IP_HEADER.
 */
export function clientIp(req: Request): string {
  const trusted = process.env.TRUSTED_IP_HEADER?.trim().toLowerCase();
  if (trusted) return req.headers.get(trusted)?.split(",")[0]?.trim() || "unknown";
  const xff = req.headers.get("x-forwarded-for");
  if (xff) return xff.split(",").at(-1)?.trim() || "unknown";
  return req.headers.get("x-real-ip")?.trim() || "unknown";
}

/** Rate limit + size limit + JSON parse. Throws a Refusal the route turns into a response. */
/** /api/demo/* signs with the demo keys: an extra, tighter per-IP limit (10 a minute) on top of readBody's. */
export async function readDemoBody(req: Request): Promise<Record<string, unknown>> {
  if (rateLimited(req, DEMO_PER_IP_PER_MINUTE, "demo")) throw new Refusal(LIMIT_PLAIN, 429, "RateLimited");
  takeIpDaily(req);
  return readBody(req);
}

export async function readBody(req: Request): Promise<Record<string, unknown>> {
  if (rateLimited(req)) throw new Refusal("Too many requests. Wait a minute and try again.", 429, "RateLimited");
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MAX_BODY_BYTES) throw new Refusal("Request too large.", 413, "TooLarge");
  const text = await req.text();
  if (text.length > MAX_BODY_BYTES) throw new Refusal("Request too large.", 413, "TooLarge");
  try {
    const body = JSON.parse(text || "{}");
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
    return body as Record<string, unknown>;
  } catch {
    throw new Refusal("Invalid JSON.", 400, "BadRequest");
  }
}

// ------------------------------------------------------------------ chain readiness

export function contract(): Address {
  if (!handshakeAddress) throw new Refusal("The HandshakeSend contract is not deployed on this network yet.", 503, "NotDeployed");
  return handshakeAddress;
}

let balCache: { at: number; wei: bigint } | null = null;
export async function relayerBalance(): Promise<bigint | null> {
  const acct = relayerAccount();
  if (!acct) return null;
  if (balCache && Date.now() - balCache.at < 10_000) return balCache.wei;
  const wei = await publicClient.getBalance({ address: acct.address });
  balCache = { at: Date.now(), wei };
  return wei;
}

export async function relayer() {
  const acct = relayerAccount();
  if (!acct) throw new Refusal("The relayer is not configured on this server.", 503, "RelayerDown");
  let wei: bigint | null;
  try {
    wei = await relayerBalance();
  } catch (e) {
    throw new Refusal(decodeError(e).plain, 503, "RpcDown");
  }
  if (wei !== null && wei < MIN_RELAYER_WEI)
    throw new Refusal("The relayer is low on gas (under 0.05 tQDAY), so it is not sending right now. Try again later.", 503, "RelayerLow");
  return acct;
}

// ------------------------------------------------------------------ errors

export interface Decoded {
  status: number;
  code: string;
  plain: string;
}

const RPC_BUSY_PLAIN = "The network rejected the request; please try again in a moment";

/**
 * RPC failures about the network, not the request. Aevum's RPC gateway answers -32000 with "dial tcp …: connection
 * refused" when its backend node is briefly unreachable, which viem reports as InvalidInputRpcError ("Missing or
 * invalid parameters") and does not retry by itself. Contract reverts are never transient.
 */
export function isTransientRpc(e: unknown): boolean {
  if (!(e instanceof BaseError)) return e instanceof Error && /fetch failed|ECONNREFUSED|ECONNRESET|socket hang up/i.test(e.message);
  if (e.walk((x) => x instanceof ContractFunctionRevertedError)) return false;
  if (e.walk((x) => x instanceof HttpRequestError || x instanceof TimeoutError || x instanceof InvalidParamsRpcError)) return true;
  const msg = `${e.message} ${e.details ?? ""}`;
  if (/connection refused|ECONNREFUSED|ECONNRESET|fetch failed|timed? ?out|nonce too low|bad gateway|service unavailable/i.test(msg)) return true;
  return Boolean(e.walk((x) => x instanceof InvalidInputRpcError));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const TRANSIENT_RETRY_MS = 1_500;
const TRANSIENT_BACKOFF_MS = [1_500, 3_000, 6_000]; // up to 3 retries per send (simulate and before broadcast together)
const RETRY_BUDGET_MS = 11_000; // never hold the serial queue longer than this for retries
const shortOf = (e: unknown) => (e instanceof BaseError ? e.shortMessage : e instanceof Error ? e.message : String(e));

export function decodeError(e: unknown, ctx: { receiver?: string; state?: string } = {}): Decoded {
  if (e instanceof Refusal) return { status: e.status, code: e.code, plain: e.plain };
  if (e instanceof BaseError) {
    const revert = e.walk((x) => x instanceof ContractFunctionRevertedError);
    if (revert instanceof ContractFunctionRevertedError) {
      const name = revert.data?.errorName;
      if (name && name !== "Error") {
        const receiver = ctx.receiver ? longAddr(ctx.receiver) : undefined;
        return { status: 422, code: name, plain: errorPlain(name, { ...ctx, receiver }) };
      }
      const reason = revert.reason ?? "";
      const t = tokenErrorPlain(reason);
      if (t) return { status: 422, code: "TokenRefused", plain: t };
      if (reason) return { status: 422, code: "Reverted", plain: reason };
    }
    const msg = `${e.message} ${e.details ?? ""}`;
    if (/insufficient funds/i.test(msg))
      return { status: 503, code: "RelayerOutOfGas", plain: "The relayer is out of gas (tQDAY). Try again later." };
    const t = tokenErrorPlain(msg);
    if (t) return { status: 422, code: "TokenRefused", plain: t };
    if (e.walk((x) => x instanceof HttpRequestError || x instanceof TimeoutError) || /fetch failed|ECONNREFUSED/i.test(msg))
      return { status: 503, code: "RpcDown", plain: "The chain's RPC is not answering. Try again in a minute." };
    // Any other RPC error (never the raw "Missing or invalid parameters" text from the node).
    console.error("[relayer] rpc", e.shortMessage, e.details ?? "");
    return { status: 503, code: "RpcBusy", plain: RPC_BUSY_PLAIN };
  }
  if (e instanceof Error && /fetch failed|ECONNREFUSED/i.test(e.message))
    return { status: 503, code: "RpcDown", plain: "The chain's RPC is not answering. Try again in a minute." };
  console.error("[relayer]", e);
  return { status: 500, code: "Internal", plain: "Something went wrong on the server. Try again." };
}

// ------------------------------------------------------------------ holds

export interface ChainHold {
  payer: Address;
  amount: bigint;
  receiver: Address;
  expiry: number;
  createdAt: number;
  state: number;
  stateName: string;
  kind: number;
  trustCap: bigint;
  codeCommit: Hex;
}

export async function readHold(holdId: Hex): Promise<ChainHold> {
  const h = await publicClient.readContract({ address: contract(), abi: handshakeSendAbi, functionName: "getHold", args: [holdId] });
  return {
    payer: h.payer,
    amount: h.amount,
    receiver: h.receiver,
    expiry: Number(h.expiry),
    createdAt: Number(h.createdAt),
    state: Number(h.state),
    stateName: HOLD_STATE[Number(h.state)] ?? "Unknown",
    kind: Number(h.kind),
    trustCap: h.trustCap,
    codeCommit: h.codeCommit,
  };
}

// ------------------------------------------------------------------ tx log and per-hold hashes (memory)

export interface TxEntry {
  at: number;
  event: string;
  /** Absent on progress lines (status "info"). */
  hash?: Hex;
  status: "confirmed" | "reverted" | "pending" | "dropped" | "info";
  holdId?: Hex;
}

const txLog: TxEntry[] = [];
export function logTx(e: TxEntry) {
  const i = e.hash ? txLog.findIndex((x) => x.hash === e.hash) : -1;
  if (i >= 0) txLog[i] = e;
  else txLog.unshift(e);
  if (txLog.length > 100) txLog.length = 100;
}
export const recentTxs = () => txLog.slice(0, 50);

export type HoldTxs = Partial<Record<"deposit" | "accept" | "cancel" | "refund", Hex>> & { failed?: Hex[] };
const holdTxs = new Map<string, HoldTxs>();
export function holdTxsOf(holdId: Hex): HoldTxs {
  return holdTxs.get(holdId.toLowerCase()) ?? {};
}
export function recordHoldTx(holdId: Hex, kind: keyof Omit<HoldTxs, "failed"> | "failed", hash: Hex) {
  const cur = { ...holdTxsOf(holdId) };
  if (kind === "failed") cur.failed = [...(cur.failed ?? []), hash];
  else cur[kind] = hash;
  holdTxs.set(holdId.toLowerCase(), cur);
}

// ------------------------------------------------------------------ idempotency

/** One promise per key: concurrent identical calls share it; a successful result is kept and returned again. */
const inflight = new Map<string, Promise<unknown>>();
const done = new Map<string, unknown>();
export function cachedResult<T>(key: string): T | undefined {
  return done.get(key) as T | undefined;
}
export async function once<T>(key: string, fn: () => Promise<T>): Promise<T> {
  if (done.has(key)) return done.get(key) as T;
  const running = inflight.get(key);
  if (running) return running as Promise<T>;
  const p = fn()
    .then((r) => {
      // A reverted tx is not a result worth repeating: the next identical call may simulate and send again.
      if ((r as { status?: string } | null)?.status !== "reverted") done.set(key, r);
      if (done.size > 2000) done.delete(done.keys().next().value as string);
      return r;
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

// ------------------------------------------------------------------ send

export interface SendResult {
  txHash: Hex;
  status: "confirmed" | "reverted" | "pending";
  result?: unknown;
}

interface SendArgs {
  address: Address;
  abi: Abi;
  functionName: string;
  args: readonly unknown[];
  /** Tx strip label (or one computed from the simulation result). */
  event: string;
  label?: (result: unknown) => string;
  holdId?: Hex;
  /** Skip simulation and send with a fixed gas limit, so a reverting tx lands on chain (demo only). */
  force?: boolean;
  ctx?: { receiver?: string; state?: string };
  /** Sender. Default: the relayer (checked for gas first). Demo roles send their own txs (e.g. revokeTrust). */
  from?: PrivateKeyAccount;
}

/** Txs sent inside withReserve() (Reset demo) may use the last RESET_RESERVE of the day's budget. */
const reserveCtx = new AsyncLocalStorage<boolean>();
export function withReserve<T>(fn: () => Promise<T>): Promise<T> {
  return reserveCtx.run(true, fn);
}

/**
 * Process-wide send budget: at most 400 txs per UTC day and 40 per rolling minute, whoever asks. Ordinary sends stop
 * at 370; the last 30 are for Reset demo.
 */
let budgetDay = "";
let sentToday = 0;
const sentTimes: number[] = [];
function takeSendBudget(reserved: boolean) {
  const now = Date.now();
  const day = new Date(now).toISOString().slice(0, 10);
  if (day !== budgetDay) {
    budgetDay = day;
    sentToday = 0;
  }
  while (sentTimes.length && now - sentTimes[0] > 60_000) sentTimes.shift();
  const dayCap = reserved ? MAX_TX_PER_DAY : MAX_TX_PER_DAY - RESET_RESERVE;
  if (sentToday >= dayCap || sentTimes.length >= MAX_TX_PER_MINUTE) throw new Refusal(LIMIT_PLAIN, 429, "RelayerLimit");
  sentToday++;
  sentTimes.push(now);
}

/**
 * On Aevum, never pay what a misbehaving RPC suggests: above 10 gwei the send is refused, otherwise the tx carries a
 * fixed legacy gasPrice of min(RPC price, cap). A local fork keeps whatever price anvil suggests.
 */
async function cappedGasPrice(): Promise<bigint | undefined> {
  if (isFork) return undefined;
  const price = await publicClient.getGasPrice();
  if (price > MAX_GAS_PRICE_WEI) {
    console.warn(`[relayer] gas price ${price} wei is above the ${MAX_GAS_PRICE_WEI} wei cap; refusing to send`);
    throw new Refusal(GAS_PRICE_PLAIN, 503, "GasPriceHigh");
  }
  return price < MAX_GAS_PRICE_WEI ? price : MAX_GAS_PRICE_WEI;
}

const DROP_CHECK_MS = 25_000;
const AFTER_REBROADCAST_MS = 20_000;

async function receiptWithin(hash: Hex, ms: number) {
  try {
    return await publicClient.waitForTransactionReceipt({ hash, timeout: ms, pollingInterval: 1_000 });
  } catch (e) {
    if (!(e instanceof WaitForTransactionReceiptTimeoutError)) console.error("[relayer] receipt", e instanceof Error ? e.message : e);
    return null;
  }
}

async function knownToNode(hash: Hex): Promise<boolean> {
  try {
    return Boolean(await publicClient.getTransaction({ hash }));
  } catch {
    return false;
  }
}

/**
 * Simulate (unless forced), sign locally and broadcast a legacy tx through the one serial queue, then wait for the
 * receipt. A revert in simulation becomes a Refusal with the plain-language reason (HTTP 422) and costs no gas.
 * If after 25 s there is no receipt and the node does not know the tx (dropped), the same signed tx is rebroadcast
 * once; if it is still unknown, the nonce manager is reset and the caller gets a plain "dropped, retry" error.
 */
export async function send(a: SendArgs): Promise<SendResult> {
  const reserved = reserveCtx.getStore() === true;
  const acct = a.from ?? (await relayer());
  const call = { address: a.address, abi: a.abi, functionName: a.functionName, args: a.args } as const;
  const resetNonce = () => nonceManager.reset({ address: acct.address, chainId: chain.id });
  let result: unknown;
  const { hash, raw } = await serial(async () => {
    // Aevum's RPC gateway sometimes refuses for a few seconds. Back off 1.5, 3 and 6 s, all within RETRY_BUDGET_MS of
    // this job, so other requests in the queue wait at most about 11 s for it.
    const started = Date.now();
    let retries = 0;
    const backoff = async (what: string, e: unknown): Promise<boolean> => {
      const wait = TRANSIENT_BACKOFF_MS[retries];
      if (wait === undefined || !isTransientRpc(e) || Date.now() - started + wait > RETRY_BUDGET_MS) return false;
      retries++;
      console.warn(`[relayer] transient RPC error (${what}), retry ${retries} in ${wait} ms:`, shortOf(e));
      await sleep(wait);
      return true;
    };

    if (!a.force) {
      for (;;) {
        try {
          result = await simulate(call, acct.address);
          break;
        } catch (e) {
          if (await backoff("simulate", e)) continue; // again, on the chain's state as it is then
          const d = decodeError(e, a.ctx);
          throw new Refusal(d.plain, d.status, d.code);
        }
      }
    }
    const wallet = walletFor(acct);
    const data = encodeFunctionData({ abi: a.abi, functionName: a.functionName, args: a.args });
    takeSendBudget(reserved);
    let signed: Hex | null = null;
    const signAndSend = async () => {
      signed = null;
      const gasPrice = await cappedGasPrice();
      const req = await wallet.prepareTransactionRequest({
        account: acct,
        chain,
        to: a.address,
        data,
        type: "legacy",
        ...(gasPrice !== undefined ? { gasPrice } : {}),
        ...(a.force ? { gas: FORCED_GAS } : {}),
      });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      signed = (await wallet.signTransaction(req as any)) as Hex;
      return { hash: await publicClient.sendRawTransaction({ serializedTransaction: signed }), raw: signed };
    };
    let nonceRetried = false;
    for (;;) {
      try {
        return await signAndSend();
      } catch (e) {
        const nonceError = e instanceof BaseError && /nonce/i.test(e.message);
        // The broadcast itself failed on the network: the node may have taken it anyway, so send the very same signed
        // tx again rather than a new one with the next nonce (which could pay twice).
        const raw = signed as Hex | null;
        if (raw && !nonceError && isTransientRpc(e)) {
          console.warn("[relayer] broadcast failed on the network, sending the same tx again:", shortOf(e));
          await sleep(TRANSIENT_RETRY_MS);
          try {
            return { hash: await publicClient.sendRawTransaction({ serializedTransaction: raw }), raw };
          } catch (e2) {
            if (e2 instanceof BaseError && /already known|nonce too low/i.test(`${e2.message} ${e2.details ?? ""}`))
              return { hash: keccak256(raw), raw };
            resetNonce();
            throw e2;
          }
        }
        // The nonce manager counts locally. Re-read the chain's pending nonce only when it is proven wrong: a nonce
        // error (another process used this key), or a send that failed after a nonce was handed out (else the next
        // tx would leave a gap and never mine). A dropped tx resets it below. Then try again: once on a nonce error,
        // and with backoff on a transient RPC failure before anything was broadcast (nonce, gas price and gas are
        // all read again).
        resetNonce();
        if (nonceError && !nonceRetried) {
          nonceRetried = true;
          continue;
        }
        if (await backoff("send", e)) continue;
        throw e;
      }
    }
  });
  if (!a.from) balCache = null;
  const event = a.label ? a.label(result) : a.event;
  logTx({ at: Date.now(), event, hash, status: "pending", holdId: a.holdId });

  let receipt = await receiptWithin(hash, DROP_CHECK_MS);
  if (!receipt) {
    if (!(await knownToNode(hash))) {
      console.warn("[relayer] tx unknown to the node after 25 s, rebroadcasting", hash);
      try {
        await publicClient.sendRawTransaction({ serializedTransaction: raw });
      } catch (e) {
        console.warn("[relayer] rebroadcast", e instanceof Error ? e.message.split("\n")[0] : e);
      }
      receipt = await receiptWithin(hash, AFTER_REBROADCAST_MS);
      if (!receipt && !(await knownToNode(hash))) {
        resetNonce();
        logTx({ at: Date.now(), event: `${event} (dropped by the network)`, hash, status: "dropped", holdId: a.holdId });
        throw new Refusal("The network dropped the transaction; please retry.", 503, "Dropped");
      }
    } else {
      receipt = await receiptWithin(hash, 5_000);
    }
  }
  const status: SendResult["status"] = !receipt ? "pending" : receipt.status === "success" ? "confirmed" : "reverted";
  logTx({ at: Date.now(), event: status === "reverted" ? `${event} (reverted on chain)` : event, hash, status, holdId: a.holdId });
  return { txHash: hash, status, result };
}

export const handshakeAbi = handshakeSendAbi as Abi;

/**
 * eth_call against the pending block: its timestamp is "now", like the block the tx will land in. (An idle chain's
 * latest block can be minutes old, which would misjudge expiry and signature windows.) Falls back to latest if
 * the RPC does not serve pending.
 */
async function simulate(call: { address: Address; abi: Abi; functionName: string; args: readonly unknown[] }, account: Address) {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (await publicClient.simulateContract({ ...(call as any), account, blockTag: "pending" })).result as unknown;
  } catch (e) {
    if (e instanceof BaseError && e.walk((x) => x instanceof ContractFunctionRevertedError)) throw e;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (await publicClient.simulateContract({ ...(call as any), account })).result as unknown;
  }
}
