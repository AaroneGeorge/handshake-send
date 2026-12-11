# DoraHacks BUIDL submission: Handshake Send

Aevum Builder Challenge #1 (QDay). Every field below is ready to paste. Placeholders are marked `TBD` with an HTML
comment that says what goes there.

Deadline: 11 Dec 2026, 08:00 UTC = 13:30 IST. Firm.

## Project name

Handshake Send

## One-liner (95 characters, limit 100)

Confirmation of Payee without a registry: the first payment waits until the receiver proves it.

## Short description

Handshake Send holds the first payment to a new address in a contract until the receiver proves two things: they hold the key of that address, and they got a one-time pairing code that the sender sent through a channel the sender already trusts. A lookalike address planted by an attacker has the key but never the code, so it cannot take the money. After one successful handshake the pair is trusted in one direction, up to a cap, for 30 days. The same rail runs a payments agent under an owner mandate: it pays only payees the owner promoted, and every refusal is an on-chain event. Built on Aevum testnet with tUSD8.

## Long description

**Problem.** Stablecoin payments are final, and the habit of sending a small test first does not help. On 2025-12-20 a trader sent a 50 USDT test to an address from his history. An attacker had planted a lookalike address in that history within minutes, and about 49,999,950 USDT went to the lookalike (The Block, Cointelegraph). A USENIX Security 2025 study (Tsuchiya, Dong, Soska, Christin) counted about 270 million address-poisoning attempts against 17 million victims on Ethereum and BNB Chain from July 2022 to June 2024, with 6,633 incidents and at least $83.8M lost. Venmo, PayPal and Stripe state in their help pages that funds sent to a wrong address are lost.

**What it does.** The first payment from a sender to a new address is held in the `HandshakeSend` contract. The sender signs a gasless EIP-3009 authorisation for tUSD8. Its nonce binds the receiver, amount, timeout, trust cap and a commitment to a 256-bit code, so a relayer cannot change any of them. The sender's browser puts the code in a claim link and the sender sends it to the receiver through a channel they already trust, such as a saved contact or a QR in person. The receiver opens the link and signs an EIP-712 Accept that carries the code. The contract releases the money only to the stored receiver and only if the code matches. If the address was wrong, the real receiver sees "this payment is addressed to 0x204E...A5B5, not your address" and the sender cancels. If nobody acts, anyone can refund the sender after the timeout.

**Trust ladder.** L0 is a new address: every payment is held. After a successful handshake the pair is L1: payments go straight through in that direction up to a cap the sender chose, for 30 days, and anything over the cap is held again. L2 is an agent payee: only the owner key can promote an L1 payee, and the agent cannot.

**Payments agent.** An owner gives an agent key a mandate: per-payment cap, rolling 24 h cap, lifetime budget, expiry, and an instant revoke. The agent pays owner-promoted payees within the caps. For any other address it can only open a request that the owner must approve. A poisoned invoice therefore becomes a "held for owner" card, not a payment. The agent entry point never reverts on a policy failure: it emits a `Refused` event with a reason code, so every refusal is in the on-chain audit trail.

**Demo.** A live app with a role switcher (Alice the sender, Bob the real receiver, Mallory who owns a lookalike of Bob's address with a real key, and the agent) shows: a first payment held and accepted; the lookalike payment held, Mallory's accept failing with `BadCode` on the explorer, and Alice cancelling; a trusted payment going straight through and an over-cap payment held again; the agent paying an approved payee, holding a poisoned invoice for the owner, and being refused over the cap and after revoke.

**Limits, stated plainly.** It protects against the wrong address, not a payee who scams you. The pairing code is only as safe as the channel it travels through. Receivers must be able to sign, so exchange deposit addresses are out of scope. USDT has no EIP-3009, so a USDT version needs approve and deposit, and the sender pays gas. Testnet only, unaudited, one relayer. The full list is in the README.

**Who it is for.** DAO and grant treasuries and payroll tools paying someone for the first time, OTC and B2B first invoices, and agents that pay vendor invoices.

## Track

Open Innovation

One line why: the Confirmation of Payee track requires an ERC-8004 registry lookup and Aevum publishes no registry; Handshake Send gets the proof from the receiver at payment time, and fits Open Innovation (commercial escrow and approval workflows).

## Tags

stablecoin, tUSD8, Aevum, payments, security, address-poisoning, confirmation-of-payee, escrow, EIP-3009, EIP-712, EIP-2612, AI-agents, gasless

## Links

| Field | Value |
|---|---|
| Repo | https://github.com/AaroneGeorge/handshake-send |
| Live demo | https://handshake.tailcdec7a.ts.net |
| Demo video | https://handshake.tailcdec7a.ts.net/handshake-send-demo.mp4 (2:58, captions burned in; copy in the repo at https://github.com/AaroneGeorge/handshake-send/blob/main/web/public/handshake-send-demo.mp4) |
| Docs | https://github.com/AaroneGeorge/handshake-send#readme |
| Demo run with tx hashes | https://github.com/AaroneGeorge/handshake-send/blob/main/docs/demo-run.md |

## Contract addresses (Aevum testnet, chain 44005)

| Contract | Address | Explorer |
|---|---|---|
| HandshakeSend (v2, verified) | `0xb8F76538030e715Dc61a35eECAe6a81740fB9528` | https://explorer-test.qday.info/address/0xb8F76538030e715Dc61a35eECAe6a81740fB9528#code |
| tUSD8 | `0x456569838f1d43009A91ebA4263147Afd7233483` | https://explorer-test.qday.info/address/0x456569838f1d43009A91ebA4263147Afd7233483 |

Deploy transaction: https://explorer-test.qday.info/tx/0x010b1f4e8afc54fea177c33a781ae8826f50c31dd0e7b95e11b0d701cdc9db00 (block 5370470). The first deployment, v1 (`0x7dDa276D9c0FC1086E99c83cfA248951FD1C3a35`), is superseded and not used.

Key transactions (all on chain 44005, from the live run in docs/demo-run.md, 19 of 19 steps as expected; attack suite in docs/attacks.md, 26 PASS, 0 FAIL, 2 Foundry-test only (they need time travel)):

- First payment held: https://explorer-test.qday.info/tx/0x2482d27c84d364d1d60bd1bfcd0010b3ee450edcf8678854cd5636b11ecbdda0
- Accepted and released: https://explorer-test.qday.info/tx/0xf5c9ba98ee7e7c257229723478d6a72158b22c0c0536bf0489550d44847f4176
- Mallory's accept fails with BadCode: https://explorer-test.qday.info/tx/0x22b86409fb847b1decb38826ddb43810c747e726121af974274ae9f1dfcfec90
- The same failure, recorded in the demo video: https://explorer-test.qday.info/tx/0xc494a84d8d1b620872c996380ab5c780d1f6694fba29ed6a40f4656c35e7bcce
- Agent refused, over the per-payment cap: https://explorer-test.qday.info/tx/0x780fb40a4e89d5934d0c13c853fb8dbfcb4a6db0bb0c26d08fb09c3356f00175
- Agent refused after revoke: https://explorer-test.qday.info/tx/0xe8d57fa187866e54dbe535a9f2d8cc66c324ecbba1a5bf630793ca82ab9dcbd7

## How it uses Aevum and tUSD8

- Everything settles on Aevum testnet (chain 44005) in tUSD8, the challenge token. The contract is deployed and verified there with Blockscout, and it uses the Shanghai EVM and legacy transactions.
- Gasless sending uses tUSD8's EIP-3009 `receiveWithAuthorization`. The authorisation nonce is derived from the hold id and the code commitment, so it binds every parameter of the payment.
- The agent mandate budget uses tUSD8's EIP-2612 `permit`, for exactly the budget, so there is no unlimited approval.
- The relayer is built on the Aevum Starter Kit's rails (Next.js server, viem legacy transactions, `@aevum-kit/aevum` helpers). The audit feed reads history from the Blockscout logs API, which avoids the 1,000-block `eth_getLogs` limit.
- Receivers sign EIP-712 messages with no gas and no tokens. Smart contract wallets can accept through EIP-1271.

## Team

Aarone George (solo). Based on the Aevum Starter Kit by PQA Labs (MIT). All Handshake Send code was written during the challenge window (16 Nov to 11 Dec 2026).

<!-- FILL: confirm the DoraHacks team list and registration form are complete for a solo entry -->

## Submission checklist

Before 13:30 IST on 11 Dec:

- [ ] Repo is public and opens in a logged-out browser. `git log` shows commits inside the challenge window.
- [ ] No secrets in the repo or its history. `.env.example` only. Run a secret scan on `git log -p`.
- [ ] LICENSE (MIT) and NOTICE.md are present and mention the Aevum Starter Kit and OpenZeppelin.
- [ ] HandshakeSend is deployed on chain 44005 and verified on Blockscout. Address, deploy block and tx are in the README, `deployments/aevum.json` and the table above.
- [ ] `pnpm e2e` and `pnpm attacks` ran on chain 44005. `docs/demo-run.md` and `docs/attacks.md` hold the real tx hashes. README tx-hash placeholders are filled.
- [ ] Test counts and the gas report in the README Tests section match the final run (86 unit, 3 contrast, 6 invariants, 9 fork).
- [ ] Live demo URL https://handshake.tailcdec7a.ts.net loads, the role switcher works, and a full run succeeds on the live chain. The relayer holds enough tQDAY.
- [ ] Demo video is 3:00 or less, has burned-in captions, shows tx hashes and the failed `BadCode` transaction, and opens without a login. Link is in the README and below.
- [ ] Every `TBD` and `FILL` comment is gone from README.md, docs/ and this file (`grep -rn "TBD\|FILL" README.md docs SUBMISSION.md`).
- [ ] No mention of how the code was written anywhere in the repo, docs or commit messages.
- [ ] DoraHacks: registered for the hackathon, registration form answered, BUIDL created with the fields above, logo uploaded, exactly one track (Open Innovation) selected, submitted before the deadline.
- [ ] A team member is free on Demo Day (14 Dec on DoraHacks, 15 Dec 06:00 UTC on qday.io; keep both free). Top 5 present live for 3 to 5 minutes. A recording does not replace it.
