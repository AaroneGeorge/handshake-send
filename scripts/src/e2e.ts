/**
 * `pnpm e2e`: the Handshake Send demo, headless, on chain. Prints `step | expected | result | tx | link` and writes
 * docs/demo-run.md. Every token that leaves Alice comes back by the end (Bob returns what he received through a
 * relayed EIP-3009 transfer), so reruns start from the same tUSD8 balance; only gas is spent.
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { keccak256, toHex, type Address, type Hex } from "viem";
import { handshakeSendAbi } from "@aevum-kit/aevum";
import {
  acceptCall,
  blockTime,
  cancelOpenHolds,
  chain,
  deposit,
  eventArgs,
  fmtUsd,
  gasReport,
  hsCall,
  isLive,
  mdTable,
  mdTxLink,
  network,
  newCode,
  nowIso,
  prepareSend,
  printTable,
  publicClient,
  relayedTransfer,
  repoRoot,
  requireHandshake,
  requireRoles,
  rpcUrl,
  send,
  sendExpectRevert,
  signBind,
  signPermit,
  token,
  trackHold,
  tusd8Balance,
  txLink,
  usd,
  verifyHashing,
  type TxResult,
} from "./lib";

type Step = { step: string; expected: string; result: string; hash: string | null; ok: boolean };
const steps: Step[] = [];

function record(step: string, expected: string, result: string, hash: string | null, ok: boolean) {
  steps.push({ step, expected, result, hash, ok });
  console.log(`${ok ? "ok  " : "FAIL"} ${step}: ${result}${hash ? `  ${hash}` : ""}`);
}

/** Records a successful tx and checks that the expected event names are among its events. */
function expectEvents(step: string, expected: string[], r: TxResult): boolean {
  const ok = r.status === "success" && expected.every((e) => r.events.includes(e));
  record(step, expected.join(" + "), r.events.join(", ") || r.status, r.hash, ok);
  return ok;
}

async function main() {
  const hs = requireHandshake();
  const { relayer, alice, bob, agent, mallory } = requireRoles(["relayer", "alice", "bob", "agent", "mallory"]);
  await verifyHashing();
  const runId = `${Date.now().toString(36)}-${newCode().slice(2, 8)}`;
  const inv = (n: string) => keccak256(toHex(`Bob Design invoice ${n} / run ${runId}`));

  console.log(`Handshake Send e2e on ${network} (chain ${chain.id}, ${rpcUrl})\nHandshakeSend ${hs}\nrun ${runId}\n`);

  const start = {
    alice: await tusd8Balance(alice.address),
    bob: await tusd8Balance(bob.address),
    mallory: await tusd8Balance(mallory.address),
  };
  console.log(`start tUSD8: alice ${fmtUsd(start.alice)}, bob ${fmtUsd(start.bob)}, mallory ${fmtUsd(start.mallory)}`);
  if (start.alice < usd("1.5")) throw new Error("Alice needs at least 1.5 tUSD8 for the run (1.00 mandate budget + sends).");

  try {
    // 0. Reset: the first send must be to a new address, so clear any trust left by an earlier run.
    const [, until] = await publicClient.readContract({ address: hs, abi: handshakeSendAbi, functionName: "trust", args: [alice.address, bob.address] });
    if (until > (await blockTime())) {
      const r = await send(alice, hsCall("revokeTrust", [bob.address]));
      expectEvents("0. reset: Alice clears old trust with Bob", ["TrustRevoked"], r);
    }

    // 1. First send to Bob: new pair -> held. Trust cap on release 0.25.
    const first = await prepareSend(alice, bob.address, usd("0.10"), { trustCap: usd("0.25") });
    expectEvents("1. Alice sends Bob 0.10 (new address)", ["HoldCreated"], await deposit(relayer, first));

    // 2. Bob accepts with the code from the claim link (relayer pays gas).
    expectEvents(
      "2. Bob accepts with the pairing code",
      ["TrustSet", "Released"],
      await send(relayer, await acceptCall(bob, first.holdId, first.code)),
    );

    // 3. Lookalike send: Alice picks Mallory's lookalike from her history -> held.
    const look = await prepareSend(alice, mallory.address, usd("0.10"), { trustCap: usd("0.25") });
    expectEvents("3. Alice sends 0.10 to the lookalike", ["HoldCreated"], await deposit(relayer, look));

    // 4. Mallory owns the lookalike key but not the code: her accept reverts (tx on chain).
    const bad = await sendExpectRevert(mallory, await acceptCall(mallory, look.holdId, newCode()));
    record(
      "4. Mallory accepts without the code",
      "revert BadCode",
      `${bad.error ?? "did not revert"} (${bad.status ?? "not sent"})`,
      bad.hash,
      bad.error === "BadCode" && bad.status === "reverted",
    );

    // 5. Alice cancels the lookalike hold: money back.
    expectEvents("5. Alice cancels the lookalike hold", ["Cancelled"], await send(alice, hsCall("cancel", [look.holdId])));

    // 6. Trusted pair, under the cap: paid direct.
    const direct = await prepareSend(alice, bob.address, usd("0.20"));
    expectEvents("6. Alice sends Bob 0.20 (trusted, under cap)", ["PaidDirect"], await deposit(relayer, direct));

    // 7-8. Over the pair cap: held again, then cancelled.
    const over = await prepareSend(alice, bob.address, usd("0.40"));
    expectEvents("7. Alice sends Bob 0.40 (over the 0.25 cap)", ["HoldCreated"], await deposit(relayer, over));
    expectEvents("8. Alice cancels the over-cap hold", ["Cancelled"], await send(alice, hsCall("cancel", [over.holdId])));

    // 9. Mandate: permit for the budget + the agent's Bind consent + setMandate, one owner tx.
    const now = await blockTime();
    const budget = usd("1.00");
    const permit = await signPermit(alice, { spender: hs, value: budget, deadline: now + 3600n });
    const bindDeadline = now + 600n;
    const bindSig = await signBind(agent, { owner: alice.address, agent: agent.address, deadline: bindDeadline });
    expectEvents(
      "9. Alice sets the mandate 0.30 / day 0.50 / budget 1.00 / 1 h",
      ["MandateSet"],
      await send(
        alice,
        hsCall("setMandate", [agent.address, usd("0.30"), usd("0.50"), budget, Number(now + 3600n), permit, bindDeadline, bindSig]),
      ),
    );

    // 10. Promote Bob to agent payee (owner key only; needs the live handshake from step 2).
    const [, bobUntil] = await publicClient.readContract({ address: hs, abi: handshakeSendAbi, functionName: "trust", args: [alice.address, bob.address] });
    expectEvents(
      "10. Alice promotes Bob to agent payee (cap 0.30)",
      ["PayeeSet"],
      await send(alice, hsCall("setPayee", [bob.address, usd("0.30"), bobUntil])),
    );

    // 11. Invoice #1 "Bob Design" 0.10 to Bob: approved payee -> paid.
    expectEvents("11. Agent pays invoice #1 (Bob, 0.10)", ["AgentPaid"], await send(agent, hsCall("tryAgentPay", [bob.address, usd("0.10"), inv("1")])));

    // 12-13. Invoice #2 poisoned with the lookalike address -> held for the owner -> owner cancels.
    const r12 = await send(agent, hsCall("tryAgentPay", [mallory.address, usd("0.10"), inv("2")]));
    expectEvents("12. Agent pays invoice #2 (poisoned: lookalike address)", ["HoldCreated", "AgentHeld(NEW_PAYEE)"], r12);
    const agentHold = (eventArgs(r12.receipt, "AgentHeld")?.holdId as Hex | undefined) ?? null;
    if (agentHold) trackHold(agentHold, alice);
    if (agentHold) {
      expectEvents("13. Alice cancels the agent's held request", ["Cancelled"], await send(alice, hsCall("cancel", [agentHold])));
    } else {
      record("13. Alice cancels the agent's held request", "Cancelled", "no holdId in step 12", null, false);
    }

    // 14. Invoice #3 0.90: over the per-payment cap -> Refused, tx succeeds.
    expectEvents(
      "14. Agent pays invoice #3 (0.90)",
      ["Refused(OVER_PER_PAYMENT_CAP)"],
      await send(agent, hsCall("tryAgentPay", [bob.address, usd("0.90"), inv("3")])),
    );

    // 15-16. Revoke, then invoice #1 again -> Refused(REVOKED).
    expectEvents("15. Alice revokes the mandate", ["MandateRevoked"], await send(alice, hsCall("revokeMandate", [])));
    expectEvents(
      "16. Agent retries invoice #1 after revoke",
      ["Refused(REVOKED)"],
      await send(agent, hsCall("tryAgentPay", [bob.address, usd("0.10"), inv("1")])),
    );
  } finally {
    // Anything still held from this run goes back to its payer.
    for (const h of await cancelOpenHolds()) console.log(`cleanup: cancelled leftover hold, tx ${h}`);

    // 17. Bob (and Mallory, if anything reached her) return what they received, gasless (relayer submits).
    for (const [name, who, before] of [
      ["Bob", bob, start.bob],
      ["Mallory", mallory, start.mallory],
    ] as const) {
      const got = (await tusd8Balance(who.address)) - before;
      if (got > 0n) {
        const r = await relayedTransfer(relayer, who, alice.address, got);
        record(`17. ${name} returns ${fmtUsd(got)} to Alice (gasless 3009)`, "transfer", `${r.status}`, r.hash, r.status === "success");
      }
    }
  }

  const end = await tusd8Balance(alice.address);
  record("18. Alice's tUSD8 is back to its start", fmtUsd(start.alice), fmtUsd(end), null, end === start.alice);

  const headers = ["step", "expected", "result", "tx hash", "link"];
  const rows = steps.map((s) => [s.step, s.expected, s.result, s.hash ?? "", txLink(s.hash)]);
  console.log("");
  printTable(headers, rows);
  const passed = steps.filter((s) => s.ok).length;
  console.log(`\n${passed}/${steps.length} steps as expected. Gas spent (tQDAY): ${JSON.stringify(gasReport())}`);

  writeDoc(hs, start.alice, end);
  if (passed !== steps.length) process.exit(1);
}

function writeDoc(hs: Address, startBal: bigint, endBal: bigint) {
  const headers = ["step", "expected", "result", "tx"];
  const rows = steps.map((s) => [s.step, s.expected, `${s.ok ? "" : "FAIL: "}${s.result}`, mdTxLink(s.hash)]);
  const passed = steps.filter((s) => s.ok).length;
  const gas = Object.entries(gasReport())
    .map(([who, v]) => `${who} ${Number(v).toFixed(6)}`)
    .join(", ");
  const doc = `# Handshake Send: demo run (\`pnpm e2e\`)

The demo flow, run headless on chain with the testnet role keys. Reproduce with \`pnpm e2e\` (see the README).

- Network: ${network === "aevum" ? "Aevum testnet (chain 44005)" : `local fork of Aevum (chain ${chain.id})`}
- HandshakeSend: ${isLive ? `[\`${hs}\`](https://explorer-test.qday.info/address/${hs})` : `\`${hs}\``}
- tUSD8: \`${token}\`
- Date: ${nowIso()}
- Result: ${passed}/${steps.length} steps as expected
- Alice's tUSD8: ${fmtUsd(startBal)} before, ${fmtUsd(endBal)} after (every token came back; only gas was spent)
- Gas spent (tQDAY): ${gas}

${mdTable(headers, rows)}

Reason codes: \`Refused\` and \`AgentHeld\` carry a reason (OVER_PER_PAYMENT_CAP, REVOKED, NEW_PAYEE, ...). A
\`Refused\` transaction succeeds on purpose: the refusal itself is the on-chain audit record.
`;
  writeFileSync(resolve(repoRoot, "docs/demo-run.md"), doc);
  console.log("wrote docs/demo-run.md");
}

main().catch(async (e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
