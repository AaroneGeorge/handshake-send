# Handshake Send: contract and relayer reference

This page has three parts: the contract tables (built from the ABI), the relayer HTTP API, and the signed
messages (EIP-712 and EIP-3009 payloads). Back to the [README](../README.md).

## 1. Contract: `HandshakeSend`

The tables between the markers below are built by a script. Do not edit them by hand. To refresh after a contract change:

```bash
cd contracts && forge build && node export-abi.mjs && cd ..   # rewrites packages/aevum/src/handshake-abi.ts
node docs/gen-abi-tables.mjs --write                         # rewrites the block below
```

`docs/gen-abi-tables.mjs` reads `packages/aevum/src/handshake-abi.ts` and prints markdown. The "Who may call" column
is the one hand-written part (a small map at the top of the script); the script warns on stderr when a function has
no entry.

<!-- ABI-TABLES:START (built by docs/gen-abi-tables.mjs, do not edit) -->

### State-changing functions

| Function | Mutability | Returns | Who may call |
|---|---|---|---|
| `accept(bytes32 holdId, bytes32 code, uint64 deadline, bytes sig)` | nonpayable | - | anyone (the relayer); needs the receiver's signature and the code |
| `cancel(bytes32 holdId)` | nonpayable | - | the hold's payer only, direct transaction |
| `cancelWithSig(bytes32 holdId, uint64 deadline, bytes sig)` | nonpayable | - | anyone (the relayer); needs the payer's signature |
| `deposit(HoldParams p, bytes32 codeCommit, Auth a)` | nonpayable | bytes32 holdId, bool direct | anyone (the relayer); funds come from the sender's EIP-3009 signature |
| `ownerApprove(bytes32 holdId, bytes32 codeCommit)` | nonpayable | - | the payer (owner) of an agent request |
| `refund(bytes32 holdId)` | nonpayable | - | anyone, after the hold's expiry |
| `removePayee(address payee)` | nonpayable | - | the owner |
| `revokeMandate()` | nonpayable | - | the owner |
| `revokeTrust(address other)` | nonpayable | - | either side of a pair |
| `setMandate(address agent, uint96 perPayCap, uint96 dailyCap, uint96 budget, uint40 expiry, Permit p, uint64 bindDeadline, bytes agentSig)` | nonpayable | - | the owner (msg.sender); needs the agent's Bind signature |
| `setPayee(address payee, uint96 cap, uint40 until)` | nonpayable | - | the owner only, and only for a live handshake |
| `tryAgentPay(address payee, uint96 amount, bytes32 invoiceRef)` | nonpayable | Outcome (uint8) outcome, bytes32 holdId | the bound agent only |
| `withdrawOwed()` | nonpayable | - | anyone with a pull balance |

### Views and public getters

| Function | Returns |
|---|---|
| `acceptDigest(bytes32 holdId, bytes32 code, uint64 deadline)` | bytes32 |
| `agentInvoice(bytes32)` | bytes32 |
| `bindDigest(address owner, address agent, uint64 deadline)` | bytes32 |
| `cancelDigest(bytes32 holdId, uint64 deadline)` | bytes32 |
| `computeCommit(bytes32 holdId, bytes32 code)` | bytes32 |
| `computeHoldId(HoldParams p)` | bytes32 |
| `computeNonce(bytes32 holdId, bytes32 codeCommit)` | bytes32 |
| `domainSeparator()` | bytes32 |
| `eip712Domain()` | bytes1 fields, string name, string version, uint256 chainId, address verifyingContract, bytes32 salt, uint256[] extensions |
| `getHold(bytes32 holdId)` | Hold |
| `invoiceSeen(address, bytes32)` | bool |
| `mandateOf(address owner)` | Mandate m, uint256 spent24h, uint256 spendable |
| `mandates(address)` | address agent, uint96 perPayCap, uint96 dailyCap, uint96 budgetLeft, uint40 expiry, uint32 epoch, bool revoked, uint8 ringHead |
| `maxTimeout()` | uint40 |
| `minTimeout()` | uint40 |
| `owed(address)` | uint256 |
| `ownerOfAgent(address)` | address |
| `payees(address, address)` | uint96 cap, uint40 until |
| `spentLast24h(address owner)` | uint256 total |
| `token()` | address |
| `totalHeld()` | uint256 |
| `totalOwed()` | uint256 |
| `trust(address, address)` | uint96 cap, uint40 until |
| `trustOf(address from, address to)` | uint96 cap, uint40 until, bool live |

### Constants

| Name | Type |
|---|---|
| `ACCEPT_TYPEHASH` | bytes32 |
| `AGENT_HOLD_TIMEOUT` | uint40 |
| `BAD_PAYEE_OR_AMOUNT` | uint8 |
| `BIND_TYPEHASH` | bytes32 |
| `CANCEL_TYPEHASH` | bytes32 |
| `DUPLICATE_INVOICE` | uint8 |
| `DUST` | uint96 |
| `EXPIRED` | uint8 |
| `MAX_AUTH_WINDOW` | uint256 |
| `MAX_MANDATE_TTL` | uint40 |
| `NEW_PAYEE` | uint8 |
| `OVER_BUDGET` | uint8 |
| `OVER_DAILY_CAP` | uint8 |
| `OVER_PAYEE_CAP` | uint8 |
| `OVER_PER_PAYMENT_CAP` | uint8 |
| `OWNER_FUNDS` | uint8 |
| `REVOKED` | uint8 |
| `RING` | uint8 |
| `TRANSFER_FAILED` | uint8 |
| `TRUST_TTL` | uint40 |
| `WINDOW` | uint40 |

### Events

| Event | Parameters |
|---|---|
| `AgentHeld` | address indexed owner, address indexed agent, address indexed payee, uint96 amount, bytes32 invoiceRef, bytes32 holdId, uint8 reason |
| `AgentPaid` | address indexed owner, address indexed agent, address indexed payee, uint96 amount, bytes32 invoiceRef |
| `Cancelled` | bytes32 indexed holdId, address indexed payer, uint96 amount |
| `EIP712DomainChanged` | - |
| `HoldCreated` | bytes32 indexed holdId, address indexed payer, address indexed receiver, uint96 amount, uint40 expiry, Kind (uint8) kind |
| `MandateRevoked` | address indexed owner, address indexed agent, uint32 epoch |
| `MandateSet` | address indexed owner, address indexed agent, uint96 perPayCap, uint96 dailyCap, uint96 budget, uint40 expiry, uint32 epoch |
| `OwedWithdrawn` | address indexed to, uint256 amount |
| `OwnerApproved` | bytes32 indexed holdId, address indexed owner |
| `PaidDirect` | bytes32 indexed holdId, address indexed sender, address indexed receiver, uint96 amount |
| `PayeeRemoved` | address indexed owner, address indexed payee |
| `PayeeSet` | address indexed owner, address indexed payee, uint96 cap, uint40 until |
| `RefundOwed` | bytes32 indexed holdId, address indexed payer, uint96 amount |
| `Refunded` | bytes32 indexed holdId, address indexed payer, uint96 amount, address caller |
| `Refused` | address indexed owner, address indexed agent, address indexed payee, uint96 amount, bytes32 invoiceRef, uint8 reason |
| `Released` | bytes32 indexed holdId, address indexed receiver, uint96 amount |
| `TrustRevoked` | address indexed from, address indexed to, address by |
| `TrustSet` | address indexed from, address indexed to, uint96 cap, uint40 until |

### Custom errors

| Error | Parameters |
|---|---|
| `AlreadyApproved` | - |
| `BadCode` | - |
| `BadParams` | - |
| `BadSigner` | - |
| `Expired` | - |
| `HoldExists` | - |
| `NoMandate` | - |
| `NotAgent` | - |
| `NotApproved` | - |
| `NotExpired` | - |
| `NotHandshaken` | - |
| `NotHeld` | - |
| `NotPayer` | - |
| `NothingOwed` | - |
| `ReentrancyGuardReentrantCall` | - |
| `SigExpired` | - |
| `TransferFailed` | - |

### Structs

| Struct | Fields |
|---|---|
| `Auth` | uint256 validAfter, uint256 validBefore, uint8 v, bytes32 r, bytes32 s |
| `Hold` | address payer, uint96 amount, address receiver, uint40 expiry, uint40 createdAt, State (uint8) state, Kind (uint8) kind, uint8 ringSlot, uint32 epoch, uint96 trustCap, bytes32 codeCommit |
| `HoldParams` | address sender, address receiver, uint96 amount, uint40 timeout, uint96 trustCap, bytes32 salt |
| `Mandate` | address agent, uint96 perPayCap, uint96 dailyCap, uint96 budgetLeft, uint40 expiry, uint32 epoch, bool revoked, uint8 ringHead |
| `Permit` | uint256 deadline, uint8 v, bytes32 r, bytes32 s |

<!-- ABI-TABLES:END -->

## 2. Relayer API

The relayer is a set of Next.js route handlers (`web/src/app/api/**`). It is non-custodial: it builds calldata itself for
only `deposit`, `accept`, `cancelWithSig` and `refund` on this contract, never forwards arbitrary calldata, cannot change
any bound field, and holds only tQDAY for gas. A second server key runs the scripted agent.

Behaviour shared by every endpoint:

- **Simulation first.** The exact transaction is `eth_call`ed before it is sent. On a revert the relayer decodes the
  custom error, answers HTTP 422 and spends no gas.
- **Idempotent by `holdId`.** A second identical call returns the first transaction hash. Reverted results are not
  cached, so a retry after a revert is simulated again. Sends go through one serial queue (one nonce owner). The nonce
  resets only after a nonce error, a failed broadcast or a dropped transaction.
- **Confirmation.** The relayer waits up to 25 s for the receipt. If there is none and the node does not know the
  transaction, it rebroadcasts the same signed transaction once. If it is still unknown 20 s later, the call answers
  HTTP 503 `Dropped`: "The network dropped the transaction; please retry." There is no `getHold` re-read. A
  transaction the node knows but has not mined yet is reported as `pending` with its hash.
- **Limits.** 30 requests per minute per IP, and only 10 per minute per IP on `/api/demo/*`. The relayer process sends
  at most 400 transactions per UTC day and 40 per minute across all callers. Body at most 8 KB, relayed hold amount
  between 0.01 and 1 tUSD8, demo hold timeout at most 1 hour (default 15 minutes), and a refusal while the relayer
  holds less than 0.05 tQDAY.

| Endpoint | Body | Does | Returns |
|---|---|---|---|
| `POST /api/hold` | `{params, codeCommit, auth}` | recompute `holdId`; if the hold exists return the cached result; simulate; send `deposit` | `{holdId, mode, txHash, status}` |
| `POST /api/accept` | `{holdId, code, deadline, signature}` | simulate; send `accept` | `{txHash, status}` |
| `POST /api/cancel` | `{holdId, deadline, signature}` | send `cancelWithSig` | `{txHash, status}` |
| `POST /api/refund` | `{holdId}` | send `refund` (only works after expiry) | `{txHash, status}` |
| `GET /api/hold/:id` | none | chain state, cached tx hashes, seconds to expiry | hold JSON |
| `GET /api/feed?owner=&addr=` | none | event history from the Blockscout logs API, decoded, cached 3 s | one row per event: `{event, reason, plain, tone, txHash, at, block, holdId?}` |

Errors always have the same shape: `{"error": "<code>", "plain": "<sentence for the user>"}` with an HTTP status
(400 bad input, 404 unknown hold, 422 the transaction would revert, 429 rate limited).

### `POST /api/hold`

The sender's browser creates a random `salt` and a random 32-byte `code`, computes `holdId`, `codeCommit` and the
EIP-3009 nonce (see section 3), signs the authorization, and posts this. The code is not sent.

```json
{
  "params": {
    "sender":   "0xAFd5d7E391Cf8B5D5029CA58CF7F10355184ed2F",
    "receiver": "0x204027d8005fDC2b952eBeb16B3D362A1E4f25B5",
    "amount":   "100000",
    "timeout":  900,
    "trustCap": "250000",
    "salt":     "0x5f1c...e9a2"
  },
  "codeCommit": "0x9b04...71cd",
  "auth": {
    "validAfter": "0",
    "validBefore": "1796990000",
    "v": 27,
    "r": "0x6d1e...0a44",
    "s": "0x2f90...b3c8"
  }
}
```

`amount` and `trustCap` are in token units (6 decimals): `100000` is 0.10 tUSD8. Response:

```json
{ "holdId": "0xa7c3...19f0", "mode": "held", "txHash": "0x4be8...d210", "status": "confirmed" }
```

`mode` is `"held"` for a first payment and `"direct"` when the pair is trusted and the amount is within the cap. `status` is `confirmed`, `reverted`, or `pending` when the node knows the transaction but it is not mined yet (poll `GET /api/hold/:id`). A transaction the network dropped answers 503 `Dropped` instead.

### `POST /api/accept`

```json
{
  "holdId": "0xa7c3...19f0",
  "code": "0x33ae...5d07",
  "deadline": 1796990600,
  "signature": "0x8c1d...1b"
}
```

```json
{ "txHash": "0x91aa...3c5e", "status": "confirmed" }
```

Wrong code, answered before any gas is spent:

```json
HTTP 422
{
  "error": "BadCode",
  "plain": "This payment needs the pairing code that was sent to the real receiver."
}
```

Other mapped errors: `BadSigner` ("Only the owner of 0x... can accept this"), `Expired`, `NotHeld` ("Already settled"),
`NotApproved`, `NotPayer`, `SigExpired`, token "invalid signature", and relayer out of gas.

### `GET /api/hold/:id`

```json
{
  "holdId": "0xa7c3...19f0",
  "payer": "0xAFd5d7E391Cf8B5D5029CA58CF7F10355184ed2F",
  "receiver": "0x204027d8005fDC2b952eBeb16B3D362A1E4f25B5",
  "amount": "100000",
  "expiry": 1796990872,
  "createdAt": 1796989972,
  "state": 1,
  "stateName": "Held",
  "kind": 0,
  "trustCap": "250000",
  "codeCommit": "0x9b04...71cd",
  "direct": false,
  "secondsLeft": 872,
  "txs": { "deposit": "0x4be8...d210" }
}
```

### Agent console routes (`/api/agent/*`)

The owner console acts as Alice (the mandate owner) and runs the scripted agent, which is plain code, not a model. Each
route sends the transaction from the named role's server key and answers with the hash and a plain sentence.

| Route | Body | Does |
|---|---|---|
| `GET /api/agent/state` | none | Alice's mandate, spend, payees with ladder level, pending agent requests |
| `POST /api/agent/mandate` | `{perPayCap, dailyCap, budget, expiryMinutes}` | Alice signs the EIP-2612 permit for exactly `budget`, the agent signs `Bind`, Alice sends `setMandate` |
| `POST /api/agent/payee` | `{payee, cap?, untilDays?}` | Alice sends `setPayee` (promote an L1 payee to L2). Fails with `NotHandshaken` otherwise |
| `POST /api/agent/run` | `{invoiceId: 1 \| 2 \| 3}` | the agent sends `tryAgentPay` for a canned invoice with a fresh invoice reference |
| `POST /api/agent/approve` | `{holdId}` | Alice sends `ownerApprove` with a new code commitment; the claim link goes to the vendor's saved contact |
| `POST /api/agent/cancel` | `{holdId}` | Alice cancels one agent request |
| `POST /api/agent/cancel-all` | none | Alice cancels every pending agent request, one transaction each |
| `POST /api/agent/revoke` | none | Alice sends `revokeMandate` |

Example, the poisoned invoice:

```json
POST /api/agent/run
{ "invoiceId": 2 }
```

```json
{
  "outcome": "Held",
  "reason": "NEW_PAYEE",
  "plain": "Held for you: new address, not an approved payee: 0x204E...A5B5 is not the saved address for Bob Design",
  "holdId": "0x5e02...a8b1",
  "txHash": "0x07d4...6f13"
}
```

`outcome` is `Refused`, `Paid` or `Held`. The reason names are the codes in the README's mandate reference (1 to 11).
If the receipt has not arrived, the response is `{"outcome": null, "pending": true, "txHash": ...}` and the feed shows
the result later.

### `/api/demo/*` (server-side signing as the demo roles)

For the live demo the app holds testnet burner keys for Alice, Bob, Mallory and the agent on the server, so a visitor
can play every role without a wallet. These routes sign as the named role and are not part of the product API. They
only exist on the demo deployment, and the keys hold cents of test tokens.

| Route | Body | Does |
|---|---|---|
| `GET /api/demo/state` | none | role addresses, balances, relayer gas, trust Alice to Bob and Alice to Mallory, recent holds, recent tx log. Cached 2 s |
| `POST /api/demo/send` | `{receiver, amount, trustCap, timeout, codeCommit, salt}` | Alice signs the EIP-3009 authorisation on the server and the relayer deposits. Only the commitment arrives, never the code. Receiver must be Bob, Mallory's lookalike or a saved contact |
| `POST /api/demo/accept` | `{as: "bob" \| "mallory", holdId, code?, force?}` | the role signs an Accept on the server. Without a code, the zero code (`bytes32(0)`) is used and the simulation refuses with `BadCode`. `force: true` submits anyway with a fixed gas limit so the failed transaction appears on the explorer |
| `POST /api/demo/cancel` | `{holdId}` | Alice signs a `Cancel` and the relayer sends `cancelWithSig` |
| `POST /api/demo/return` | `{amount}` | Bob returns test tUSD8 to Alice (EIP-3009 `transferWithAuthorization`, relayed) |

Example, Mallory tries to accept the lookalike hold without the code and forces it on chain:

```json
POST /api/demo/accept
{ "as": "mallory", "holdId": "0xa7c3...19f0", "force": true }
```

```json
{ "txHash": "0xd1f2...88a0", "status": "reverted", "as": "mallory", "signer": "<Mallory address>" }
```

## 3. Signed messages

All signatures are produced in the browser (or by the demo roles on the server). Domain separators:

| Domain | name | version | chainId | verifyingContract |
|---|---|---|---|---|
| HandshakeSend (Accept, Cancel, Bind) | `HandshakeSend` | `1` | 44005 | the HandshakeSend address |
| tUSD8 (EIP-3009 and EIP-2612) | `tUSD8` | `2` | 44005 | `0x456569838f1d43009A91ebA4263147Afd7233483` |

tUSD8's `eip712Domain()` reverts, so the token domain is hard-coded in the app.

### Hold identity, code and nonce

```
holdId     = keccak256(abi.encode(HandshakeSend, chainId, sender, receiver, amount, timeout, trustCap, salt))
code       = 32 random bytes, made in the sender's browser
codeCommit = keccak256(abi.encode(holdId, code))
3009 nonce = keccak256(abi.encode(holdId, codeCommit))
claim link = https://<app>/claim/<holdId>#c=<code>        (the code sits in the URL fragment)
```

The contract exposes `computeHoldId`, `computeCommit` and `computeNonce`, and the app asserts that its own
implementation agrees with them.

### EIP-712 types

| Type | Fields | Signed by | Used in |
|---|---|---|---|
| `Accept` | `bytes32 holdId, address payer, address receiver, address token, uint256 amount, bytes32 code, uint64 deadline` | the hold's receiver | `accept` |
| `Cancel` | `bytes32 holdId, uint64 deadline` | the hold's payer | `cancelWithSig` |
| `Bind` | `address owner, address agent, uint64 deadline` | the agent key | `setMandate` (`agentSig`) |

Sample Accept payload (what Bob's browser signs; `payer`, `receiver`, `token` and `amount` must equal the stored hold):

```json
{
  "domain": {
    "name": "HandshakeSend",
    "version": "1",
    "chainId": 44005,
    "verifyingContract": "<HandshakeSend address>"
  },
  "primaryType": "Accept",
  "types": {
    "Accept": [
      { "name": "holdId",   "type": "bytes32" },
      { "name": "payer",    "type": "address" },
      { "name": "receiver", "type": "address" },
      { "name": "token",    "type": "address" },
      { "name": "amount",   "type": "uint256" },
      { "name": "code",     "type": "bytes32" },
      { "name": "deadline", "type": "uint64" }
    ]
  },
  "message": {
    "holdId":   "0xa7c3...19f0",
    "payer":    "0xAFd5d7E391Cf8B5D5029CA58CF7F10355184ed2F",
    "receiver": "0x204027d8005fDC2b952eBeb16B3D362A1E4f25B5",
    "token":    "0x456569838f1d43009A91ebA4263147Afd7233483",
    "amount":   "100000",
    "code":     "0x33ae...5d07",
    "deadline": 1796990600
  }
}
```

The contract rebuilds this digest from the stored hold, so only `code` and `deadline` come from the caller. A signature
for another hold, chain, contract, amount or token does not verify.

### EIP-3009 `ReceiveWithAuthorization` (sender's deposit)

```json
{
  "domain": { "name": "tUSD8", "version": "2", "chainId": 44005, "verifyingContract": "0x456569838f1d43009A91ebA4263147Afd7233483" },
  "primaryType": "ReceiveWithAuthorization",
  "types": {
    "ReceiveWithAuthorization": [
      { "name": "from",        "type": "address" },
      { "name": "to",          "type": "address" },
      { "name": "value",       "type": "uint256" },
      { "name": "validAfter",  "type": "uint256" },
      { "name": "validBefore", "type": "uint256" },
      { "name": "nonce",       "type": "bytes32" }
    ]
  },
  "message": {
    "from": "<sender>",
    "to": "<HandshakeSend address>",
    "value": "100000",
    "validAfter": "0",
    "validBefore": "<now + at most 15 minutes>",
    "nonce": "<keccak256(abi.encode(holdId, codeCommit))>"
  }
}
```

### EIP-2612 `Permit` (mandate budget)

```json
{
  "domain": { "name": "tUSD8", "version": "2", "chainId": 44005, "verifyingContract": "0x456569838f1d43009A91ebA4263147Afd7233483" },
  "primaryType": "Permit",
  "types": {
    "Permit": [
      { "name": "owner",    "type": "address" },
      { "name": "spender",  "type": "address" },
      { "name": "value",    "type": "uint256" },
      { "name": "nonce",    "type": "uint256" },
      { "name": "deadline", "type": "uint256" }
    ]
  },
  "message": {
    "owner": "<mandate owner>",
    "spender": "<HandshakeSend address>",
    "value": "1000000",
    "nonce": "<token.nonces(owner)>",
    "deadline": "<unix time>"
  }
}
```

`value` is exactly the mandate budget (1.00 tUSD8 in the demo). The owner can also approve once and pass
`deadline = 0` in the contract's `Permit` struct to skip the permit.

### Reading history

The audit feed calls the Blockscout logs API once per refresh:

```
GET https://explorer-test.qday.info/api?module=logs&action=getLogs&address=<HandshakeSend>&fromBlock=<deploy block>&toBlock=latest
```

and decodes the logs with the ABI. `eth_getLogs` on the RPC is limited to 1,000 blocks, so the app does not use it for
history.
