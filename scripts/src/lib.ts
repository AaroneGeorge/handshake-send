/**
 * Shared plumbing for the Handshake Send on-chain runs (fund, e2e, attacks, return-funds).
 *
 * Env:
 *   HS_NETWORK          aevum (default, chain 44005) | fork (`make fork`, chain 440050)
 *   HS_RPC_URL          optional RPC override (e.g. http://127.0.0.1:8556 for a private fork)
 *   HANDSHAKE_ADDRESS   optional override of deployments/<network>.json "handshakeSend"
 *   RELAYER_PRIVATE_KEY, ALICE_KEY, BOB_KEY, AGENT_KEY, MALLORY_KEY   role keys (never printed)
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  createWalletClient,
  encodeAbiParameters,
  encodeFunctionData,
  formatUnits,
  http,
  isAddress,
  isHex,
  keccak256,
  parseAbi,
  parseEventLogs,
  parseSignature,
  parseUnits,
  toHex,
  type Abi,
  type Address,
  type Chain,
  type Hex,
  type TransactionReceipt,
} from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import {
  aevumFork,
  aevumTestnet,
  eip3009Abi,
  erc20Abi,
  handshakeSendAbi,
  receiveWithAuthorizationTypes,
  tusd8Domain,
} from "@aevum-kit/aevum";

// ------------------------------------------------------------------ network

const here = dirname(fileURLToPath(import.meta.url));
export const repoRoot = resolve(here, "../..");

export function fail(msg: string): never {
  console.error(`\nERROR: ${msg}\n`);
  process.exit(2);
}

type Deployment = { network: string; chainId: number; token: string; handshakeSend: string | null; deployBlock: number | null };

const rawNetwork = (process.env.HS_NETWORK ?? "aevum").trim();
if (rawNetwork !== "aevum" && rawNetwork !== "fork") fail(`HS_NETWORK must be "aevum" or "fork", got "${rawNetwork}".`);
export const network = rawNetwork as "aevum" | "fork";
export const isLive = network === "aevum";

const deployment = JSON.parse(
  readFileSync(resolve(repoRoot, "deployments", `${network}.json`), "utf8"),
) as Deployment;

export const chain: Chain = network === "fork" ? aevumFork : aevumTestnet;
export const rpcUrl = process.env.HS_RPC_URL?.trim() || chain.rpcUrls.default.http[0];
export const token = deployment.token as Address;

const hsRaw = process.env.HANDSHAKE_ADDRESS?.trim() || deployment.handshakeSend || "";
export const handshake = (isAddress(hsRaw) ? hsRaw : null) as Address | null;

/** The HandshakeSend address, or a clear exit when it is not configured. */
export function requireHandshake(): Address {
  if (!handshake) {
    fail(
      `No HandshakeSend address for network "${network}". Fill "handshakeSend" in deployments/${network}.json ` +
        `or set HANDSHAKE_ADDRESS=0x...`,
    );
  }
  return handshake;
}

export const publicClient = createPublicClient({
  chain,
  transport: http(rpcUrl, { retryCount: 3, timeout: 30_000 }),
  pollingInterval: isLive ? 1_000 : 250,
});

export function txLink(hash: string | null | undefined): string {
  if (!hash) return "";
  return isLive ? `https://explorer-test.qday.info/tx/${hash}` : "(fork)";
}

export function mdTxLink(hash: string | null | undefined): string {
  if (!hash) return "";
  return isLive ? `[${hash.slice(0, 10)}…](https://explorer-test.qday.info/tx/${hash})` : `\`${hash.slice(0, 10)}…\``;
}

// ------------------------------------------------------------------ roles

export type Role = "relayer" | "alice" | "bob" | "agent" | "mallory";
const ROLE_ENV: Record<Role, string> = {
  relayer: "RELAYER_PRIVATE_KEY",
  alice: "ALICE_KEY",
  bob: "BOB_KEY",
  agent: "AGENT_KEY",
  mallory: "MALLORY_KEY",
};

const accounts = new Map<Role, PrivateKeyAccount>();

export function roleAccount(role: Role): PrivateKeyAccount {
  const cached = accounts.get(role);
  if (cached) return cached;
  const name = ROLE_ENV[role];
  const raw = process.env[name]?.trim();
  if (!raw) fail(`Missing ${name} (the ${role} key). Load the role keys into the environment first.`);
  const key = (raw.startsWith("0x") ? raw : `0x${raw}`) as Hex;
  if (!isHex(key) || key.length !== 66) fail(`${name} is not a 32-byte hex private key.`);
  const acct = privateKeyToAccount(key);
  accounts.set(role, acct);
  return acct;
}

/** Checks every listed role key up front, so a run never stops half-way for a missing key. */
export function requireRoles(roles: Role[]): Record<Role, PrivateKeyAccount> {
  const missing = roles.filter((r) => !process.env[ROLE_ENV[r]]?.trim()).map((r) => ROLE_ENV[r]);
  if (missing.length) fail(`Missing role key(s): ${missing.join(", ")}.`);
  return Object.fromEntries(roles.map((r) => [r, roleAccount(r)])) as Record<Role, PrivateKeyAccount>;
}

export function walletFor(acct: PrivateKeyAccount) {
  return createWalletClient({ account: acct, chain, transport: http(rpcUrl, { retryCount: 3, timeout: 30_000 }) });
}

export function nameOf(addr: Address): string {
  for (const [role, acct] of accounts) if (acct.address.toLowerCase() === addr.toLowerCase()) return role;
  return addr;
}

// ------------------------------------------------------------------ token helpers

export const DECIMALS = 6;
export const usd = (s: string) => parseUnits(s, DECIMALS);
export const fmtUsd = (v: bigint) => formatUnits(v, DECIMALS);

export const tokenAbi = [
  ...erc20Abi,
  ...eip3009Abi,
  ...parseAbi([
    "function nonces(address owner) view returns (uint256)",
    "function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s)",
  ]),
] as const;

export async function tusd8Balance(addr: Address): Promise<bigint> {
  return publicClient.readContract({ address: token, abi: tokenAbi, functionName: "balanceOf", args: [addr] });
}

export async function blockTime(): Promise<bigint> {
  return (await publicClient.getBlock({ blockTag: "latest" })).timestamp;
}

// ------------------------------------------------------------------ hashing (mirrors the contract views)

export function newCode(): Hex {
  return toHex(crypto.getRandomValues(new Uint8Array(32)));
}
export const newSalt = newCode;

export type HoldParams = {
  sender: Address;
  receiver: Address;
  amount: bigint;
  timeout: number;
  trustCap: bigint;
  salt: Hex;
};

export function holdIdOf(p: HoldParams, hs: Address = requireHandshake()): Hex {
  return keccak256(
    encodeAbiParameters(
      [
        { type: "address" },
        { type: "uint256" },
        { type: "address" },
        { type: "address" },
        { type: "uint96" },
        { type: "uint40" },
        { type: "uint96" },
        { type: "bytes32" },
      ],
      [hs, BigInt(chain.id), p.sender, p.receiver, p.amount, p.timeout, p.trustCap, p.salt],
    ),
  );
}

export function commitOf(holdId: Hex, code: Hex): Hex {
  return keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32" }], [holdId, code]));
}

export function nonceOf(holdId: Hex, codeCommit: Hex): Hex {
  return keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32" }], [holdId, codeCommit]));
}

/** Asserts once that the off-chain hashing equals the contract's computeHoldId / computeCommit / computeNonce. */
export async function verifyHashing(): Promise<void> {
  const hs = requireHandshake();
  const code = await publicClient.getCode({ address: hs });
  if (!code || code === "0x") fail(`No contract code at HandshakeSend ${hs} on ${network} (${rpcUrl}).`);
  const chainId = await publicClient.getChainId();
  if (chainId !== chain.id) fail(`RPC ${rpcUrl} is chain ${chainId}, expected ${chain.id} for HS_NETWORK=${network}.`);
  const p: HoldParams = {
    sender: "0x00000000000000000000000000000000000000a1",
    receiver: "0x00000000000000000000000000000000000000b2",
    amount: 123_456n,
    timeout: 3600,
    trustCap: 250_000n,
    salt: newSalt(),
  };
  const c = newCode();
  const id = holdIdOf(p);
  const onId = await publicClient.readContract({ address: hs, abi: handshakeSendAbi, functionName: "computeHoldId", args: [p] });
  const commit = commitOf(id, c);
  const onCommit = await publicClient.readContract({ address: hs, abi: handshakeSendAbi, functionName: "computeCommit", args: [id, c] });
  const onNonce = await publicClient.readContract({ address: hs, abi: handshakeSendAbi, functionName: "computeNonce", args: [id, commit] });
  if (onId !== id || onCommit !== commit || onNonce !== nonceOf(id, commit)) {
    fail("Off-chain holdId / commit / nonce differ from the contract views. Is the ABI or address stale?");
  }
}

// ------------------------------------------------------------------ signatures

export type Vrs = { v: number; r: Hex; s: Hex };
function vrs(sig: Hex): Vrs {
  const p = parseSignature(sig);
  return { v: Number(p.v ?? BigInt(p.yParity + 27)), r: p.r, s: p.s };
}

export function handshakeDomain(override: { chainId?: number; verifyingContract?: Address } = {}) {
  return {
    name: "HandshakeSend",
    version: "1",
    chainId: override.chainId ?? chain.id,
    verifyingContract: override.verifyingContract ?? requireHandshake(),
  } as const;
}

/** EIP-3009 ReceiveWithAuthorization from the sender to the HandshakeSend contract. */
export async function sign3009Receive(
  from: PrivateKeyAccount,
  m: { to: Address; value: bigint; validAfter: bigint; validBefore: bigint; nonce: Hex },
): Promise<Vrs> {
  const sig = await from.signTypedData({
    domain: tusd8Domain(chain.id, token),
    types: receiveWithAuthorizationTypes,
    primaryType: "ReceiveWithAuthorization",
    message: { from: from.address, ...m },
  });
  return vrs(sig);
}

const transferWithAuthorizationTypes = {
  TransferWithAuthorization: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" },
    { name: "validBefore", type: "uint256" },
    { name: "nonce", type: "bytes32" },
  ],
} as const;

export async function sign3009Transfer(
  from: PrivateKeyAccount,
  m: { to: Address; value: bigint; validAfter: bigint; validBefore: bigint; nonce: Hex },
): Promise<Vrs> {
  const sig = await from.signTypedData({
    domain: tusd8Domain(chain.id, token),
    types: transferWithAuthorizationTypes,
    primaryType: "TransferWithAuthorization",
    message: { from: from.address, ...m },
  });
  return vrs(sig);
}

export async function signAccept(
  signer: PrivateKeyAccount,
  m: { holdId: Hex; payer: Address; receiver: Address; amount: bigint; code: Hex; deadline: bigint },
  domain: { chainId?: number; verifyingContract?: Address } = {},
): Promise<Hex> {
  return signer.signTypedData({
    domain: handshakeDomain(domain),
    types: {
      Accept: [
        { name: "holdId", type: "bytes32" },
        { name: "payer", type: "address" },
        { name: "receiver", type: "address" },
        { name: "token", type: "address" },
        { name: "amount", type: "uint256" },
        { name: "code", type: "bytes32" },
        { name: "deadline", type: "uint64" },
      ],
    },
    primaryType: "Accept",
    message: { ...m, token },
  });
}

export async function signCancel(signer: PrivateKeyAccount, m: { holdId: Hex; deadline: bigint }): Promise<Hex> {
  return signer.signTypedData({
    domain: handshakeDomain(),
    types: { Cancel: [{ name: "holdId", type: "bytes32" }, { name: "deadline", type: "uint64" }] },
    primaryType: "Cancel",
    message: m,
  });
}

export async function signBind(signer: PrivateKeyAccount, m: { owner: Address; agent: Address; deadline: bigint }): Promise<Hex> {
  return signer.signTypedData({
    domain: handshakeDomain(),
    types: {
      Bind: [
        { name: "owner", type: "address" },
        { name: "agent", type: "address" },
        { name: "deadline", type: "uint64" },
      ],
    },
    primaryType: "Bind",
    message: m,
  });
}

/** EIP-2612 permit on tUSD8 (hard-coded domain: the token's eip712Domain() reverts). */
export async function signPermit(
  owner: PrivateKeyAccount,
  m: { spender: Address; value: bigint; deadline: bigint },
): Promise<{ deadline: bigint } & Vrs> {
  const nonce = await publicClient.readContract({ address: token, abi: tokenAbi, functionName: "nonces", args: [owner.address] });
  const sig = await owner.signTypedData({
    domain: tusd8Domain(chain.id, token),
    types: {
      Permit: [
        { name: "owner", type: "address" },
        { name: "spender", type: "address" },
        { name: "value", type: "uint256" },
        { name: "nonce", type: "uint256" },
        { name: "deadline", type: "uint256" },
      ],
    },
    primaryType: "Permit",
    message: { owner: owner.address, spender: m.spender, value: m.value, nonce, deadline: m.deadline },
  });
  return { deadline: m.deadline, ...vrs(sig) };
}

// ------------------------------------------------------------------ transactions

export type Call = { address: Address; abi: Abi | readonly unknown[]; functionName: string; args?: readonly unknown[] };

export type TxResult = {
  hash: Hex;
  status: "success" | "reverted";
  receipt: TransactionReceipt;
  events: string[];
  gasUsed: bigint;
};

/** Fixed gas for transactions we expect to revert: enough to reach the revert, and the tx lands on chain. */
export const REVERT_GAS = 300_000n;

const gasSpent = new Map<string, bigint>();
export function gasReport(): Record<string, string> {
  return Object.fromEntries([...gasSpent].map(([who, wei]) => [who, formatUnits(wei, 18)]));
}

async function legacyGasPrice(): Promise<bigint> {
  return publicClient.getGasPrice();
}

async function finish(from: PrivateKeyAccount, hash: Hex): Promise<TxResult> {
  const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 120_000 });
  const fee = receipt.gasUsed * (receipt.effectiveGasPrice ?? 0n);
  const who = nameOf(from.address);
  gasSpent.set(who, (gasSpent.get(who) ?? 0n) + fee);
  return { hash, status: receipt.status, receipt, events: decodeEvents(receipt), gasUsed: receipt.gasUsed };
}

/** Sends a call that must succeed (legacy tx). Throws with the decoded revert if the estimate fails or it reverts. */
export async function send(from: PrivateKeyAccount, call: Call): Promise<TxResult> {
  const wallet = walletFor(from);
  let hash: Hex;
  try {
    const { request } = await publicClient.simulateContract({ ...call, account: from } as any);
    hash = await wallet.writeContract({ ...(request as object), type: "legacy", gasPrice: await legacyGasPrice() } as any);
  } catch (e) {
    throw new Error(`${call.functionName} from ${nameOf(from.address)} failed: ${revertName(e) ?? shortErr(e)}`);
  }
  const r = await finish(from, hash);
  if (r.status !== "success") throw new Error(`${call.functionName} reverted on chain: ${hash}`);
  return r;
}

/** Sends a call without waiting (fixed gas): for racing two txs into the same block. */
export async function sendRaw(from: PrivateKeyAccount, call: Call, gas = REVERT_GAS): Promise<Hex> {
  const wallet = walletFor(from);
  return wallet.sendTransaction({
    account: from,
    chain,
    to: call.address,
    data: encodeFunctionData(call as never),
    gas,
    type: "legacy",
    gasPrice: await legacyGasPrice(),
  });
}

export async function waitTx(from: PrivateKeyAccount, hash: Hex): Promise<TxResult> {
  return finish(from, hash);
}

export type RevertResult = {
  /** Custom error name (e.g. "BadCode"), or "Error: <reason>" for a string revert, or null if it did not revert. */
  error: string | null;
  hash: Hex | null;
  status: "success" | "reverted" | null;
  events: string[];
};

/**
 * For calls that must revert: simulates first (to read the custom error name), then submits the same call with a
 * fixed gas limit so the failed tx is on chain and visible on the explorer. If the simulation does NOT revert, the
 * call is not sent (it would succeed and maybe move funds) and `error` is null.
 */
export async function sendExpectRevert(from: PrivateKeyAccount, call: Call): Promise<RevertResult> {
  let error: string | null = null;
  try {
    await publicClient.simulateContract({ ...call, account: from } as any);
  } catch (e) {
    error = revertName(e) ?? `Unknown: ${shortErr(e)}`;
  }
  if (!error) return { error: null, hash: null, status: null, events: [] };
  const hash = await sendRaw(from, call);
  const r = await finish(from, hash);
  return { error, hash, status: r.status, events: r.events };
}

function shortErr(e: unknown): string {
  if (e instanceof BaseError) return e.shortMessage;
  return e instanceof Error ? e.message.split("\n")[0] : String(e);
}

export function revertName(e: unknown): string | null {
  if (!(e instanceof BaseError)) return null;
  const rev = e.walk((x) => x instanceof ContractFunctionRevertedError);
  if (rev instanceof ContractFunctionRevertedError) {
    if (rev.data?.errorName === "Error") return `Error: ${String(rev.data.args?.[0] ?? "")}`;
    if (rev.data?.errorName) return rev.data.errorName;
    if (rev.reason) return `Error: ${rev.reason}`;
    if (rev.signature) return `Unknown(${rev.signature})`;
  }
  return null;
}

// ------------------------------------------------------------------ events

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

/** HandshakeSend events of a receipt as names, with reason codes spelled out: "Refused(REVOKED)", "AgentHeld(NEW_PAYEE)". */
export function decodeEvents(receipt: TransactionReceipt): string[] {
  const hs = handshake?.toLowerCase();
  const logs = receipt.logs.filter((l) => l.address.toLowerCase() === hs);
  return parseEventLogs({ abi: handshakeSendAbi, logs }).map((ev) => {
    const args = ev.args as Record<string, unknown>;
    if (ev.eventName === "Refused" || ev.eventName === "AgentHeld") {
      const code = Number(args.reason);
      return `${ev.eventName}(${REASONS[code] ?? code})`;
    }
    return ev.eventName;
  });
}

/** Args of the first HandshakeSend event `name` in a receipt, or null. */
export function eventArgs(receipt: TransactionReceipt, name: string): Record<string, unknown> | null {
  const hs = handshake?.toLowerCase();
  const logs = receipt.logs.filter((l) => l.address.toLowerCase() === hs);
  const ev = parseEventLogs({ abi: handshakeSendAbi, logs }).find((e) => e.eventName === name);
  return ev ? (ev.args as Record<string, unknown>) : null;
}

/** Pulls the holdId out of a receipt (HoldCreated or PaidDirect). */
export function holdIdFromReceipt(receipt: TransactionReceipt): Hex | null {
  const hs = handshake?.toLowerCase();
  const logs = receipt.logs.filter((l) => l.address.toLowerCase() === hs);
  for (const ev of parseEventLogs({ abi: handshakeSendAbi, logs })) {
    const args = ev.args as Record<string, unknown>;
    if (ev.eventName === "HoldCreated" || ev.eventName === "PaidDirect") return args.holdId as Hex;
  }
  return null;
}

// ------------------------------------------------------------------ Handshake operations

export const hsCall = (functionName: string, args: readonly unknown[]): Call => ({
  address: requireHandshake(),
  abi: handshakeSendAbi,
  functionName,
  args,
});

export type PreparedSend = {
  params: HoldParams;
  code: Hex;
  codeCommit: Hex;
  holdId: Hex;
  auth: { validAfter: bigint; validBefore: bigint } & Vrs;
};

/** The sender's side of a gasless send: picks a code and salt, binds them into the EIP-3009 nonce and signs. */
export async function prepareSend(
  sender: PrivateKeyAccount,
  receiver: Address,
  amount: bigint,
  opts: { timeout?: number; trustCap?: bigint; validFor?: bigint } = {},
): Promise<PreparedSend> {
  const params: HoldParams = {
    sender: sender.address,
    receiver,
    amount,
    timeout: opts.timeout ?? 3600,
    trustCap: opts.trustCap ?? 0n,
    salt: newSalt(),
  };
  const code = newCode();
  const holdId = holdIdOf(params);
  const codeCommit = commitOf(holdId, code);
  const now = await blockTime();
  const validBefore = now + (opts.validFor ?? 600n);
  const sig = await sign3009Receive(sender, {
    to: requireHandshake(),
    value: amount,
    validAfter: 0n,
    validBefore,
    nonce: nonceOf(holdId, codeCommit),
  });
  return { params, code, codeCommit, holdId, auth: { validAfter: 0n, validBefore, ...sig } };
}

export const depositCall = (p: PreparedSend, override: Partial<HoldParams> = {}, commit?: Hex): Call =>
  hsCall("deposit", [{ ...p.params, ...override }, commit ?? p.codeCommit, p.auth]);

/** Holds opened by this run; anything still Held at the end is cancelled by its payer (funds come back). */
const openHolds = new Map<Hex, PrivateKeyAccount>();
export function trackHold(holdId: Hex, payer: PrivateKeyAccount) {
  openHolds.set(holdId, payer);
}

/**
 * getHold reduced to its leading fields. The Hold struct is a static tuple, so these words decode the same on every
 * deployed version (a later version added `epoch` after `ringSlot`); the full ABI would fail on an older deployment.
 */
const holdHeadAbi = parseAbi([
  "function getHold(bytes32 holdId) view returns ((address payer, uint96 amount, address receiver, uint40 expiry, uint40 createdAt, uint8 state))",
]);

export async function readHold(holdId: Hex) {
  return publicClient.readContract({ address: requireHandshake(), abi: holdHeadAbi, functionName: "getHold", args: [holdId] });
}

export async function holdState(holdId: Hex): Promise<number> {
  return Number((await readHold(holdId)).state);
}

export async function cancelOpenHolds(): Promise<string[]> {
  const done: string[] = [];
  for (const [holdId, payer] of openHolds) {
    // Simulate first (inside send): a hold that is no longer Held reverts NotHeld and is simply skipped.
    try {
      const r = await send(payer, hsCall("cancel", [holdId]));
      done.push(r.hash);
    } catch (e) {
      if (!(e as Error).message.includes("NotHeld")) console.error(`cleanup: could not cancel ${holdId}: ${(e as Error).message}`);
    }
    openHolds.delete(holdId);
  }
  return done;
}

/** Relayer submits the deposit. */
export async function deposit(relayer: PrivateKeyAccount, p: PreparedSend) {
  const r = await send(relayer, depositCall(p));
  if (r.events.includes("HoldCreated")) trackHold(p.holdId, roleByAddress(p.params.sender));
  return r;
}

function roleByAddress(a: Address): PrivateKeyAccount {
  for (const acct of accounts.values()) if (acct.address.toLowerCase() === a.toLowerCase()) return acct;
  throw new Error(`no key loaded for ${a}`);
}

/** The receiver's EIP-712 Accept for a hold (reads payer / receiver / amount from chain). */
export async function acceptCall(
  signer: PrivateKeyAccount,
  holdId: Hex,
  code: Hex,
  domain: { chainId?: number; verifyingContract?: Address } = {},
): Promise<Call> {
  const h = await readHold(holdId);
  const deadline = (await blockTime()) + 600n;
  const sig = await signAccept(signer, { holdId, payer: h.payer, receiver: h.receiver, amount: h.amount, code, deadline }, domain);
  return hsCall("accept", [holdId, code, deadline, sig]);
}

/** Moves `amount` tUSD8 from `from` to `to` with a 3009 transferWithAuthorization the relayer submits (no gas for `from`). */
export async function relayedTransfer(relayer: PrivateKeyAccount, from: PrivateKeyAccount, to: Address, amount: bigint) {
  const nonce = newCode();
  const validBefore = (await blockTime()) + 600n;
  const sig = await sign3009Transfer(from, { to, value: amount, validAfter: 0n, validBefore, nonce });
  return send(relayer, {
    address: token,
    abi: tokenAbi,
    functionName: "transferWithAuthorization",
    args: [from.address, to, amount, 0n, validBefore, nonce, sig.v, sig.r, sig.s],
  });
}

// ------------------------------------------------------------------ output

export type Row = { step: string; expected: string; result: string; hash?: string | null; pass?: boolean };

export function printTable(headers: string[], rows: string[][]) {
  const widths = headers.map((h, i) => Math.min(70, Math.max(h.length, ...rows.map((r) => (r[i] ?? "").length))));
  const line = (cells: string[]) => cells.map((c, i) => (c ?? "").padEnd(widths[i])).join(" | ");
  console.log(line(headers));
  console.log(widths.map((w) => "-".repeat(w)).join("-|-"));
  for (const r of rows) console.log(line(r));
}

export function mdTable(headers: string[], rows: string[][]): string {
  const esc = (s: string) => (s ?? "").replace(/\|/g, "\\|");
  return [
    `| ${headers.join(" | ")} |`,
    `|${headers.map(() => "---").join("|")}|`,
    ...rows.map((r) => `| ${r.map(esc).join(" | ")} |`),
  ].join("\n");
}

export function nowIso(): string {
  return new Date().toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC");
}
