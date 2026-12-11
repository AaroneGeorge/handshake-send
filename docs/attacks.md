# Handshake Send: attack suite (`pnpm attacks`)

Each row is a real attempt against the deployed contract. Attacks that must fail are sent as real transactions with a
fixed gas limit, so the failed transaction is on chain; the expected custom error is read by simulating the same call
first. `Refused` rows are successful transactions on purpose: an agent's refused payment is an on-chain audit record,
not a revert. Rows that need hours of time travel are covered by the Foundry tests named in the table.

- Network: Aevum testnet (chain 44005)
- HandshakeSend: [`0xb8F76538030e715Dc61a35eECAe6a81740fB9528`](https://explorer-test.qday.info/address/0xb8F76538030e715Dc61a35eECAe6a81740fB9528)
- Date: 2026-12-11 00:01:58 UTC
- Amounts: 0.01-0.06 tUSD8. Every hold is cancelled or refunded and Bob and Mallory hand back what they received.

| # | attack | expected | result | verdict | tx |
|---|---|---|---|---|---|
| A1 | Mallory (owns lookalike) accepts without the code | revert BadCode | revert BadCode (tx reverted) | PASS | [0x8a188b2c…](https://explorer-test.qday.info/tx/0x8a188b2cf3bc9bf80253bc737251af3b80d2e9cd0a6d2e3bf6135950ff491fc3) |
| A3 | Real Bob accepts the lookalike's hold with its code | revert BadSigner | revert BadSigner (simulated) | PASS | simulated (not broadcast: would leak the code) |
| A19a | Bob's accept signed for chain id 1 | revert BadSigner | revert BadSigner (simulated) | PASS | simulated (not broadcast: would leak the code) |
| A19b | Bob's accept signed for another contract | revert BadSigner | revert BadSigner (simulated) | PASS | simulated (not broadcast: would leak the code) |
| A9 | Mallory refunds before expiry | revert NotExpired | revert NotExpired (tx reverted) | PASS | [0xbc49862b…](https://explorer-test.qday.info/tx/0xbc49862bccee3687c0454bd15f2823bc27a6b40d3ab3e2c39bd86c7dfa2a9d9e) |
| A10 | Mallory cancels Alice's hold | revert NotPayer | revert NotPayer (tx reverted) | PASS | [0xfcd3ef11…](https://explorer-test.qday.info/tx/0xfcd3ef113c7545f57f9a34c4404008094ce9b1f7ed241c4264f2c7c5bd515395) |
| A5 | Mallory front-runs Bob's accept (his sig + code) | tx ok, Released | tx ok, Released; paid to Bob (+0.01) | PASS | [0x7f0aff5a…](https://explorer-test.qday.info/tx/0x7f0aff5aee87c65e55fadc763dade540eb420446e2e3395b23953a38cf5c33df) |
| A4 | Replay the used Accept | revert NotHeld | revert NotHeld (tx reverted) | PASS | [0x630dcdfb…](https://explorer-test.qday.info/tx/0x630dcdfbb2353fe97302cfb592b7bcef6df415021106a54260a57eecfd7130f7) |
| A2 | Mallory reuses the code of another hold | revert BadCode | revert BadCode (tx reverted) | PASS | [0x4ce529cd…](https://explorer-test.qday.info/tx/0x4ce529cda9ff91edf7ab2bf74c9cbab1ed351de3a0196a717582ea812bfe5acb) |
| A6 | Relayer swaps the receiver in deposit | revert Error: invalid signature | revert Error: FiatTokenV2: invalid signature (tx reverted) | PASS | [0xbfdb8139…](https://explorer-test.qday.info/tx/0xbfdb81390ac6dcd9c5354b77d6de8f9a9e7f13e1ee696545c124aa07cfb51bc1) |
| A7 | Relayer swaps the codeCommit (to know the code) | revert Error: invalid signature | revert Error: FiatTokenV2: invalid signature (tx reverted) | PASS | [0xd3c3684d…](https://explorer-test.qday.info/tx/0xd3c3684dc9b1e50387c38a65f64d93eb6eeaf306f9c9a6e12651abf0efa2590e) |
| A20a | Hold to the zero address | revert BadParams | revert BadParams (tx reverted) | PASS | [0xa2bf30d1…](https://explorer-test.qday.info/tx/0xa2bf30d1e2949a0d0e2e3f33f02d9df21092982d733fa4d1e3b5cfed26ab60ca) |
| A20b | Hold to self (Alice -> Alice) | revert BadParams | revert BadParams (tx reverted) | PASS | [0xabee67d9…](https://explorer-test.qday.info/tx/0xabee67d96a109ce62a1bee521d17e4f96213e32018db35421c9bfdf0a47b0cac) |
| A20c | Hold to the HandshakeSend contract | revert BadParams | revert BadParams (tx reverted) | PASS | [0xd254abd9…](https://explorer-test.qday.info/tx/0xd254abd92b48c4f11571a42dc296d2081838aa88bdb499c5f76b5fb2a20120a2) |
| A22 | Stale gasless deposit (validBefore > now + 15 min) | revert BadParams | revert BadParams (tx reverted) | PASS | [0x317cb8bc…](https://explorer-test.qday.info/tx/0x317cb8bc6f15168595a4fc337c955aa9fd84f973d6b3055d96f560c94e2f905a) |
| A11 | Accept and cancel of one hold in the same block | one succeeds, the other NotHeld | cancel success, accept reverted; accept -> NotHeld; same block: yes | PASS | [0x21b0f14e…](https://explorer-test.qday.info/tx/0x21b0f14e5b669bc00241c659cc7f425c0d8f7360913abe0fccc79b2a371b1c1a) [0x3e1b7964…](https://explorer-test.qday.info/tx/0x3e1b7964709730a5205cf6fc87785cc31b55a8cb1db24b8e39565ecc7a82ffbd) |
| A12a | Agent calls setPayee(mallory) | revert NotHandshaken | revert NotHandshaken (tx reverted) | PASS | [0x857b2dfe…](https://explorer-test.qday.info/tx/0x857b2dfe6fbed08b9d221131ed604c2f9669387e10334a6a13df7de5c364478d) |
| A12b | Agent calls ownerApprove on a hold | revert NotPayer | revert NotPayer (tx reverted) | PASS | [0x72f7b897…](https://explorer-test.qday.info/tx/0x72f7b897d8dfe6cbb71913815365c18c7a72a5fd8ac661412eee9937a268ffb2) |
| A13 | Injected invoice: agent pays a new address; Mallory accepts | AgentHeld(NEW_PAYEE); accept reverts NotApproved | AgentHeld(NEW_PAYEE); accept NotApproved | PASS | [0xc2fac84d…](https://explorer-test.qday.info/tx/0xc2fac84d7ba590d452199e58cce570bd33e01f8a797c90007093673e944eac0f) [0x2b30f100…](https://explorer-test.qday.info/tx/0x2b30f1009f92cd76e5d98904f0751fd34b860e72b26f8b31d4f3edabab23a1b7) |
| A17 | Agent pays the same invoice twice | tx ok, Refused(DUPLICATE_INVOICE) | tx ok, Refused(DUPLICATE_INVOICE) | PASS | [0x1759a733…](https://explorer-test.qday.info/tx/0x1759a7331b65bee6e2794784fb9b1949240dc3611b8136fe967fda8d04c6d73c) |
| A14 | Agent over the per-payment cap (0.06 > 0.05) | tx ok, Refused(OVER_PER_PAYMENT_CAP) | tx ok, Refused(OVER_PER_PAYMENT_CAP) | PASS | [0x9aa61484…](https://explorer-test.qday.info/tx/0x9aa614842641efb00fcea70f0ca8b218085fb2a1313130f890c9d34cfbb46759) |
| A15 | Agent over the daily cap (0.02 + 0.05 > 0.06) | tx ok, Refused(OVER_DAILY_CAP) | tx ok, Refused(OVER_DAILY_CAP) | PASS | [0xddd49289…](https://explorer-test.qday.info/tx/0xddd492890636d8fd35e3b0577915f76ba293af0cc4981b5fabc80763f5e295a7) |
| A15b | Daily cap rolls over after 24 h; 9th spend in 24 h | room returns at exactly 24 h; 9th spend Refused(OVER_DAILY_CAP) | Foundry test only (needs time travel): contracts/test/HandshakeSend.t.sol test_refused_OVER_DAILY_CAP_rolling24hBoundary, test_rolling24h_spendLeavesWindowAtExactly24h, test_refused_OVER_DAILY_CAP_ninthSpendIn24h | FOUNDRY |  |
| A15c | Agent pays after the mandate expired | Refused(EXPIRED) | Foundry test only (needs time travel): contracts/test/HandshakeSend.t.sol test_refused_EXPIRED | FOUNDRY |  |
| A16 | Agent pays after the owner revoked | tx ok, Refused(REVOKED) | tx ok, Refused(REVOKED) | PASS | [0xe01150ab…](https://explorer-test.qday.info/tx/0xe01150ab32510844865a0f8daa69308e2382000de1efd4b2b008702f690df319) |
| A21 | Mandate squatting: Mallory binds Alice's agent without its Bind signature | revert BadSigner | revert BadSigner (tx reverted) | PASS | [0xda43354d…](https://explorer-test.qday.info/tx/0xda43354d4204bea689ee398a823b974ad9da8fbb4832794e0aaaa3fa2241f700) |
| A18 | Dust handshake (cap 0.02), then 0.05 to the trusted pair | TrustSet on accept; 0.05 HoldCreated (held again) | HoldCreated -> TrustSet,Released -> HoldCreated | PASS | [0x567cb81f…](https://explorer-test.qday.info/tx/0x567cb81f61af0ed808a38f029678537b505906a0ebb4bf8c927c087b36003676) [0xfd03c93d…](https://explorer-test.qday.info/tx/0xfd03c93d2ba8409db5a6253f08ea7d7df5521671557afd38d62c81563a486cb9) [0x54379fd0…](https://explorer-test.qday.info/tx/0x54379fd06e1668ae4353f6fd2683317182993691bee49a2ac9dd6831d5e73e19) |
| A8 | Accept after expiry (60 s hold); then a stranger refunds | revert Expired; then Refunded to Alice | revert Expired (tx reverted); Refunded to Alice | PASS | [0xdc76469f…](https://explorer-test.qday.info/tx/0xdc76469fa9882615cd2861cc0336d3472aa975358a6fb3740997ca29d942960d) [0xef1913e5…](https://explorer-test.qday.info/tx/0xef1913e55284fa27e2e2c24e5639816119deadb60a0d5b1b9d98b33f218ce97d) |

**Summary:** 26 PASS, 0 FAIL, 2 covered by Foundry tests only (need time travel); Alice's tUSD8 5 -> 5 (all funds back).

Roles: Alice sends and owns the agent mandate; Bob is the real payee; Mallory holds the key of a lookalike of Bob's
address; the relayer submits gasless transactions. A21 and A22 go beyond the spec's list: an agent key cannot be
claimed by someone else's mandate without the agent's own signature, and a signed gasless payment older than
15 minutes cannot be relayed.
