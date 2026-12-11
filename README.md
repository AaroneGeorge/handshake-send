# Handshake Send

**Handshake Send holds the first payment to a new address until the receiver proves, live, that the address is theirs. It is Confirmation of Payee for stablecoins, without a registry.**

| | |
|---|---|
| Repo | https://github.com/AaroneGeorge/handshake-send |
| Live demo | https://handshake.tailcdec7a.ts.net |
| Demo video (2:58) | https://handshake.tailcdec7a.ts.net/handshake-send-demo.mp4 (also in the repo: [web/public/handshake-send-demo.mp4](https://github.com/AaroneGeorge/handshake-send/blob/main/web/public/handshake-send-demo.mp4)) |
| Chain | QDay Aevum testnet, chain 44005, token tUSD8 |
| Track | **Open Innovation** (commercial escrow and approval workflows). Not Confirmation of Payee: that track asks for an ERC-8004 registry lookup, and Aevum publishes no registry. Here the proof comes from the receiver instead. |
| Reference | [Contract and relayer reference](docs/api.md) · [Demo run with tx hashes](docs/demo-run.md) · [Attack suite results](docs/attacks.md) |

---

## Contents

1. [Try it in 2 minutes](#try-it-in-2-minutes)
2. [The problem](#the-problem)
3. [How it works](#how-it-works)
4. [How it differs from other approaches](#how-it-differs-from-other-approaches)
5. [Business case](#business-case)
6. [Architecture](#architecture)
7. [Deployed contracts](#deployed-contracts)
8. [Core workflows](#core-workflows)
9. [Technology integration](#technology-integration)
10. [Agent mandate reference](#agent-mandate-reference)
11. [Setup and reproduction](#setup-and-reproduction)
12. [Tests](#tests)
13. [Known limits](#known-limits)
14. [Roadmap](#roadmap)
15. [Credits and licence](#credits-and-licence)

---

## Try it in 2 minutes

No wallet and no faucet needed. The demo server holds testnet burner keys for four roles.

1. Open https://handshake.tailcdec7a.ts.net. On a wide screen **Split view** is on, so Alice, Bob and Mallory show side by side. The **Alice / Bob / Mallory** switcher above the panes shows one role at a time.
2. As **Alice**, pick **Bob Design** (saved contact). Amount 0.10, trust cap 0.25, hold for 15 min are filled in. Press **Send 0.10 tUSD8**. The payment is **HELD**, not paid.
3. Press **Send link to Bob Design**, then **Send to Bob Design (saved contact)**. The link shows up in Bob's pane as a chat message from his saved contact Alice. Click it and press **Accept 0.10 tUSD8**. No gas, no tokens. The state turns **RELEASED**, and Alice to Bob is now trusted up to 0.25 for 30 days: a 0.20 send is **PAID DIRECT**, a 0.40 send is held again.
4. Now pick the first **Recent** address (the one that "received 0.00 · 3 min ago"): it is the lookalike, and an amber box shows it next to Bob's. Send 0.10 and send the link to Bob: his pane says the payment is not addressed to him. In **Mallory**'s pane press **Accept without the code**, then **Send it anyway**: it reverts on chain with `BadCode`. Mallory has the key, not the code. Press **Cancel** on Alice's card to get the money back.
5. **Reset demo** (top right) cancels Alice's open payments, revokes her trust and sends the test tUSD8 back to Alice. **Agent** in the top bar opens `/agent`, the payments agent under an owner mandate.

Every action shows its transaction hash and links to the Aevum explorer.

---

## The problem

Stablecoin payments are final. Sending a small test payment first does not fix that. On 2025-12-20 a trader sent a 50 USDT test to an address he had copied from his history. An attacker had planted a lookalike address in that history within minutes of the test, and about 49,999,950 USDT then went to the lookalike ([The Block](https://www.theblock.co/news/ecosystems/2025-12-20-crypto-trader-loses-50-million-in-address-poisoning-attack-offers-1-million-bounty-for-return-383423), [Cointelegraph](https://cointelegraph.com/news/address-poisoning-copy-paste-mistake-50m-usdt-loss)).

This is not a single story. A Carnegie Mellon study of Ethereum and BNB Chain from July 2022 to June 2024 counted about 270 million address-poisoning attempts against 17 million victims, with 6,633 incidents and at least $83.8M lost (Tsuchiya, Dong, Soska and Christin, "Blockchain Address Poisoning", [USENIX Security 2025](https://www.usenix.org/conference/usenixsecurity25/presentation/tsuchiya), [arXiv 2501.16681](https://arxiv.org/abs/2501.16681)).

Products that sell stablecoin payments say the same thing in their help pages: a wrong address is lost.

- Venmo: "Crypto sent to the wrong recipient, wrong address, or via unsupported networks will be lost." ([help.venmo.com](https://help.venmo.com/hc/en-us/articles/16145303480595-Crypto-Transfers-))
- PayPal: if you do not know the address owner, "there are no actions you can take". ([paypal.com](https://www.paypal.com/us/cshelp/article/how-do-i-transfer-my-crypto-HELP822))
- Stripe: funds sent on the wrong network or token cannot be automatically matched or returned. ([docs.stripe.com](https://docs.stripe.com/payments/deposit-mode-stablecoin-payments))

**Who it is for.** Both sides self-custodial, and the first payment matters:

- DAO and grant treasuries paying a contributor for the first time.
- Payroll and contractor first payouts.
- OTC and B2B first invoices.
- Payments agents that pay vendor invoices. An invoice can carry a swapped address or injected text, and the agent cannot tell.

**Why now.** Software agents are starting to pay invoices. A person at least looks at an address. An agent pays whatever the invoice says.

---

## How it works

- **1. Hold.** The first payment to an address is locked in the `HandshakeSend` contract, not sent. The sender signs a gasless EIP-3009 authorisation whose nonce binds the receiver, amount, timeout, trust cap and a commitment to a secret code. A relayer cannot change any of them.
- **2. Pair.** The sender's browser makes a 256-bit pairing code and puts it in a claim link or QR. The sender sends that link to the receiver through a channel they already trust: a saved contact, or a QR scan in person. The code never goes to our server before the receiver accepts.
- **3. Prove.** The receiver opens the link and signs an EIP-712 `Accept` (proof of the key) that carries the code (proof they got the link). The contract releases the money only to the stored receiver, only if the code matches. A poisoner who owns the lookalike key never got the code and cannot accept. The real receiver sees "this payment is addressed to 0x204E…A5B5, not your address", and the sender cancels. If nobody acts, anyone can refund the sender after the timeout.
- **4. Trust and agents.** After a handshake the pair is trusted in one direction, up to a cap, for 30 days: later payments go straight through, and anything over the cap is held again. A payments agent works under an owner mandate (per-payment cap, rolling 24 h cap, budget, expiry, instant revoke). It can pay only payees the owner promoted. For any other address it can only open a request that the owner must approve. Every refusal is an on-chain event.

**The honest limit.** The code is only as safe as the channel it travels through. If the attacker reads the channel you send the link on, they get the code. Send the link to a saved contact, not as a reply in the thread where the new address arrived.

---

## How it differs from other approaches

The question for every approach: what happens when the attacker owns the key of the address that gets paid?

| Approach | What it checks | Proof from the receiver at payment time? | Attacker who owns the lookalike key |
|---|---|---|---|
| Allowlist (address book, whitelisted payees) | The address is on a list the sender keeps | No | Passes if the address was added by mistake or by a swapped invoice. An agent cannot safely add new vendors itself. |
| Cooling-off delay (new payees wait N hours) | Time passes | No | Waits it out. The delay only helps if someone notices in the window. |
| Registry Confirmation of Payee (name or ERC-8004 lookup) | The address resolves to a registered identity | No, a registry record | Passes if the attacker registered the address. Aevum publishes no registry yet. |
| Session keys, ERC-7715, x402 spend limits | Caps the amount and period | No | Not stopped: they cap how much, not to whom. |
| [Second Look #13](https://dorahacks.io/buidl/53555) | Refuses addresses that look like ones you know | No | Nothing to compare against on a first payment or a swapped invoice address. Similarity says nothing about who holds the key. |
| [PayeeGuard #8](https://dorahacks.io/buidl/51240) | New payout addresses cool off before payable | No | Waits out the cooling-off. |
| [PayeeCheck #2](https://dorahacks.io/buidl/53706) | Human-readable payee names, typo-squat protection | No | A name lookup is as good as who registered the name. |
| [Chequebook #32](https://dorahacks.io/buidl/53621) | Cheques sent as links, claimed from the link | The link is the proof | Closest in mechanism. As described, whoever holds the link claims it, and it is not tied to a receiver address the sender chose and the receiver proves with a signature. |
| [Recall #103](https://dorahacks.io/buidl/53788) | Payer can take a payment back within a window | No | If the payer does not notice in time, the attacker keeps it. |
| **Handshake Send** | Receiver signs with the key **and** presents a code that travelled through the sender's own channel | **Yes, live** | Has the key, not the code: `BadCode`. The real receiver sees the mismatch. |

A test in this repo shows the difference: `contracts/test/NaiveContrast.t.sol` runs the same lookalike attack against a signature-only escrow (the lookalike owner signs and takes the money) and against `HandshakeSend` (the same signature reverts `BadCode`; Alice cancels and is refunded).

Notes. The rows for named entries are based on their one-line descriptions on DoraHacks. We did not read their code, and these are design properties of the approach, not verdicts on their products. The generic rows describe the approach, not a particular vendor. The rest of this README stays on what Handshake Send does and does not do.

---

## Business case

**Beachhead.** DAO and grant treasuries, and payroll tools that pay contractors for the first time. They already have an approval step (a multisig or an approver), they pay in stablecoins, they pay new people regularly, and a wrong first payment is expensive and public. The receiver side is a web claim page and needs no wallet change.

**How it is integrated.** As a module for a Safe or a wallet: before a first payment to a new address, the wallet calls `deposit` instead of `transfer`. The sender-side helpers (`hold id`, code, typed data, relayer client) are self-contained in `lib/handshake.ts`, so a wallet team can lift them. One contract per chain, no admin key, no upgrade path.

**Who pays (a proposal, not built).** No fee on repeat payments to trusted pairs. A small fee on the first, held payment, or a per-seat fee for agent mandates. The testnet contract takes no fee. We have no users yet and make no traction claims.

**Path to mainnet.** An independent review of the contract, a deployment with the production timeout bounds (10 minutes to 7 days), an allowance-based `deposit` for tokens without EIP-3009 (USDT), and a Safe module. See [Roadmap](#roadmap).

---

## Architecture

### (a) Components

```mermaid
flowchart LR
  subgraph Browser
    A["Alice: send, cancel, owner console"]
    B["Bob: claim page, signs Accept"]
    M["Mallory: demo attacker pane"]
  end
  R["Next.js server: relayer routes and scripted agent"]
  H["HandshakeSend on Aevum 44005"]
  T["tUSD8: EIP-3009 and EIP-2612"]
  X["Blockscout: explorer and logs API"]
  A -- "EIP-3009 authorisation, Cancel signature" --> R
  B -- "EIP-712 Accept and code" --> R
  M -- "Accept without the code" --> R
  R -- "deposit, accept, cancelWithSig, refund (legacy txs)" --> H
  A -. "direct cancel, no relayer" .-> H
  H -- "receiveWithAuthorization, transfer, transferFrom" --> T
  H -. "events" .-> X
  X -- "getLogs from the deploy block" --> R
  R -- "audit feed" --> A
```

### (b) Hold state machine

```mermaid
stateDiagram-v2
  [*] --> Held: deposit to a new address, or agent request
  [*] --> Released: deposit to a trusted address within cap, or agent pays an approved payee
  Held --> Held: ownerApprove (agent requests only)
  Held --> Released: accept with code and receiver signature, before expiry
  Held --> Cancelled: cancel or cancelWithSig by the payer, any time
  Held --> Refunded: refund by anyone, after expiry
  Released --> [*]
  Cancelled --> [*]
  Refunded --> [*]
```

Released, Cancelled and Refunded are final. Released pays only the stored receiver. Cancelled and Refunded pay only the payer. No recipient is ever a call parameter. `accept` needs `now < expiry` and `refund` needs `now >= expiry`, so they never overlap. `accept` and `cancel` in the same block: the first mined wins, the second reverts `NotHeld`.

### (c) Agent decision tree (`tryAgentPay`)

```mermaid
flowchart TD
  S["Agent calls tryAgentPay with payee, amount, invoiceRef"] --> C1{"1 mandate revoked?"}
  C1 -- yes --> REF["Refused: event emitted, transaction succeeds, nothing else changes"]
  C1 -- no --> C2{"2 mandate expired?"}
  C2 -- yes --> REF
  C2 -- no --> C3{"3 invoice already seen?"}
  C3 -- yes --> REF
  C3 -- no --> C4{"4 bad payee or amount below 0.01?"}
  C4 -- yes --> REF
  C4 -- no --> C5{"5 over per-payment cap?"}
  C5 -- yes --> REF
  C5 -- no --> C6{"6 over budget left?"}
  C6 -- yes --> REF
  C6 -- no --> C7{"7 over rolling 24 h cap, or 8 spends already?"}
  C7 -- yes --> REF
  C7 -- no --> C8{"8 owner short of allowance or balance?"}
  C8 -- yes --> REF
  C8 -- no --> P{"payee promoted by the owner and amount within payee cap?"}
  P -- yes --> PAID["Paid: tokens go from owner to payee, AgentPaid"]
  P -- no --> HELD["Held for owner: request opened, AgentHeld with reason 10 or 11"]
```

Reason codes 1 to 8 map to checks 1 to 8 in the order the contract runs them (see [Agent mandate reference](#agent-mandate-reference)). Code 9 (`TRANSFER_FAILED`) is a Refused that comes later, when the token itself refuses the transfer.

### (d) Trust ladder

```mermaid
flowchart LR
  L0["L0 New: every payment is held"] -- "receiver accepts with the code" --> L1["L1 Handshaken: direct payments up to the trust cap, one direction, 30 days"]
  L1 -- "owner key only, needs a live L1" --> L2["L2 Agent payee: agent pays up to the payee cap"]
  L1 -- "revokeTrust, expiry" --> L0
  L2 -- "removePayee, revokeTrust, mandate revoked or expired" --> L1
  AG["Agent key"] -. "can open a request, can never promote anyone" .-> L0
```

The agent moves nobody up this ladder. Promotion to L2 is `setPayee`, which is keyed to `msg.sender` (the owner) and needs a live L1 handshake.

### (e) Why the lookalike owner cannot accept

```mermaid
sequenceDiagram
  autonumber
  actor Alice
  participant R as Relayer
  participant C as HandshakeSend
  participant Chat as Saved contact chat (out of band)
  actor Bob
  actor Mallory
  Note over Alice,Mallory: Mallory owns a lookalike of Bob's address and got it into Alice's history
  Alice->>Alice: pick the lookalike, make code and salt, sign the EIP-3009 authorisation
  Alice->>R: hold request (code is not sent)
  R->>C: deposit
  C-->>Alice: HoldCreated, state Held
  Alice->>Chat: claim link with the code, to Bob's saved contact
  Chat-->>Bob: claim link arrives
  Bob->>Bob: opens link, page reads the receiver from the chain
  Note over Bob: addressed to 0x204E...A5B5, not your address
  Bob-->>Alice: reports the mismatch
  Mallory->>R: Accept signed with the lookalike key, no code
  R->>C: accept with a wrong code
  C-->>Mallory: revert BadCode
  Alice->>C: cancel (direct, no relayer)
  C-->>Alice: Cancelled, tokens returned
  Note over Alice,Bob: If the address had been Bob's own, Bob signs Accept with the code and the contract releases to him
```

---

## Deployed contracts

Aevum testnet, chain ID 44005, RPC `https://rpc-test.qday.info`, explorer `https://explorer-test.qday.info`.

| Contract | Address | Explorer | Notes |
|---|---|---|---|
| HandshakeSend (v2) | `0xb8F76538030e715Dc61a35eECAe6a81740fB9528` | [address, verified source](https://explorer-test.qday.info/address/0xb8F76538030e715Dc61a35eECAe6a81740fB9528#code) | Block 5370470, deploy tx [`0x010b1f…c9db00`](https://explorer-test.qday.info/tx/0x010b1f4e8afc54fea177c33a781ae8826f50c31dd0e7b95e11b0d701cdc9db00). Verified on Blockscout. Demo bounds: min timeout 60 s, max 7 days. |
| tUSD8 (not ours) | `0x456569838f1d43009A91ebA4263147Afd7233483` | [address](https://explorer-test.qday.info/address/0x456569838f1d43009A91ebA4263147Afd7233483) | Circle FiatToken v2.2 style, 6 decimals, EIP-3009 and EIP-2612 |

The first deployment, v1 (`0x7dDa276D9c0FC1086E99c83cfA248951FD1C3a35`), is superseded by v2 and is not used. v2 adds epoch-tagged agent requests (cancelling a request from an old mandate cannot inflate a new budget), owner-scoped agent unbinding and a reentrancy guard on `setMandate`.

Demo roles (public testnet burners, hold cents only). Mallory's address matches Bob's on the first three and last three hex characters (both display as `0x204…5B5`), and she holds its real key:

| Role | Address |
|---|---|
| Alice (sender, agent owner) | `0xAFd5d7E391Cf8B5D5029CA58CF7F10355184ed2F` |
| Bob (real receiver) | `0x204027d8005fDC2b952eBeb16B3D362A1E4f25B5` |
| Agent | `0x991839fb26FE406b31D56C0148bf3193Cccc57ed` |
| Relayer | `0x36667F979247318f3E051D739d10120963828D3f` |
| Mallory (owns the lookalike of Bob's address) | `0x204ED2f9F3350B1Dfd5EcEAF2B2C81Db34c5A5B5` |

---

## Core workflows

Every hash below comes from a real run on chain 44005 (2026-12-11): `pnpm e2e` finished **19/19 steps as expected**, and Alice's tUSD8 was 5 before and 5 after (only gas was spent). The full table, with expected versus actual result for each step, is in [docs/demo-run.md](docs/demo-run.md). Attack results are in [docs/attacks.md](docs/attacks.md): **26 PASS, 0 FAIL, 2 covered by Foundry tests only (they need time travel)**.

| # | Workflow | What happens | Transactions |
|---|---|---|---|
| 1 | **First payment** | Alice sends 0.10 tUSD8 to Bob with a trust cap of 0.25. It is HELD. Bob opens the claim link and signs Accept. RELEASED. Alice to Bob is now L1. | hold [`0x2482d27c…`](https://explorer-test.qday.info/tx/0x2482d27c84d364d1d60bd1bfcd0010b3ee450edcf8678854cd5636b11ecbdda0), accept [`0xf5c9ba98…`](https://explorer-test.qday.info/tx/0xf5c9ba98ee7e7c257229723478d6a72158b22c0c0536bf0489550d44847f4176) |
| 2 | **Lookalike save** | Alice sends 0.10 to the lookalike. HELD. Mallory accepts without the code: `BadCode`. Bob sees the mismatch. Alice cancels. | hold [`0x3eaa30a7…`](https://explorer-test.qday.info/tx/0x3eaa30a7c3f89df6b67fc4977865df78239e6a6147498fd9f3b8d2f141f5e4e9), failed accept (`BadCode`) [`0x22b86409…`](https://explorer-test.qday.info/tx/0x22b86409fb847b1decb38826ddb43810c747e726121af974274ae9f1dfcfec90) (and the one in the demo video: [`0xc494a84d…`](https://explorer-test.qday.info/tx/0xc494a84d8d1b620872c996380ab5c780d1f6694fba29ed6a40f4656c35e7bcce)), cancel [`0x143bcb2f…`](https://explorer-test.qday.info/tx/0x143bcb2f50a5fd3e029578c997b7d20390fe3cccdba6ce4629167251b330136c) |
| 3 | **Trusted send, then over cap** | Alice sends 0.20 to Bob: PAID DIRECT. Alice sends 0.40: over the 0.25 cap, HELD again, and she cancels it. | direct [`0x114e053b…`](https://explorer-test.qday.info/tx/0x114e053be05c1ae370d48a85064b4a33efdbd911df3a7637e546edad9f833ec9), held [`0xa390b870…`](https://explorer-test.qday.info/tx/0xa390b8709077b044225dea91104c07fd0c031ff0fe1624ddf0bfc55dbf7397cb), cancel [`0xc3cd80d4…`](https://explorer-test.qday.info/tx/0xc3cd80d4eb516b08d8a1208ae058faa3006b47c026f0ef87c8d278f975845c9e) |
| 4 | **Agent under a mandate** | Mandate: 0.30 per payment, 0.50 per day, 1.00 budget, 1 hour. Owner promotes Bob. Invoice 1 (Bob Design, 0.10) PAID. Invoice 2 (same vendor name, lookalike address) HELD FOR OWNER, owner cancels. Invoice 3 (0.90) REFUSED over the cap. Revoke, then invoice 1 again: REFUSED, revoked. | mandate [`0x10ad3f79…`](https://explorer-test.qday.info/tx/0x10ad3f7998259c0895bfabb617292c62ca4e15af1dfb48733082da6ed43895a3), promote [`0x4d1d8042…`](https://explorer-test.qday.info/tx/0x4d1d804294360df7697f16d0260f471c7afefd34628a8180e93f6be6c218d90c), paid [`0x63b39b39…`](https://explorer-test.qday.info/tx/0x63b39b39f1d8c51dd7e71eadcb8de428e09cd9bf495a583cb7098a953772e3ce), held [`0xca784ead…`](https://explorer-test.qday.info/tx/0xca784eadf872d2378dbb11d93897f103172171a11b4b1b0757baba7daa88a8df), cancel [`0xd4243744…`](https://explorer-test.qday.info/tx/0xd4243744bd512dcf6053e018f84ab36faf6780c53c6ae79a513c06dd819d31c8), refused over cap [`0x780fb40a…`](https://explorer-test.qday.info/tx/0x780fb40a4e89d5934d0c13c853fb8dbfcb4a6db0bb0c26d08fb09c3356f00175), revoke [`0x4d0aadfa…`](https://explorer-test.qday.info/tx/0x4d0aadfacdca73b0252d4dee6222e53d58990b30b2736fd589e2d206b6a0946b), refused revoked [`0xe8d57fa1…`](https://explorer-test.qday.info/tx/0xe8d57fa187866e54dbe535a9f2d8cc66c324ecbba1a5bf630793ca82ab9dcbd7) |
| 5 | **Refund after timeout** | A 60 s hold expires. Accept after expiry reverts `Expired`, then a stranger calls `refund` and the money goes back to Alice (attack A8). | late accept [`0xdc76469f…`](https://explorer-test.qday.info/tx/0xdc76469fa9882615cd2861cc0336d3472aa975358a6fb3740997ca29d942960d), refund [`0xef1913e5…`](https://explorer-test.qday.info/tx/0xef1913e55284fa27e2e2c24e5639816119deadb60a0d5b1b9d98b33f218ce97d) |


---

## Technology integration

### EIP-3009 `receiveWithAuthorization`: the nonce is the intent

tUSD8 supports EIP-3009. The sender signs `ReceiveWithAuthorization(from, to = HandshakeSend, value, validAfter, validBefore, nonce)`. The `nonce` is not random. It is

```
nonce = keccak256(abi.encode(holdId, codeCommit))
holdId = keccak256(abi.encode(contract, chainId, sender, receiver, amount, timeout, trustCap, salt))
```

`deposit` recomputes both from its own arguments and passes the result to the token. If a relayer changes the receiver, amount, timeout, trust cap, salt or code commitment, the nonce differs, the token sees a different message, and the signature fails. So the signature is only valid for exactly this receiver, amount, timeout, cap and code. `receiveWithAuthorization` also requires the caller to be `to`, so only our contract can use it, and it cannot be used as a plain transfer. The contract rejects an authorisation whose `validBefore` is more than 15 minutes ahead, so a stale signed payment cannot be landed later.

### EIP-712 messages

HandshakeSend signs three typed messages under the domain `{name: "HandshakeSend", version: "1", chainId: 44005, verifyingContract}`:

| Type | Fields | Signer |
|---|---|---|
| `Accept` | `holdId, payer, receiver, token, amount, code, deadline` | the receiver |
| `Cancel` | `holdId, deadline` | the payer (gasless cancel) |
| `Bind` | `owner, agent, deadline` | the agent key (consent to serve this owner) |

The contract builds the Accept digest from the stored hold, so only `code` and `deadline` come from the caller. A signature made for another hold, chain, contract, amount or token does not verify. A sample payload is in [docs/api.md](docs/api.md#3-signed-messages).

### EIP-2612 permit for the mandate budget

`setMandate` takes a permit for exactly the mandate `budget`. The owner signs it once, so there is no unlimited approval and no separate approve transaction. A front-run of the permit is harmless as long as the allowance is in place. `Permit.deadline == 0` means "I already approved enough".

### EIP-1271 receivers

Signature checks use OpenZeppelin `SignatureChecker`. A receiver that is a smart contract wallet can accept through EIP-1271, and externally owned accounts go through `ECDSA`, which rejects malleable signatures and the zero address.

### Blockscout logs API

The audit feed does not chunk `eth_getLogs`, which fails beyond 1,000 blocks on Aevum. It reads the event history from the Blockscout logs API (`api?module=logs&action=getLogs`) incrementally, starting at the deploy block and paging past the API's 1,000-record cap, and decodes it with the ABI.

### Starter-kit relayer rails

The relayer is built on the Aevum Starter Kit's rails: its Next.js shell, viem legacy transactions (Aevum rejects typed transactions), and the `@aevum-kit/aevum` chain config and EIP-3009 helpers. The kit's own Checkout relayer and pages were removed. The Handshake relayer builds calldata for `deposit`, `accept`, `cancelWithSig`, `refund` and the demo's token transfers only, and never forwards arbitrary calldata.

### Functions, events and relayer API

Function and event tables built from the ABI and relayer request and response examples are in [docs/api.md](docs/api.md). `node docs/gen-abi-tables.mjs --write` refreshes them.

---

## Agent mandate reference

One mandate per owner, one owner per agent. The agent is its own externally owned account that holds a little tQDAY for gas. The mandate is enforced by `HandshakeSend`, not by an ERC-4337 account or a session-key module.

| Parameter | Meaning | Limit |
|---|---|---|
| `agent` | The key allowed to call `tryAgentPay` | Not the owner. Must sign `Bind(owner, agent, deadline)` so nobody can squat its address. A revoked or expired mandate frees the agent. |
| `perPayCap` | Largest single payment | Greater than 0, at most `dailyCap` |
| `dailyCap` | Most the agent may spend in any rolling 24 h | At most `budget` |
| `budget` | Lifetime total for this mandate | The permit covers exactly this |
| `expiry` | When the mandate ends | At most 30 days ahead |
| Spend ring | The last 8 agent spends | At most 8 agent payments per rolling 24 h (a rate limit) |
| Payee cap | Largest payment to one promoted payee | At most `perPayCap`, ends no later than the L1 handshake |

Only the owner can raise any limit (`setMandate` starts a new epoch and clears the counters). The agent can change nothing but its own spends.

### Reason codes

`Refused` (the transaction succeeds, nothing else changes) and `AgentHeld`:

| Code | Name | Result | Plain text |
|---|---|---|---|
| 1 | `REVOKED` | Refused | The owner revoked this mandate. |
| 2 | `EXPIRED` | Refused | The mandate has expired. |
| 3 | `DUPLICATE_INVOICE` | Refused | This invoice was already paid or is waiting for the owner. |
| 4 | `BAD_PAYEE_OR_AMOUNT` | Refused | The amount is below 0.01, or the payee is not a valid address for this payment. |
| 5 | `OVER_PER_PAYMENT_CAP` | Refused | The payment is larger than the per-payment cap. |
| 6 | `OVER_BUDGET` | Refused | The payment is larger than the budget left. |
| 7 | `OVER_DAILY_CAP` | Refused | It would pass the rolling 24 h cap, or 8 agent payments were already made in 24 h. |
| 8 | `OWNER_FUNDS` | Refused | The owner's wallet lacks the allowance or balance. |
| 9 | `TRANSFER_FAILED` | Refused | The token refused the transfer (for example a blacklist or a pause). |
| 10 | `NEW_PAYEE` | Held for owner | This address is not an approved payee. The owner must approve first. |
| 11 | `OVER_PAYEE_CAP` | Held for owner | An approved payee, but the amount is above that payee's cap. |

Outcomes: `Refused` 0, `Paid` 1, `Held` 2. Hold states: `None` 0, `Held` 1, `Released` 2, `Cancelled` 3, `Refunded` 4.

A held agent request is **not escrowed**: the tokens stay in the owner's wallet. Nobody can accept it until the owner calls `ownerApprove` (the owner's app makes the code and sends the claim link to the vendor's saved contact). On accept the contract does `transferFrom(owner, receiver)` and records a handshake owner to payee, so the owner can then promote the payee. Cancelling or refunding a request moves no tokens, gives the amount back to the budget and the 24 h window, and clears the invoice reference so the real invoice can still be paid. Each request records the mandate epoch it was counted under, and only a request from the current mandate is credited back, so cancelling an old one cannot inflate a new budget.

### Threat model

| Threat | Covered | What happens |
|---|---|---|
| Address poisoning (lookalike in history) | Covered | The first payment is held. The poisoner has the key but not the code: `BadCode`. The real receiver sees the mismatch. Needs the link to go through a channel the attacker does not control. |
| Typo in the address | Covered | The address has no key holder, or a stranger. Nobody can accept without the code. Cancel or wait for the refund. |
| Swapped invoice address (business email compromise) | Partly | Protected only if the claim link goes to a saved contact. If you reply on the same thread the attacker controls, they get the link and the code. |
| Prompt injection or poisoned invoice reaching the agent | Covered for funds | A non-promoted address is only an owner-approval request. The agent cannot promote it. Cost of a successful injection: a held request in the owner's list, and a used slot in the budget until it is cancelled. |
| Agent burns its 8 slots with dust holds | Partly | Dust is 0.01 or more, so it is not free in budget. "Cancel all pending" restores the slots. The owner has to notice. |
| Compromised agent key | Partly | It can spend up to the caps to promoted payees until revoked. It cannot add payees, approve a code, change the mandate or release a hold. |
| Compromised receiver key | Partly | After a handshake it can collect payments up to the trust cap until the trust expires (30 days) or is revoked. A first payment still needs the code. |
| Malicious or failed relayer | Mostly | It cannot redirect funds, change a bound field or accept without a valid signature. It can refuse service. Direct `cancel` and permissionless `refund` need no relayer, but a payer with no gas needs it for `cancelWithSig`. Refund at expiry is the only trustless exit. |
| Mandate squatting (binding someone else's agent address) | Covered | `setMandate` needs the agent key's `Bind` signature. |
| Replay or front-run of Accept | Covered | A hold leaves `Held` once. A front-runner only makes the release to the stored receiver happen sooner. |
| Token admin pause or blacklist (tUSD8) | Not covered | The token owner can freeze the contract's balance or a payer. If a refund transfer fails, the amount goes to a pull balance (`withdrawOwed`). A token pause stops everything. |
| Channel to the receiver is compromised | Not covered | If the attacker reads the claim link, they hold the code. Use a channel you already trust, or scan the QR in person. |

---

## Setup and reproduction

You need Node 22+, [pnpm](https://pnpm.io/installation) 10, and [Foundry](https://book.getfoundry.sh/getting-started/installation).

```bash
git clone --recursive https://github.com/AaroneGeorge/handshake-send.git
cd handshake-send
make install        # Solidity libraries and JS packages
make build          # compile and check the bytecode has no post-Shanghai opcodes
```

### Environment variables

Copy `.env.example` to `.env`. The app reads `web/.env.local`, and scripts read your shell:

```bash
cp .env.example .env
cp .env web/.env.local
set -a; source .env; set +a
```

| Variable | Required | Secret | Meaning |
|---|---|---|---|
| `HS_NETWORK` | no | no | `aevum` (default) or `fork` (local, chain 440050) |
| `HS_RPC_URL` | no | no | RPC override. Default `https://rpc-test.qday.info`, or `http://127.0.0.1:8555` on `fork` |
| `HANDSHAKE_ADDRESS` | no | no | Overrides the address in `deployments/<network>.json` |
| `HANDSHAKE_DEPLOY_BLOCK` | no | no | Where the audit feed starts reading events |
| `RELAYER_PRIVATE_KEY` | yes | **yes** | Submits `deposit`, `accept`, `cancelWithSig`, `refund`. Needs tQDAY only |
| `ALICE_KEY` | yes (demo) | **yes** | Sender and agent owner. Holds the tUSD8 |
| `BOB_KEY` | yes (demo) | **yes** | The real receiver |
| `MALLORY_KEY` | yes (demo) | **yes** | Owner of the lookalike address |
| `AGENT_KEY` | yes (demo) | **yes** | The scripted agent. Needs a little tQDAY |
| `TRUSTED_IP_HEADER` | no | no | Header with the real client IP for rate limits |
| `MIN_TIMEOUT`, `MAX_TIMEOUT` | no | no | Timeout bounds for the deploy script (default 60 s and 7 days) |

No secret is committed. All keys are testnet burners.

### Get test funds (Aevum testnet)

Generate five keys with `cast wallet new` (relayer, Alice, Bob, Mallory, agent) and put them in `.env`.

1. Discord: join https://discord.gg/bYPhjmrSfK, react in `#verify`, run `/faucet <address>`. It gives 1 tQDAY and 5 tUSD8, once per Discord account and once per address. Use it for **Alice**, who needs the tUSD8.
2. Web faucet: https://faucet.qday.info/en gives 5 tQDAY per address per 24 hours. Use it for the **relayer**, **agent** and **Mallory** (gas only), and again for Alice if she runs short.

The whole demo costs about 0.60 tUSD8 net per run, because cancels and refunds return the money.

### Run on a local fork (no funds needed)

```bash
# terminal 1: a local copy of Aevum testnet, chain 440050, with the real tUSD8
make fork

# terminal 2: fund the roles on the fork, deploy, run the app
export FORK_RPC=http://127.0.0.1:8555
for k in RELAYER_PRIVATE_KEY ALICE_KEY BOB_KEY MALLORY_KEY AGENT_KEY; do
  make deal TO=$(cast wallet address --private-key "${!k}") AMOUNT=5
done
cd contracts
forge script script/DeployHandshake.s.sol --rpc-url $FORK_RPC --broadcast --private-key "$RELAYER_PRIVATE_KEY"
cd ..
# put the printed HandshakeSend address in .env as HANDSHAKE_ADDRESS, set HS_NETWORK=fork, then:
cp .env web/.env.local
pnpm dev            # http://localhost:3000
```

### Deploy and verify on Aevum testnet

```bash
cd contracts
forge script script/DeployHandshake.s.sol \
  --rpc-url https://rpc-test.qday.info --broadcast --legacy --account <keystore-name>

forge verify-contract <HandshakeSend address> src/HandshakeSend.sol:HandshakeSend \
  --chain-id 44005 --verifier blockscout --verifier-url https://explorer-test.qday.info/api/ \
  --compiler-version 0.8.24 \
  --constructor-args $(cast abi-encode "constructor(address,uint40,uint40)" \
    0x456569838f1d43009A91ebA4263147Afd7233483 60 604800)
```

`--legacy` is required: Aevum takes legacy transactions only. Set `evm_version = "shanghai"` (already in `contracts/foundry.toml`); Cancun bytecode deploys and then fails with `invalid opcode`. For production use `MIN_TIMEOUT=600`. Put the address and deploy block in `deployments/aevum.json`.

### Run the app, the end-to-end run and the attack suite

```bash
pnpm dev            # http://localhost:3000 (pnpm build, then pnpm --filter web start, for a production run)
pnpm fund           # tops up tQDAY for Alice, Bob, Mallory and the agent from the relayer key (never moves tUSD8)
pnpm e2e            # runs the whole demo flow headless on the chain in HS_NETWORK, prints one row per step, writes docs/demo-run.md
pnpm attacks        # runs the attack suite, prints a tx hash for each line, writes docs/attacks.md
```

The live demo runs as one long-lived Node process (the `Dockerfile` builds the app and starts it with `next start`). The relayer keeps its serial transaction queue, rate limits and caches in memory, so run exactly one instance. `pnpm return-funds` sends test tUSD8 held by the demo roles back to Alice. `pnpm e2e` prints `step | expected | result | tx hash | explorer link`. `pnpm attacks` sends the reverting transactions with a fixed gas limit so the failed transaction shows up on Blockscout.

---

## Tests

| Suite | Command | Result |
|---|---|---|
| Unit and negative tests, on a FiatToken-shaped mock (`TestUSD8`) | `make test-unit` | 86 unit tests and 3 contrast tests, all passing |
| Invariant tests | `make test-invariant` | 6 invariants, 64 runs at depth 30, all holding |
| Fork tests against the real tUSD8 | `make test-fork` | 9 tests, all passing |
| Gas report | `make gas-report` (writes `contracts/gas-report.txt`) | see the table below |
| End to end on chain 44005 | `pnpm e2e` | 19 of 19 steps as expected ([docs/demo-run.md](docs/demo-run.md)) |
| Attack suite on chain 44005 | `pnpm attacks` | 26 PASS, 0 FAIL, 2 covered by Foundry tests only (they need time travel) ([docs/attacks.md](docs/attacks.md)) |

The starter kit's own `Checkout` tests (11 unit, 3 fork) are separate and still run under `make test`.

The three contrast tests in `contracts/test/NaiveContrast.t.sol` put the same attack on a signature-only escrow and on `HandshakeSend`:

- `test_poisoning_1_naiveSignatureOnlyEscrow_lookalikeOwnerSignsAndTakesTheMoney`
- `test_poisoning_2_handshakeSend_lookalikeOwnerSignsButHasNoCode_revertsBadCode_aliceCancelsAndIsRefunded`
- `test_poisoning_3_handshakeSend_realBobWithTheCodeCannotClaimTheLookalikeHold_revertsBadSigner`

Gas, from the unit tests on the mock token (median per call, and the most expensive call seen). Costs on the real tUSD8 may differ slightly; the full table is in [contracts/gas-report.txt](contracts/gas-report.txt).

| Function | Median gas | Max gas |
|---|---|---|
| `deposit` | 222,164 | 222,388 |
| `accept` | 104,710 | 124,198 |
| `cancel` | 60,002 | 65,106 |
| `cancelWithSig` | 54,731 | 74,126 |
| `refund` | 62,771 | 99,284 |
| `tryAgentPay` (approx. 142k to pay, 214k when it opens a request) | 142,102 | 213,601 |
| `setMandate` (with permit) | 204,984 | 204,984 |
| `ownerApprove` | 27,942 | 50,714 |

Fork tests use the real tUSD8 at 6 decimals and sign the EIP-3009 authorisations against the token's real domain. Each negative test asserts the exact custom error or the exact `Refused` reason.

Invariants the tests assert:

| # | Invariant |
|---|---|
| I1 | `token.balanceOf(contract) >= totalHeld + totalOwed` (held sender payments plus pull balances; anyone can donate, so it is `>=`). Agent requests are not escrowed. |
| I2 | A hold leaves `Held` at most once. Terminal states never change. |
| I3 | Released value goes only to the stored receiver. Cancelled and refunded value goes only to the payer (or to the payer's pull balance). |
| I4 | No release without a valid receiver signature, the code behind a non-zero commitment, and `now < expiry`. |
| I5 | The agent key changes nothing but its own spends: never trust, payees, mandates, a code commitment or a release. |
| I6 | For every owner: each agent spend is at most the per-payment cap, any rolling 24 h window at most the daily cap, and the total at most the budget. |
| I7 | A direct payment happens only with a live L1 handshake (sender path) or L2 payee (agent path), and within the cap. |
| I8 | `tryAgentPay` from the bound agent never reverts on a policy failure. |

The invariant test (`contracts/test/invariant/HandshakeInvariant.t.sol`) drives deposit, accept, cancel, refund, agent pay, owner approve and time travel, and checks I1, I2, I3, I6 and I8. Its handler does not call `setMandate`, `revokeMandate` or `setPayee`; those are covered by the unit tests, including the epoch-scoped credit-back. I4, I5 and I7 are covered by the unit and negative tests (wrong code, wrong signer, replay, expiry boundary, agent calls to owner-only functions, direct payment only with live trust).

---

## Known limits

1. **It protects against the wrong address, not a dishonest payee.** If you pay the person you meant to pay and they scam you, this does not help.
2. **The pairing code is only as safe as the channel it travels through.** Send the link to a saved contact, not as a reply to the invoice thread. In a business email compromise the attacker sits in that thread. In person, scan the QR.
3. **Receivers must be able to sign.** Exchange deposit addresses and custodial wallets cannot accept, so they are not protected. The same holds for wrong-network sends to an exchange.
4. **The first payment waits for the receiver.** The default timeout is 24 hours, then anyone can refund the sender.
5. **After a handshake, a compromised receiver key can collect up to the trust cap** until the trust expires (30 days) or either side revokes it.
6. **A compromised agent key can spend up to its caps** to promoted payees until the owner revokes.
7. **Testnet only, unaudited.** Aevum testnet (44005). One relayer. Classical ECDSA signatures: the Aevum post-quantum precompiles are not live.
8. **The code is public on chain after accept.** It is single-use and bound to that hold, so it gives nothing to anyone later.
9. **USDT is not supported.** USDT has no EIP-3009, so the gasless sender path does not carry over. A USDT version needs `approve` then `deposit`, and the sender pays gas. It is on the roadmap.
10. **Relayer gas drain and denial of service are bounded, not removed.** The relayer sends at most 400 transactions per UTC day and 40 per minute across all callers. Each IP gets 30 requests per minute, and the `/api/demo/*` routes only 10 per minute per IP. The demo holds a payment for at most 1 hour (default 15 minutes). The sender can always `cancel` directly, and anyone can `refund` after expiry, without the relayer. A payer who holds no tQDAY relies on the relayer for a gasless cancel. Refund at expiry is the one trustless exit.
11. **A dust floor of 0.01 tUSD8 bounds ring-slot spam.** An injected agent can still use its eight 24 h slots on small requests until the owner cancels them.
12. **tUSD8's admin can pause the token or blacklist an address.** If a refund transfer fails, the money goes to a pull balance the payer can withdraw later.
13. **Everything is public on chain.** Pairs, amounts and payees are visible. Aevum is a validium with one sequencer.
14. **The code stays in the sender's browser** so the link can be sent again. If the sender clears that storage, the hold can still be cancelled or refunded, but the link cannot be rebuilt.
15. **A failed accept with a bad code leaves no on-chain trace** unless someone sends the reverting transaction anyway. The sender is not alerted.
16. **A reverted accept publishes its calldata, including the code.** So the relayer and the app always simulate an accept first and never broadcast one that carries the real code when it would revert. The claim page shows no Accept button when the connected address is not the hold's receiver. Only the deliberate demo "send anyway" transaction (Mallory, with the zero code, never the real one) is broadcast.
17. **The testnet RPC occasionally drops a transaction.** If there is no receipt after 25 s and the node does not know the transaction, the relayer rebroadcasts the same signed transaction once. If it is still unknown 20 s later, the call returns 503 "The network dropped the transaction; please retry". A hold never strands funds in that case: the payer can `cancel` it directly, and anyone can `refund` it after expiry.
18. **The agent's `Bind` consent has no per-agent nonce.** Until its deadline (10 minutes in the app), a previous owner could reuse an old Bind signature after the agent was freed. The impact is low: the deadline is short and the owner still has to call `setMandate`. A nonce in `Bind` is on the roadmap.

---

## Roadmap

- Mainnet deployment after an independent contract review.
- An allowance-based `deposit` for tokens without EIP-3009, including USDT.
- ERC-8004 identity on the claim page, once Aevum publishes a registry.
- A shared list of reported lookalike addresses (needs an anti-abuse design).
- A wallet snap, a Safe module and an SDK (`lib/handshake.ts` is already self-contained).
- Trust that grows with each successful payment and shrinks on a change of address.
- Cross-chain trust records (one contract per chain today).
- A nonce in the agent's `Bind` consent.
- Post-quantum signatures when Aevum ships them.

---

## Credits and licence

Handshake Send is MIT licensed, see [LICENSE](LICENSE).

- Based on the **Aevum Starter Kit** by PQA Labs (MIT), https://github.com/qday-io/aevum-starter-kit: the Foundry layout, fork-test harness, EIP-3009 helpers, relayer rails and Next.js shell.
- [OpenZeppelin Contracts](https://github.com/OpenZeppelin/openzeppelin-contracts) 5.1 (MIT) and [forge-std](https://github.com/foundry-rs/forge-std) (MIT or Apache-2.0), as git submodules.
- Full list in [NOTICE.md](NOTICE.md).

All Handshake Send code was written during the challenge window.
