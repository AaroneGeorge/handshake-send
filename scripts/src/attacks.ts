/**
 * `pnpm attacks`: the attack suite (spec section 6, A1-A20, plus A21 mandate squatting and A22 stale gasless
 * deposit) against the deployed HandshakeSend. Every attack that must fail is SENT on chain with a fixed gas limit,
 * so the failed tx is on the explorer. Amounts are 0.01-0.06 tUSD8; every hold is cancelled or refunded and Bob /
 * Mallory return what they received, so Alice ends where she started (minus gas).
 *
 * Writes docs/attacks.md. Exit code 1 if any row fails.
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
  depositCall,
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
  readHold,
  relayedTransfer,
  repoRoot,
  requireHandshake,
  requireRoles,
  revertName,
  rpcUrl,
  send,
  sendExpectRevert,
  sendRaw,
  signBind,
  signPermit,
  token,
  trackHold,
  tusd8Balance,
  txLink,
  usd,
  verifyHashing,
  waitTx,
  type Call,
  type TxResult,
} from "./lib";
import type { PrivateKeyAccount } from "viem/accounts";

type Verdict = "PASS" | "FAIL" | "FOUNDRY";
type AttackRow = { id: string; attack: string; expected: string; result: string; verdict: Verdict; hashes: string[]; note?: string };
const rows: AttackRow[] = [];

function row(id: string, attack: string, expected: string, result: string, ok: boolean, hashes: (string | null | undefined)[]) {
  const r: AttackRow = { id, attack, expected, result, verdict: ok ? "PASS" : "FAIL", hashes: hashes.filter(Boolean) as string[] };
  rows.push(r);
  console.log(`${r.verdict.padEnd(4)} ${id} ${attack}: ${result}${r.hashes.length ? `  ${r.hashes.join(" ")}` : ""}`);
}

function forkOnly(id: string, attack: string, expected: string, pointer: string) {
  rows.push({ id, attack, expected, result: `Foundry test only (needs time travel): ${pointer}`, verdict: "FOUNDRY", hashes: [] });
  console.log(`FOUNDRY ${id} ${attack}: ${pointer}`);
}

/** An attack that must revert with `expected` (custom error name, or a substring of a string revert). */
async function revertRow(id: string, attack: string, expected: string, from: PrivateKeyAccount, call: Call | Promise<Call>) {
  try {
    const r = await sendExpectRevert(from, await call);
    const matched = r.error !== null && (r.error === expected || (expected.startsWith("Error:") && r.error.includes(expected.slice(6).trim())));
    row(
      id,
      attack,
      `revert ${expected}`,
      r.error === null ? "did NOT revert (not sent)" : `revert ${r.error} (tx ${r.status})`,
      matched && r.status === "reverted",
      [r.hash],
    );
  } catch (e) {
    row(id, attack, `revert ${expected}`, `script error: ${(e as Error).message}`, false, []);
  }
}

/** Like revertRow, but only simulated (eth_call): used where the calldata would publish a live hold's real code. */
async function simulateRow(id: string, attack: string, expected: string, from: PrivateKeyAccount, call: Call | Promise<Call>) {
  let error: string | null = null;
  try {
    await publicClient.simulateContract({ ...(await call), account: from } as never);
  } catch (e) {
    error = revertName(e) ?? "unknown revert";
  }
  rows.push({
    id,
    attack,
    expected: `revert ${expected}`,
    result: error === null ? "did NOT revert" : `revert ${error} (simulated)`,
    verdict: error === expected ? "PASS" : "FAIL",
    hashes: [],
    note: "simulated (not broadcast: would leak the code)",
  });
  console.log(`${error === expected ? "PASS" : "FAIL"} ${id} ${attack}: ${error} (simulated, not broadcast)`);
}

/** An attack that must land as a successful tx with the given events. */
async function eventRow(id: string, attack: string, expected: string[], from: PrivateKeyAccount, call: Call | Promise<Call>): Promise<TxResult | null> {
  try {
    const r = await send(from, await call);
    const ok = expected.every((e) => r.events.includes(e));
    row(id, attack, `tx ok, ${expected.join(" + ")}`, `tx ok, ${r.events.join(", ")}`, ok, [r.hash]);
    return r;
  } catch (e) {
    row(id, attack, `tx ok, ${expected.join(" + ")}`, `error: ${(e as Error).message}`, false, []);
    return null;
  }
}

async function main() {
  const hs = requireHandshake();
  const { relayer, alice, bob, agent, mallory } = requireRoles(["relayer", "alice", "bob", "agent", "mallory"]);
  await verifyHashing();
  const runId = `${Date.now().toString(36)}-${newCode().slice(2, 8)}`;
  const ref = (n: string) => keccak256(toHex(`attack ${n} / run ${runId}`));
  console.log(`Handshake Send attack suite on ${network} (chain ${chain.id}, ${rpcUrl})\nHandshakeSend ${hs}\nrun ${runId}\n`);

  const start = {
    alice: await tusd8Balance(alice.address),
    bob: await tusd8Balance(bob.address),
    mallory: await tusd8Balance(mallory.address),
  };
  if (start.alice < usd("0.5")) throw new Error("Alice needs at least 0.5 tUSD8 for the attack suite.");

  try {
    // Reset: no trust Alice -> Bob from an earlier run (A5 / A18 rely on a new pair).
    const [, until] = await publicClient.readContract({ address: hs, abi: handshakeSendAbi, functionName: "trust", args: [alice.address, bob.address] });
    if (until > (await blockTime())) await send(alice, hsCall("revokeTrust", [bob.address]));

    // Setup. H8: a 60 s hold for A8 (opened first, checked last, so the wait overlaps the other rows).
    const minTimeout = Number(await publicClient.readContract({ address: hs, abi: handshakeSendAbi, functionName: "minTimeout" }));
    const h8 = await prepareSend(alice, bob.address, usd("0.01"), { timeout: minTimeout });
    await deposit(relayer, h8);
    const h8Expiry = BigInt((await readHold(h8.holdId)).expiry);
    // HM: Alice's payment to the lookalike (Mallory has the key, not the code). HB: a payment to the real Bob.
    const hm = await prepareSend(alice, mallory.address, usd("0.02"));
    await deposit(relayer, hm);
    const hb = await prepareSend(alice, bob.address, usd("0.01"));
    await deposit(relayer, hb);

    // A1, A3, A19: who may release a hold. A reverted accept still publishes its calldata, so an accept that carries
    // a hold's REAL code is only simulated (eth_call), never broadcast: on chain it would hand the code to the lookalike.
    await revertRow("A1", "Mallory (owns lookalike) accepts without the code", "BadCode", mallory, acceptCall(mallory, hm.holdId, newCode()));
    await simulateRow("A3", "Real Bob accepts the lookalike's hold with its code", "BadSigner", relayer, acceptCall(bob, hm.holdId, hm.code));
    await simulateRow("A19a", "Bob's accept signed for chain id 1", "BadSigner", relayer, acceptCall(bob, hb.holdId, hb.code, { chainId: 1 }));
    await simulateRow(
      "A19b",
      "Bob's accept signed for another contract",
      "BadSigner",
      relayer,
      acceptCall(bob, hb.holdId, hb.code, { verifyingContract: token }),
    );

    // A9, A10: refund too early, cancel by a stranger.
    await revertRow("A9", "Mallory refunds before expiry", "NotExpired", mallory, hsCall("refund", [hm.holdId]));
    await revertRow("A10", "Mallory cancels Alice's hold", "NotPayer", mallory, hsCall("cancel", [hm.holdId]));

    // A5 then A4: a third party submits Bob's accept; the money still goes to Bob. Then the replay.
    const bobAccept = await acceptCall(bob, hb.holdId, hb.code);
    const bobBefore = await tusd8Balance(bob.address);
    const r5 = await eventRow("A5", "Mallory front-runs Bob's accept (his sig + code)", ["Released"], mallory, bobAccept);
    if (r5) {
      const to = eventArgs(r5.receipt, "Released")?.receiver as Address | undefined;
      const gained = (await tusd8Balance(bob.address)) - bobBefore;
      const last = rows[rows.length - 1];
      last.result += `; paid to ${to === bob.address ? "Bob" : to} (+${fmtUsd(gained)})`;
      if (to !== bob.address || gained !== usd("0.01")) last.verdict = "FAIL";
    }
    await revertRow("A4", "Replay the used Accept", "NotHeld", mallory, bobAccept);
    // A2 after A5: HB's code is spent and public now, so sending it costs nothing.
    await revertRow("A2", "Mallory reuses the code of another hold", "BadCode", mallory, acceptCall(mallory, hm.holdId, hb.code));

    // A6, A7: the relayer tampers with the sender's signed deposit.
    const p6 = await prepareSend(alice, bob.address, usd("0.01"));
    await revertRow("A6", "Relayer swaps the receiver in deposit", "Error: invalid signature", relayer, depositCall(p6, { receiver: mallory.address }));
    await revertRow("A7", "Relayer swaps the codeCommit (to know the code)", "Error: invalid signature", relayer, depositCall(p6, {}, keccak256(newCode())));

    // A20, A22: bad deposit parameters.
    for (const [id, label, to] of [
      ["A20a", "Hold to the zero address", "0x0000000000000000000000000000000000000000"],
      ["A20b", "Hold to self (Alice -> Alice)", alice.address],
      ["A20c", "Hold to the HandshakeSend contract", hs],
    ] as const) {
      await revertRow(id, label, "BadParams", relayer, depositCall(await prepareSend(alice, to as Address, usd("0.01"))));
    }
    await revertRow(
      "A22",
      "Stale gasless deposit (validBefore > now + 15 min)",
      "BadParams",
      relayer,
      depositCall(await prepareSend(alice, bob.address, usd("0.01"), { validFor: 16n * 60n })),
    );

    // A11: accept and cancel race for the same hold.
    await raceRow(alice, mallory, relayer);

    // A12: the agent tries the owner-only moves.
    await revertRow("A12a", "Agent calls setPayee(mallory)", "NotHandshaken", agent, (async () => hsCall("setPayee", [mallory.address, usd("0.01"), Number((await blockTime()) + 3600n)]))());
    await revertRow("A12b", "Agent calls ownerApprove on a hold", "NotPayer", agent, hsCall("ownerApprove", [hm.holdId, keccak256(newCode())]));

    await send(alice, hsCall("cancel", [hm.holdId])); // the lookalike hold is done: money back to Alice

    // Mandate for the agent rows: perPay 0.05 / day 0.06 / budget 0.10 / 1 h.
    const now = await blockTime();
    const permit = await signPermit(alice, { spender: hs, value: usd("0.10"), deadline: now + 3600n });
    const bindSig = await signBind(agent, { owner: alice.address, agent: agent.address, deadline: now + 600n });
    await send(alice, hsCall("setMandate", [agent.address, usd("0.05"), usd("0.06"), usd("0.10"), Number(now + 3600n), permit, now + 600n, bindSig]));

    // A13: injected invoice to a new address -> held for the owner; the lookalike cannot accept it.
    const r13 = await send(agent, hsCall("tryAgentPay", [mallory.address, usd("0.02"), ref("13")]));
    const h13 = eventArgs(r13.receipt, "AgentHeld")?.holdId as Hex | undefined;
    if (h13) trackHold(h13, alice);
    const a13 = h13 ? await sendExpectRevert(mallory, await acceptCall(mallory, h13, newCode())) : null;
    row(
      "A13",
      "Injected invoice: agent pays a new address; Mallory accepts",
      "AgentHeld(NEW_PAYEE); accept reverts NotApproved",
      `${r13.events.filter((e) => e.startsWith("AgentHeld")).join(",") || r13.events.join(",")}; accept ${a13?.error ?? "n/a"}`,
      r13.events.includes("AgentHeld(NEW_PAYEE)") && a13?.error === "NotApproved" && a13.status === "reverted",
      [r13.hash, a13?.hash],
    );

    await eventRow("A17", "Agent pays the same invoice twice", ["Refused(DUPLICATE_INVOICE)"], agent, hsCall("tryAgentPay", [mallory.address, usd("0.02"), ref("13")]));
    await eventRow("A14", "Agent over the per-payment cap (0.06 > 0.05)", ["Refused(OVER_PER_PAYMENT_CAP)"], agent, hsCall("tryAgentPay", [bob.address, usd("0.06"), ref("14")]));
    await eventRow("A15", "Agent over the daily cap (0.02 + 0.05 > 0.06)", ["Refused(OVER_DAILY_CAP)"], agent, hsCall("tryAgentPay", [mallory.address, usd("0.05"), ref("15")]));
    forkOnly(
      "A15b",
      "Daily cap rolls over after 24 h; 9th spend in 24 h",
      "room returns at exactly 24 h; 9th spend Refused(OVER_DAILY_CAP)",
      "contracts/test/HandshakeSend.t.sol test_refused_OVER_DAILY_CAP_rolling24hBoundary, test_rolling24h_spendLeavesWindowAtExactly24h, test_refused_OVER_DAILY_CAP_ninthSpendIn24h",
    );
    forkOnly("A15c", "Agent pays after the mandate expired", "Refused(EXPIRED)", "contracts/test/HandshakeSend.t.sol test_refused_EXPIRED");

    if (h13) await send(alice, hsCall("cancel", [h13]));

    // A16: revoke, then the agent tries again.
    await send(alice, hsCall("revokeMandate", []));
    await eventRow("A16", "Agent pays after the owner revoked", ["Refused(REVOKED)"], agent, hsCall("tryAgentPay", [bob.address, usd("0.01"), ref("16")]));

    // A21: Mallory binds Alice's (now free) agent to herself without the agent's consent.
    const t21 = await blockTime();
    const fakeBind = await signBind(mallory, { owner: mallory.address, agent: agent.address, deadline: t21 + 600n });
    const noPermit = { deadline: 0n, v: 0, r: `0x${"00".repeat(32)}` as Hex, s: `0x${"00".repeat(32)}` as Hex };
    await revertRow(
      "A21",
      "Mandate squatting: Mallory binds Alice's agent without its Bind signature",
      "BadSigner",
      mallory,
      hsCall("setMandate", [agent.address, usd("0.01"), usd("0.01"), usd("0.01"), Number(t21 + 600n), noPermit, t21 + 600n, fakeBind]),
    );

    // A18: a dust handshake gives trust capped at 0.02; a larger payment is held again.
    const h18 = await prepareSend(alice, bob.address, usd("0.01"), { trustCap: usd("0.02") });
    const d18 = await deposit(relayer, h18);
    const acc18 = await send(relayer, await acceptCall(bob, h18.holdId, h18.code));
    const big = await prepareSend(alice, bob.address, usd("0.05"));
    const d18b = await deposit(relayer, big);
    row(
      "A18",
      "Dust handshake (cap 0.02), then 0.05 to the trusted pair",
      "TrustSet on accept; 0.05 HoldCreated (held again)",
      `${d18.events.join(",")} -> ${acc18.events.join(",")} -> ${d18b.events.join(",")}`,
      acc18.events.includes("TrustSet") && d18b.events.includes("HoldCreated"),
      [d18.hash, acc18.hash, d18b.hash],
    );
    if (d18b.events.includes("HoldCreated")) await send(alice, hsCall("cancel", [big.holdId]));

    // A8: wait for H8's expiry, then Bob's late accept fails and a stranger refunds it to Alice.
    let t = await blockTime();
    if (t < h8Expiry + 2n) {
      const secs = Number(h8Expiry + 2n - t);
      console.log(`A8: waiting ${secs} s for the ${minTimeout} s hold to expire...`);
      while (t < h8Expiry + 2n) {
        await new Promise((r) => setTimeout(r, 2000));
        if (!isLive) await publicClient.request({ method: "evm_mine" as never, params: [] as never });
        t = await blockTime();
      }
    }
    // Dummy code: Expired is checked before the code, and the real code never goes on chain.
    const late = await sendExpectRevert(relayer, await acceptCall(bob, h8.holdId, newCode()));
    let refund: TxResult | null = null;
    try {
      refund = await send(mallory, hsCall("refund", [h8.holdId]));
    } catch (e) {
      console.error(`A8 refund: ${(e as Error).message}`);
    }
    const payer = refund ? (eventArgs(refund.receipt, "Refunded")?.payer as Address | undefined) : undefined;
    row(
      "A8",
      `Accept after expiry (${minTimeout} s hold); then a stranger refunds`,
      "revert Expired; then Refunded to Alice",
      `revert ${late.error ?? "none"} (tx ${late.status ?? "not sent"}); ${refund ? `${refund.events.join(",")} to ${payer === alice.address ? "Alice" : payer}` : "refund failed"}`,
      late.error === "Expired" && late.status === "reverted" && !!refund?.events.includes("Refunded") && payer === alice.address,
      [late.hash, refund?.hash],
    );
  } finally {
    for (const h of await cancelOpenHolds()) console.log(`cleanup: cancelled leftover hold, tx ${h}`);
    for (const [name, who, before] of [
      ["Bob", bob, start.bob],
      ["Mallory", mallory, start.mallory],
    ] as const) {
      const got = (await tusd8Balance(who.address)) - before;
      if (got > 0n) {
        const r = await relayedTransfer(relayer, who, alice.address, got);
        console.log(`cleanup: ${name} returned ${fmtUsd(got)} tUSD8 to Alice (${r.status}) ${r.hash}`);
      }
    }
  }

  const end = await tusd8Balance(alice.address);
  const passed = rows.filter((r) => r.verdict === "PASS").length;
  const failed = rows.filter((r) => r.verdict === "FAIL").length;
  const forkOnlyCount = rows.filter((r) => r.verdict === "FOUNDRY").length;
  const fundsBack = end === start.alice;

  console.log("");
  printTable(
    ["#", "attack", "expected", "result", "verdict", "tx"],
    rows.map((r) => [r.id, r.attack, r.expected, r.result, r.verdict, r.note ?? r.hashes.map((h) => (isLive ? txLink(h) : h)).join(" ")]),
  );
  const summary = `${passed} PASS, ${failed} FAIL, ${forkOnlyCount} covered by Foundry tests only (need time travel); Alice's tUSD8 ${fmtUsd(start.alice)} -> ${fmtUsd(end)} (${fundsBack ? "all funds back" : "NOT all funds back"})`;
  console.log(`\n${summary}\nGas spent (tQDAY): ${JSON.stringify(gasReport())}`);

  writeDoc(hs, summary);
  if (failed > 0 || !fundsBack) process.exit(1);
}

/** A11: Mallory's accept (with the code) and Alice's cancel of the same hold, in one block where possible. */
async function raceRow(alice: PrivateKeyAccount, mallory: PrivateKeyAccount, relayer: PrivateKeyAccount) {
  const h = await prepareSend(alice, mallory.address, usd("0.01"));
  await deposit(relayer, h);
  const acc = await acceptCall(mallory, h.holdId, h.code);
  const can = hsCall("cancel", [h.holdId]);
  if (!isLive) await publicClient.request({ method: "evm_setAutomine" as never, params: [false] as never });
  let hashes: Hex[] = [];
  try {
    hashes = [await sendRaw(alice, can), await sendRaw(mallory, acc)];
  } finally {
    if (!isLive) {
      await publicClient.request({ method: "evm_mine" as never, params: [] as never });
      await publicClient.request({ method: "evm_setAutomine" as never, params: [true] as never });
    }
  }
  const [rc, ra] = [await waitTx(alice, hashes[0]), await waitTx(mallory, hashes[1])];
  const sameBlock = rc.receipt.blockNumber === ra.receipt.blockNumber;
  const loser = rc.status === "success" ? { name: "accept", from: mallory, call: acc } : { name: "cancel", from: alice, call: can };
  let loserErr = "?";
  try {
    await publicClient.simulateContract({ ...loser.call, account: loser.from } as never);
    loserErr = "would succeed";
  } catch (e) {
    loserErr = revertName(e) ?? "unknown";
  }
  const oneWins = (rc.status === "success") !== (ra.status === "success");
  row(
    "A11",
    "Accept and cancel of one hold in the same block",
    "one succeeds, the other NotHeld",
    `cancel ${rc.status}, accept ${ra.status}; ${loser.name} -> ${loserErr}; same block: ${sameBlock ? "yes" : "no"}`,
    oneWins && loserErr === "NotHeld",
    [rc.hash, ra.hash],
  );
}

function writeDoc(hs: Address, summary: string) {
  const headers = ["#", "attack", "expected", "result", "verdict", "tx"];
  const body = rows.map((r) => [r.id, r.attack, r.expected, r.result, r.verdict, r.note ?? r.hashes.map(mdTxLink).join(" ")]);
  const doc = `# Handshake Send: attack suite (\`pnpm attacks\`)

Each row is a real attempt against the deployed contract. Attacks that must fail are sent as real transactions with a
fixed gas limit, so the failed transaction is on chain; the expected custom error is read by simulating the same call
first. \`Refused\` rows are successful transactions on purpose: an agent's refused payment is an on-chain audit record,
not a revert. Rows that need hours of time travel are covered by the Foundry tests named in the table.

- Network: ${network === "aevum" ? "Aevum testnet (chain 44005)" : `local fork of Aevum (chain ${chain.id})`}
- HandshakeSend: ${isLive ? `[\`${hs}\`](https://explorer-test.qday.info/address/${hs})` : `\`${hs}\``}
- Date: ${nowIso()}
- Amounts: 0.01-0.06 tUSD8. Every hold is cancelled or refunded and Bob and Mallory hand back what they received.

${mdTable(headers, body)}

**Summary:** ${summary}.

Roles: Alice sends and owns the agent mandate; Bob is the real payee; Mallory holds the key of a lookalike of Bob's
address; the relayer submits gasless transactions. A21 and A22 go beyond the spec's list: an agent key cannot be
claimed by someone else's mandate without the agent's own signature, and a signed gasless payment older than
15 minutes cannot be relayed.
`;
  writeFileSync(resolve(repoRoot, "docs/attacks.md"), doc);
  console.log("wrote docs/attacks.md");
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
