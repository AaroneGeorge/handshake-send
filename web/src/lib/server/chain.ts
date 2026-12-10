import "server-only";
import {
  createPublicClient,
  createWalletClient,
  http,
  isHex,
  type Address,
  type Chain,
  type Hex,
  type PublicClient,
  type WalletClient,
} from "viem";
import { nonceManager, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { aevumFork, aevumTestnet } from "@aevum-kit/aevum";
import aevumDeployment from "../../../../deployments/aevum.json";
import forkDeployment from "../../../../deployments/fork.json";

/**
 * Server-side chain config and the demo role keys. Shared by every API route.
 *
 * HS_NETWORK = "aevum" (default, chain 44005) or "fork" (`make fork`, chain 440050 on 127.0.0.1:8555).
 * Contract addresses come from deployments/<network>.json (committed, public); HANDSHAKE_ADDRESS overrides it.
 * Keys come only from env vars and never leave the server:
 *   RELAYER_PRIVATE_KEY  submits deposit / accept / cancelWithSig / refund and pays their gas
 *   ALICE_KEY, BOB_KEY, MALLORY_KEY, AGENT_KEY  demo roles (testnet burners with cents of tUSD8)
 */
export type Role = "alice" | "bob" | "mallory" | "agent";
export const ROLES: Role[] = ["alice", "bob", "mallory", "agent"];

type Deployment = { network: string; chainId: number; token: string; handshakeSend: string | null; deployBlock: number | null };

const networkKey = (process.env.HS_NETWORK ?? "aevum").trim() === "fork" ? "fork" : "aevum";
const deployment = (networkKey === "fork" ? forkDeployment : aevumDeployment) as Deployment;

export const chain: Chain = networkKey === "fork" ? aevumFork : aevumTestnet;
export const isFork = networkKey === "fork";
export const rpcUrl = process.env.HS_RPC_URL?.trim() || chain.rpcUrls.default.http[0];
export const explorer = isFork ? null : "https://explorer-test.qday.info";

export const tokenAddress = deployment.token as Address;
export const handshakeAddress = (process.env.HANDSHAKE_ADDRESS?.trim() || deployment.handshakeSend || null) as Address | null;
export const deployBlock = BigInt(process.env.HANDSHAKE_DEPLOY_BLOCK?.trim() || deployment.deployBlock || 0);

export const publicClient: PublicClient = createPublicClient({ chain, transport: http(rpcUrl) });

function keyFrom(name: string): Hex | null {
  const raw = process.env[name]?.trim();
  if (!raw) return null;
  const k = (raw.startsWith("0x") ? raw : `0x${raw}`) as Hex;
  return isHex(k) && k.length === 66 ? k : null;
}

const accounts = new Map<string, PrivateKeyAccount | null>();
function account(envName: string): PrivateKeyAccount | null {
  if (!accounts.has(envName)) {
    const k = keyFrom(envName);
    accounts.set(envName, k ? privateKeyToAccount(k, { nonceManager }) : null);
  }
  return accounts.get(envName) ?? null;
}

const ROLE_ENV: Record<Role, string> = { alice: "ALICE_KEY", bob: "BOB_KEY", mallory: "MALLORY_KEY", agent: "AGENT_KEY" };

export function roleAccount(role: Role): PrivateKeyAccount | null {
  return account(ROLE_ENV[role]);
}

export function relayerAccount(): PrivateKeyAccount | null {
  return account("RELAYER_PRIVATE_KEY");
}

export function walletFor(acct: PrivateKeyAccount): WalletClient {
  return createWalletClient({ account: acct, chain, transport: http(rpcUrl) });
}

/** Public addresses of the demo roles (no keys), for the UI. */
export function roleAddresses(): Record<Role, Address | null> {
  return Object.fromEntries(ROLES.map((r) => [r, roleAccount(r)?.address ?? null])) as Record<Role, Address | null>;
}

/**
 * One serial queue for every transaction the server sends (one nonce owner per key, no collisions).
 * The server runs as ONE long-lived Node process (`next start` in Docker), so in-memory queues and limits hold.
 */
let queue: Promise<unknown> = Promise.resolve();
export function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}
