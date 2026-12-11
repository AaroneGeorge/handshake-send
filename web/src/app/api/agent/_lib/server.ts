import "server-only";
import { handshakeSendAbi } from "@aevum-kit/aevum";
import { NextResponse } from "next/server";
import {
  BaseError,
  ContractFunctionRevertedError,
  encodeAbiParameters,
  keccak256,
  type Address,
  type Hex,
  type TransactionReceipt,
} from "viem";
import {
  chain,
  handshakeAddress,
  isFork,
  publicClient,
  roleAccount,
  serial,
  walletFor,
  type Role,
} from "@/lib/server/chain";
import { VENDOR, type InvoicePayee } from "@/lib/agent";

/** Server side of the agent console: role lookups, one send path, and contract errors in plain words. */

export class ApiError extends Error {
  constructor(
    public status: number,
    public plain: string,
    public code = "Error",
  ) {
    super(plain);
  }
}

export function hsAddress(): Address {
  if (!handshakeAddress) throw new ApiError(503, "HandshakeSend is not deployed on this network yet.", "NotDeployed");
  return handshakeAddress;
}

const ROLE_NAME: Record<Role, string> = { alice: "Alice", bob: "Bob", mallory: "Mallory", agent: "The agent" };

/** Fork only, when MALLORY_KEY is not set: the public address of Mallory's lookalike of Bob (0x204E…A5B5). */
const FORK_LOOKALIKE = "0x204ED2f9F3350B1Dfd5EcEAF2B2C81Db34c5A5B5" as Address;

export function roleAddress(role: Role): Address | null {
  if (role === "mallory") {
    const fallback = process.env.MALLORY_ADDRESS?.trim();
    if (roleAccount("mallory")) return roleAccount("mallory")!.address;
    if (fallback && /^0x[0-9a-fA-F]{40}$/.test(fallback)) return fallback as Address;
    return isFork ? FORK_LOOKALIKE : null;
  }
  return roleAccount(role)?.address ?? null;
}

export function requireRole(role: Role): Address {
  const a = roleAddress(role);
  if (!a) throw new ApiError(503, `${ROLE_NAME[role]}'s key is not configured on the server.`, "NoKey");
  return a;
}

/** The owner's saved vendor book: vendor name -> the address they paid before. */
export function vendorBook(): { name: string; address: Address }[] {
  const bob = roleAddress("bob");
  return bob ? [{ name: VENDOR, address: bob }] : [];
}

export function payeeFor(payTo: InvoicePayee): Address {
  if (payTo === "vendor") return requireRole("bob");
  const m = roleAddress("mallory");
  if (!m) throw new ApiError(503, "The lookalike address for invoice #2 is not configured (MALLORY_KEY).", "NoKey");
  return m;
}

/** Display name for an address the owner knows, else null. */
export function knownName(addr: string): string | null {
  const a = addr.toLowerCase();
  for (const v of vendorBook()) if (v.address.toLowerCase() === a) return v.name;
  if (roleAddress("alice")?.toLowerCase() === a) return "Alice";
  if (roleAddress("agent")?.toLowerCase() === a) return "the agent";
  return null;
}

// ------------------------------------------------------------------ errors

const ERROR_PLAIN: Record<string, string> = {
  BadParams: "The contract refused these values.",
  NotHandshaken: "Do a handshake with this address first",
  NoMandate: "No mandate: set one first.",
  NotPayer: "Only Alice, the owner of this request, can do this.",
  NotHeld: "Already settled: this request is no longer pending.",
  AlreadyApproved: "Already approved: the claim link was sent.",
  NotAgent: "No mandate: the agent can pay nothing. Set one first.",
  SigExpired: "The agent's consent signature expired. Try again.",
  BadSigner: "The agent key's consent signature did not match.",
  Expired: "This request has expired.",
  TransferFailed: "The token transfer failed.",
};

export function errorName(error: unknown): string | null {
  if (!(error instanceof BaseError)) return null;
  const revert = error.walk((e) => e instanceof ContractFunctionRevertedError);
  if (revert instanceof ContractFunctionRevertedError) return revert.data?.errorName ?? revert.reason ?? "Reverted";
  return null;
}

export function toApiError(error: unknown, overrides: Record<string, string> = {}): ApiError {
  if (error instanceof ApiError) return error;
  const name = errorName(error);
  if (name) return new ApiError(422, overrides[name] ?? ERROR_PLAIN[name] ?? `The contract refused: ${name}`, name);
  const msg = error instanceof BaseError ? `${error.shortMessage} ${error.details ?? ""}` : error instanceof Error ? error.message : String(error);
  if (/insufficient funds/i.test(msg)) return new ApiError(422, "Not enough tQDAY for gas in this wallet.", "NoGas");
  if (/fetch failed|ECONNREFUSED|timed? ?out|HTTP request failed/i.test(msg)) return new ApiError(503, "The chain RPC is not answering. Try again.", "RpcDown");
  console.error("[agent]", error);
  return new ApiError(500, "Something went wrong. Try again.", "Internal");
}

export function fail(error: unknown, overrides?: Record<string, string>) {
  const e = toApiError(error, overrides);
  return NextResponse.json({ error: e.code, plain: e.plain }, { status: e.status });
}

/** JSON with bigint -> string. */
export function ok(data: unknown) {
  return new NextResponse(JSON.stringify(data, (_k, v) => (typeof v === "bigint" ? v.toString() : v)), {
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

export async function readBody(req: Request): Promise<Record<string, unknown>> {
  const text = await req.text();
  if (text.length > 8_192) throw new ApiError(413, "Request too large.", "TooLarge");
  if (!text.trim()) return {};
  try {
    const v = JSON.parse(text);
    return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  } catch {
    throw new ApiError(400, "Body must be JSON.", "BadJson");
  }
}

// ------------------------------------------------------------------ sending

export interface Sent {
  txHash: Hex;
  receipt: TransactionReceipt | null; // null = not confirmed within 30 s (still pending)
  result: unknown;
}

/**
 * Send one HandshakeSend call as a demo role: simulate first (a revert costs no gas and comes back as a plain
 * error), then a legacy tx through the shared serial queue, then wait up to 30 s for the receipt.
 */
export async function sendAs(role: Role, functionName: string, args: readonly unknown[]): Promise<Sent> {
  const acct = roleAccount(role);
  if (!acct) throw new ApiError(503, `${ROLE_NAME[role]}'s key is not configured on the server.`, "NoKey");
  const address = hsAddress();
  return serial(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sim = (await publicClient.simulateContract({ account: acct, address, abi: handshakeSendAbi, functionName, args } as any)) as {
      result: unknown;
    };
    const txHash = await walletFor(acct).writeContract({
      account: acct,
      chain,
      address,
      abi: handshakeSendAbi,
      functionName,
      args,
      type: "legacy",
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
    let receipt: TransactionReceipt | null = null;
    try {
      receipt = await publicClient.waitForTransactionReceipt({ hash: txHash, timeout: 30_000 });
    } catch {
      receipt = null;
    }
    if (receipt && receipt.status !== "success") throw new ApiError(422, "The transaction reverted on chain.", "Reverted");
    return { txHash, receipt, result: sim.result };
  });
}

// ------------------------------------------------------------------ claim codes

/**
 * The pairing code for an approved agent request. Derived from Alice's signature over the hold id: fresh per request,
 * known only to the server that holds Alice's key, and the same after a restart (so the claim link can be shown again).
 */
export async function claimCode(holdId: Hex): Promise<Hex> {
  const alice = roleAccount("alice");
  if (!alice) throw new ApiError(503, "Alice's key is not configured on the server.", "NoKey");
  const sig = await alice.signMessage({ message: `Handshake Send claim code for ${holdId}` });
  return keccak256(sig);
}

export function codeCommit(holdId: Hex, code: Hex): Hex {
  return keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32" }], [holdId, code]));
}

export function claimPath(holdId: Hex, code: Hex): string {
  return `/claim/${holdId}#c=${code}`;
}

export async function chainNow(): Promise<bigint> {
  return (await publicClient.getBlock()).timestamp;
}
