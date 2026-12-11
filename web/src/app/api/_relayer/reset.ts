import "server-only";
import type { PrivateKeyAccount } from "viem/accounts";
import { erc20Abi, handshakeSendAbi } from "@aevum-kit/aevum";
import { chain, publicClient, tokenAddress } from "@/lib/server/chain";
import { cancelTypedData, deadlineIn, DUST, fmtAmount, random32, sameAddr, transferAuthTypedData } from "@/lib/handshake";
import { demoAccount } from "./demo";
import { recentHolds, relayCancel, relayTransfer } from "./ops";
import { contract, decodeError, handshakeAbi, logTx, Refusal, send } from "./rails";

/**
 * "Reset demo": puts the shared demo back to its starting point between judges' runs.
 *  1. Cancels every Held payment Alice made (cancelWithSig, relayed), so the money goes back to her.
 *  2. Alice calls revokeTrust(Bob) and revokeTrust(Mallory) (her own txs), so the next first send is held again.
 *  3. Bob and Mallory return all their tUSD8 to Alice (EIP-3009 transferWithAuthorization, relayed).
 * Runs in the background; each step shows as a line in the tx strip. At most one run a minute, one at a time.
 */

const MIN_GAP_MS = 60_000;
const MIN_ALICE_GAS = 2_000_000_000_000_000n; // 0.002 tQDAY for two revokeTrust txs

let running = false;
let lastStart = 0;

export function resetStatus() {
  return { running, lastAt: lastStart || null };
}

const progress = (event: string, status: "info" | "dropped" = "info") => logTx({ at: Date.now(), event: `Reset: ${event}`, status });

export function startReset(): { started: true } {
  if (running) throw new Refusal("A demo reset is already running. Watch the transaction strip.", 409, "Busy");
  const wait = MIN_GAP_MS - (Date.now() - lastStart);
  if (wait > 0) throw new Refusal(`The demo was reset less than a minute ago. Try again in ${Math.ceil(wait / 1000)} s.`, 429, "RateLimited");
  const alice = demoAccount("alice");
  const bob = demoAccount("bob");
  const mallory = demoAccount("mallory");
  contract();
  running = true;
  lastStart = Date.now();
  run(alice, bob, mallory)
    .catch((e) => progress(`stopped: ${decodeError(e).plain}`, "dropped"))
    .finally(() => (running = false));
  return { started: true };
}

async function step(label: string, fn: () => Promise<void>) {
  try {
    await fn();
  } catch (e) {
    progress(`${label} failed: ${decodeError(e).plain}`, "dropped");
  }
}

async function run(alice: PrivateKeyAccount, bob: PrivateKeyAccount, mallory: PrivateKeyAccount) {
  progress("started");

  // 1. Cancel Alice's open payments.
  const open = (await recentHolds(60)).filter((h) => h.state === 1 && sameAddr(h.payer, alice.address));
  if (open.length === 0) progress("no open payments to cancel");
  for (const h of open) {
    await step(`cancel ${fmtAmount(h.amount)}`, async () => {
      const deadline = deadlineIn(600);
      const signature = await alice.signTypedData(cancelTypedData(chain.id, contract(), { holdId: h.holdId, deadline }));
      await relayCancel(h.holdId, deadline, signature);
    });
  }

  // 2. Alice revokes her trust in Bob and in Mallory's lookalike (only where some trust or payee entry exists).
  const gas = await publicClient.getBalance({ address: alice.address });
  for (const [name, who] of [
    ["Bob", bob],
    ["Mallory", mallory],
  ] as const) {
    await step(`revoke trust in ${name}`, async () => {
      const c = contract();
      const [t, p] = await Promise.all([
        publicClient.readContract({ address: c, abi: handshakeSendAbi, functionName: "trust", args: [alice.address, who.address] }),
        publicClient.readContract({ address: c, abi: handshakeSendAbi, functionName: "payees", args: [alice.address, who.address] }),
      ]);
      const [, tUntil] = t as readonly [bigint, number | bigint];
      const [, pUntil] = p as readonly [bigint, number | bigint];
      if (Number(tUntil) === 0 && Number(pUntil) === 0) return progress(`Alice had no trust in ${name}`);
      if (gas < MIN_ALICE_GAS) throw new Refusal("Alice has no tQDAY for gas to revoke trust.", 503, "NoGas");
      await send({
        from: alice,
        address: c,
        abi: handshakeAbi,
        functionName: "revokeTrust",
        args: [who.address],
        event: `Reset: Alice revoked trust in ${name}`,
      });
    });
  }

  // 3. Bob and Mallory give their test tUSD8 back to Alice.
  for (const [name, who] of [
    ["Bob", bob],
    ["Mallory", mallory],
  ] as const) {
    await step(`${name} returns funds`, async () => {
      const value = await publicClient.readContract({ address: tokenAddress, abi: erc20Abi, functionName: "balanceOf", args: [who.address] });
      if (value < DUST) return progress(`${name} holds no tUSD8 to return`);
      const validAfter = 0n;
      const validBefore = deadlineIn(600);
      const nonce = random32();
      const sig = await who.signTypedData(
        transferAuthTypedData(chain.id, tokenAddress, { from: who.address, to: alice.address, value, validAfter, validBefore, nonce }),
      );
      await relayTransfer(who.address, alice.address, value, validAfter, validBefore, nonce, sig, `Reset: ${name} returned ${fmtAmount(value)} to Alice`);
    });
  }

  progress("done. The next first send is held again.");
}
