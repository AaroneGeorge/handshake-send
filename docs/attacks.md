# Handshake Send: attack suite (`pnpm attacks`)

Each row is a real attempt against the deployed contract. Attacks that must fail are sent as real transactions with a
fixed gas limit, so the failed transaction is on chain; the expected custom error is read by simulating the same call
first. `Refused` rows are successful transactions on purpose: an agent's refused payment is an on-chain audit record,
not a revert. Rows that need hours of time travel are covered by the Foundry tests named in the table.

- Network: local fork of Aevum (chain 440050)
- HandshakeSend: `0xAC432bB7Ed71Fea291bf236744cB8ED87A9C582E`
- Date: 2026-12-10 23:53:22 UTC
- Amounts: 0.01-0.06 tUSD8. Every hold is cancelled or refunded and Bob and Mallory hand back what they received.

| # | attack | expected | result | verdict | tx |
|---|---|---|---|---|---|
| A1 | Mallory (owns lookalike) accepts without the code | revert BadCode | revert BadCode (tx reverted) | PASS | `0x37a0a8a7…` |
| A3 | Real Bob accepts the lookalike's hold with its code | revert BadSigner | revert BadSigner (simulated) | PASS | simulated (not broadcast: would leak the code) |
| A19a | Bob's accept signed for chain id 1 | revert BadSigner | revert BadSigner (simulated) | PASS | simulated (not broadcast: would leak the code) |
| A19b | Bob's accept signed for another contract | revert BadSigner | revert BadSigner (simulated) | PASS | simulated (not broadcast: would leak the code) |
| A9 | Mallory refunds before expiry | revert NotExpired | revert NotExpired (tx reverted) | PASS | `0x9d04c04f…` |
| A10 | Mallory cancels Alice's hold | revert NotPayer | revert NotPayer (tx reverted) | PASS | `0x4fe316d9…` |
| A5 | Mallory front-runs Bob's accept (his sig + code) | tx ok, Released | tx ok, Released; paid to Bob (+0.01) | PASS | `0xa3327bee…` |
| A4 | Replay the used Accept | revert NotHeld | revert NotHeld (tx reverted) | PASS | `0x2b498cb3…` |
| A2 | Mallory reuses the code of another hold | revert BadCode | revert BadCode (tx reverted) | PASS | `0xd41e659b…` |
| A6 | Relayer swaps the receiver in deposit | revert Error: invalid signature | revert Error: FiatTokenV2: invalid signature (tx reverted) | PASS | `0x5100d76e…` |
| A7 | Relayer swaps the codeCommit (to know the code) | revert Error: invalid signature | revert Error: FiatTokenV2: invalid signature (tx reverted) | PASS | `0xacacca91…` |
| A20a | Hold to the zero address | revert BadParams | revert BadParams (tx reverted) | PASS | `0x0bad8fe4…` |
| A20b | Hold to self (Alice -> Alice) | revert BadParams | revert BadParams (tx reverted) | PASS | `0x22773252…` |
| A20c | Hold to the HandshakeSend contract | revert BadParams | revert BadParams (tx reverted) | PASS | `0xac2b65a3…` |
| A22 | Stale gasless deposit (validBefore > now + 15 min) | revert BadParams | revert BadParams (tx reverted) | PASS | `0xbb2824db…` |
| A11 | Accept and cancel of one hold in the same block | one succeeds, the other NotHeld | cancel success, accept reverted; accept -> NotHeld; same block: yes | PASS | `0x33b49f90…` `0xf7316f85…` |
| A12a | Agent calls setPayee(mallory) | revert NotHandshaken | revert NotHandshaken (tx reverted) | PASS | `0x158f5577…` |
| A12b | Agent calls ownerApprove on a hold | revert NotPayer | revert NotPayer (tx reverted) | PASS | `0x208b4a90…` |
| A13 | Injected invoice: agent pays a new address; Mallory accepts | AgentHeld(NEW_PAYEE); accept reverts NotApproved | AgentHeld(NEW_PAYEE); accept NotApproved | PASS | `0x8bb80eec…` `0xe267bdec…` |
| A17 | Agent pays the same invoice twice | tx ok, Refused(DUPLICATE_INVOICE) | tx ok, Refused(DUPLICATE_INVOICE) | PASS | `0xce849411…` |
| A14 | Agent over the per-payment cap (0.06 > 0.05) | tx ok, Refused(OVER_PER_PAYMENT_CAP) | tx ok, Refused(OVER_PER_PAYMENT_CAP) | PASS | `0x73a37ed7…` |
| A15 | Agent over the daily cap (0.02 + 0.05 > 0.06) | tx ok, Refused(OVER_DAILY_CAP) | tx ok, Refused(OVER_DAILY_CAP) | PASS | `0xa5a2b7cd…` |
| A15b | Daily cap rolls over after 24 h; 9th spend in 24 h | room returns at exactly 24 h; 9th spend Refused(OVER_DAILY_CAP) | fork test only: contracts/test/HandshakeSend.t.sol test_refused_OVER_DAILY_CAP_rolling24hBoundary, test_rolling24h_spendLeavesWindowAtExactly24h, test_refused_OVER_DAILY_CAP_ninthSpendIn24h | FORK TEST |  |
| A15c | Agent pays after the mandate expired | Refused(EXPIRED) | fork test only: contracts/test/HandshakeSend.t.sol test_refused_EXPIRED | FORK TEST |  |
| A16 | Agent pays after the owner revoked | tx ok, Refused(REVOKED) | tx ok, Refused(REVOKED) | PASS | `0xfb8c70a9…` |
| A21 | Mandate squatting: Mallory binds Alice's agent without its Bind signature | revert BadSigner | revert BadSigner (tx reverted) | PASS | `0xe5de6ddb…` |
| A18 | Dust handshake (cap 0.02), then 0.05 to the trusted pair | TrustSet on accept; 0.05 HoldCreated (held again) | HoldCreated -> TrustSet,Released -> HoldCreated | PASS | `0xaed8fc40…` `0xb3374fd7…` `0x04402c74…` |
| A8 | Accept after expiry (60 s hold); then a stranger refunds | revert Expired; then Refunded to Alice | revert Expired (tx reverted); Refunded to Alice | PASS | `0xc882731d…` `0x35cf5b2d…` |

**Summary:** 26 PASS, 0 FAIL, 2 covered by fork tests only; Alice's tUSD8 9.9 -> 9.9 (all funds back).

Roles: Alice sends and owns the agent mandate; Bob is the real payee; Mallory holds the key of a lookalike of Bob's
address; the relayer submits gasless transactions. A21 and A22 go beyond the spec's list: an agent key cannot be
claimed by someone else's mandate without the agent's own signature, and a signed gasless payment older than
15 minutes cannot be relayed.
