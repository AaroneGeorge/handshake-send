import { erc20Abi, handshakeSendAbi } from "@aevum-kit/aevum";
import type { Address } from "viem";
import { chain, explorer, handshakeAddress, isFork, publicClient, relayerAccount, roleAccount, tokenAddress } from "@/lib/server/chain";
import { savedContacts } from "../../_relayer/demo";
import { recentHolds } from "../../_relayer/ops";
import { resetStatus } from "../../_relayer/reset";
import { decodeError, fail, json, rateLimited, recentTxs, relayerBalance } from "../../_relayer/rails";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MIN_RELAYER_WEI = 50_000_000_000_000_000n;

let cache: { at: number; body: unknown } | null = null;
let building: Promise<unknown> | null = null;

async function balances(addr: Address | undefined) {
  if (!addr) return null;
  const [tusd8, native] = await Promise.all([
    publicClient.readContract({ address: tokenAddress, abi: erc20Abi, functionName: "balanceOf", args: [addr] }),
    publicClient.getBalance({ address: addr }),
  ]);
  return { tusd8, native };
}

async function trustOf(from: Address | undefined, to: Address | undefined) {
  if (!from || !to || !handshakeAddress) return null;
  const [cap, until, live] = await publicClient.readContract({ address: handshakeAddress, abi: handshakeSendAbi, functionName: "trustOf", args: [from, to] });
  return { cap, until: Number(until), live };
}

async function build() {
  const alice = roleAccount("alice")?.address;
  const bob = roleAccount("bob")?.address;
  const mallory = roleAccount("mallory")?.address;
  const relayer = relayerAccount()?.address;
  const [ba, bb, bm, rb, tb, tm, holds, block] = await Promise.all([
    balances(alice),
    balances(bob),
    balances(mallory),
    relayerBalance(),
    trustOf(alice, bob),
    trustOf(alice, mallory),
    handshakeAddress ? recentHolds(30) : Promise.resolve([]),
    publicClient.getBlock({ blockTag: "latest" }),
  ]);
  return {
    network: isFork ? "fork" : "aevum",
    chainId: chain.id,
    contract: handshakeAddress,
    token: tokenAddress,
    explorer,
    now: Math.floor(Date.now() / 1000),
    roles: { alice: alice ?? null, bob: bob ?? null, mallory: mallory ?? null, relayer: relayer ?? null },
    balances: { alice: ba, bob: bb, mallory: bm },
    relayer: { address: relayer ?? null, native: rb, low: rb !== null && rb < MIN_RELAYER_WEI },
    trust: { bob: tb, mallory: tm },
    contacts: savedContacts(),
    holds,
    txs: recentTxs(),
    reset: resetStatus(),
    lastBlock: { number: block.number, timestamp: Number(block.timestamp) },
  };
}

/** GET /api/demo/state: role addresses, balances, relayer gas, trust Alice→Bob / Alice→Mallory, recent holds, tx log. */
export async function GET(req: Request) {
  if (rateLimited(req, 120, "get")) return fail("Too many requests. Wait a minute.", 429, "RateLimited");
  try {
    if (!cache || Date.now() - cache.at > 2_000) {
      building ??= build().finally(() => (building = null));
      const body = await building;
      cache = { at: Date.now(), body };
    }
    return json(cache.body);
  } catch (e) {
    const d = decodeError(e);
    return fail(d.plain, d.status === 422 ? 503 : d.status, d.code);
  }
}
