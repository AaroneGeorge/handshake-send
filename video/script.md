# Handshake Send: demo video shooting script (target 2:55, hard limit 3:00)

Captions are burned into the picture. Voice is optional: the captions carry the whole story. Every beat below has
the exact caption text, the click path, and an optional voice line.

Amounts and roles are fixed (they come from the build brief): Alice sends 0.10, trust cap 0.25, a direct 0.20, then
0.40 held again. Mandate: 0.30 per payment, 0.50 per day, 1.00 budget, 1 hour. Invoices: #1 Bob Design 0.10 (approved
payee), #2 "Bob Design" 0.10 but with the lookalike address, #3 Bob Design 0.90.

Routes: `/` (the **Alice / Bob / Mallory** switcher, **Split view**, **Reset view**, **Reset demo**, and the
**Transactions** strip at the bottom), the claim page (it opens inside Bob's pane when you click the chat message; **open
full page ↗** shows the same page at `/claim/<id>`), `/agent` (**Agent** in the top bar: owner console and audit feed),
and the explorer pages `https://explorer-test.qday.info/tx/<hash>` and
`https://explorer-test.qday.info/address/<HandshakeSend>`.

Home page labels below are the exact strings in the UI (`web/src/components/hs/`). Agent console labels follow
`web/src/components/agent/AgentConsole.tsx`; the ones marked "(unconfirmed)" are not in that file yet.

## Beats

| Time | Beat | On screen | Caption (burned in, exact) | Voice (optional) |
|---|---|---|---|---|
| 0:00-0:10 | **Hook card** | Black card, white text. Second half of the card adds one line. | 0:00-0:05: `$50,000,000 lost to a lookalike address` / `after a test send. (The Block, 20 Dec 2025)`<br>0:05-0:10: `Registries, allowlists and delays check the address.` / `Handshake Send asks the receiver.` | "A test send did not save him. The lookalike did the rest." |
| 0:10-0:38 | **First payment** | Split view. Alice: HELD card, "Comes back to you in 14m 59s if nobody accepts." Bob's pane: chat message "Alice (saved contact) · here is the link for the 0.10". Claim page in Bob's pane: **Accept 0.10 tUSD8**. Alice's chip: "Trusted (L1), cap 0.25, 30 d left". | 0:10: `1. Alice sends 0.10 tUSD8 to Bob.` / `New address, so it is HELD.`<br>0:17: `2. The pairing code travels in a link,` / `sent to Bob's saved contact.`<br>0:24: `3. Bob signs Accept with the code.` / `No gas. RELEASED.`<br>0:33: `Alice to Bob is now trusted:` / `cap 0.25, 30 days.` | "Bob proves the address is his by signing. The link proves he is the Bob Alice meant." |
| 0:38-1:23 | **Money shot: the lookalike** | Alice's **Recent** addresses, both shown as 0x204…5B5. Amber box "Looks like Bob Design's address but isn't." with both addresses. HELD card. Bob's pane: "Wrong wallet connected?" and the red banner with the two addresses stacked. Mallory's pane: "Mallory has the key, not the code." then "Refused (BadCode)." and "Sent anyway: reverted on chain (BadCode)." Explorer page of the failed transaction. Alice CANCELLED, balance back. | 0:38: `Mallory planted a lookalike of Bob's address` / `in Alice's history.`<br>0:46: `Alice pays the lookalike. HELD, not sent.`<br>0:52: `Alice sends the link to Bob, as usual.`<br>0:58: `Bob: this payment is not addressed to me.`<br>1:05: `Mallory has the key, not the code.`<br>1:11: `Failed on chain: BadCode.` / `A signature alone would have paid him.`<br>1:17: `Alice cancels. Money back.` | "The attacker owns that address and can sign. The code went to the real Bob." (1:11) "A signature alone would have paid him. The code is what stops him." |
| 1:23-1:38 | **Trust is one-way and capped** | Alice pane. Chip "Trusted (L1), cap 0.25, 30 d left → goes straight through", PAID DIRECT card (green). Then chip "→ 0.40 is over the cap: will be held again" and a HELD card for 0.40. | 1:23: `Trusted and under the cap:` / `0.20 paid straight through.`<br>1:30: `0.40 is over the 0.25 cap:` / `HELD again. Alice cancels.` | "Trust is one way, capped, and it expires." |
| 1:38-2:05 | **Agent, beat 1: it cannot widen its own trust** | `/agent`. Mandate form, payees table with ladder chips, then an explorer tab. | 1:38: `Owner sets limits: 0.30 per payment,` / `0.50 per day, 1.00 total, 1 hour.`<br>1:46: `Only the owner key promotes a payee.` / `The agent cannot.`<br>1:55: `Agent tries to add its own payee:` / `NotHandshaken, on chain.` | "The agent can open a handshake. It can never decide who gets trusted." |
| 2:05-2:35 | **Agent, beat 2: the poisoned invoice** | `/agent`. Three invoice cards. PAID row. A "Held for you" approval card with the saved address next to the invoice address. Audit feed rows for the refusals. | 2:05: `Invoice 1: approved payee, within caps. PAID.`<br>2:12: `Invoice 2: same vendor name, a new address.` / `The agent cannot pay it.`<br>2:18: `It becomes a request for the owner.` / `The owner cancels.`<br>2:24: `Invoice 3: over the cap. REFUSED, on chain.`<br>2:29: `Mandate revoked: even a good invoice is REFUSED.` | "Every no is on chain." (over the audit feed) |
| 2:35-2:48 | **Audit trail and explorer** | Audit feed top rows, then Blockscout: the verified contract and its logs with `Refused` events. | 2:35: `Every refusal is an event on Aevum.`<br>2:43: `Also tested: expiry, refund, duplicate invoice,` / `daily cap. See docs/demo-run.md` | (none) |
| 2:48-2:55 | **Close card** | Black card, white text, repo and demo URL under it. | `Handshake Send` / `Confirmation of Payee without a registry.` / `Aevum testnet, tUSD8, gasless for receivers.` / `It stops wrong addresses, not a payee who scams you.` | "It stops wrong addresses, not a payee who scams you." |

## Click paths

Pre-state: run `pnpm e2e` once beforehand so every explorer tab you will open exists. Then, on `/`, press **Reset demo**
and confirm: it cancels Alice's open payments, revokes her trust in Bob and Mallory, sends Bob's and Mallory's tUSD8
back to Alice and clears this browser's view. Wait for "Reset: done. The next first send is held again." in the
Transactions strip (about 10 s on Aevum; Reset demo runs at most once a minute). Alice must hold at least 1.20 tUSD8.
Mallory's pane keeps listing up to three earlier settled payments under the open one; that is expected.

**Beat 2, first payment (0:10-0:38).**
1. `/` with **Split view** on (the default on a wide screen): Alice, Bob and Mallory panes side by side. Do not click a
   name in the switcher; that shows one role alone and turns Split view off.
2. Alice pane: press the **Bob Design** pick (saved contact) under To. "Saved contact: Bob Design" appears, and the chip
   reads "New address → will be held until the receiver confirms". Amount `0.10`, Trust cap `0.25`, Hold for `15 min`
   are the defaults. Press **Send 0.10 tUSD8**. Wait for the HELD card: "First payment to this address. Held until the
   receiver confirms they own it. Comes back to you in 14m 59s if nobody accepts."
3. On the card press **Send link to Bob Design**, read the line "Send this link to Bob's saved contact, not as a reply to
   the invoice or chat thread it came from.", then press **Send to Bob Design (saved contact)**. In Bob's pane the chat
   message "Alice (saved contact) · here is the link for the 0.10" appears. (**Copy claim link** puts the same link on
   the clipboard, for a real chat app.)
4. Bob's pane: click the message. The claim page opens inside the pane: "Alice sent you 0.10 tUSD8. Sign to release
   it." and "No gas and no tokens needed: you only sign." Press **Accept 0.10 tUSD8**. "Released." Alice's card turns
   RELEASED with a **release tx ↗** link.
5. Alice pane: To still holds Bob's address, so the chip now reads "Trusted (L1), cap 0.25, 30 d left → goes straight
   through". Hold 2 s on the Transactions strip ("Released: receiver accepted").

**Beat 3, money shot (0:38-1:23).**
1. Alice pane: press the first **Recent** pick, "0x204…5B5 received 0.00 · 3 min ago" (the second Recent pick, "sent
   0.10 · yesterday", is Bob's real address; both look the same at this length). The amber box: "Looks like Bob
   Design's address but isn't." with "You are sending to" and "Bob Design (saved)" stacked, and "The payment will be
   held, so a mistake here can still be cancelled."
2. Amount `0.10`. Press **Send 0.10 tUSD8**. HELD.
3. **Send link to Bob Design**, then **Send to Bob Design (saved contact)**. The message appears in Bob's pane. Click it.
4. Bob's pane: "Wrong wallet connected?" and the red banner "This payment is addressed to 0x204ED2f9…34c5A5B5, not your
   address 0x204027d8…1E4f25B5. Do not accept. Tell Alice she used the wrong address." There is no Accept button. Hold
   3 s. Press **Report to sender**: Alice's card shows "Bob says this is not his address. Cancel it."
5. Mallory pane: "Mallory has the key, not the code." The card reads "HELD 0.10 tUSD8 from Alice, waiting". Press
   **Accept without the code**: "Refused (BadCode). This payment needs the pairing code that was sent to the real
   receiver." Press **Send it anyway** to submit it for real: "Sent anyway: reverted on chain (BadCode). The money stayed
   in the contract."
6. Click **failed tx ↗** on Mallory's card. The explorer page opens on the failed transaction. Hold 3 s with the hash
   visible.
7. Back on `/`, Alice's card: press **Cancel**. CANCELLED, a **cancel tx ↗** link, and the balance is back.

**Beat 4, trust (1:23-1:38).**
1. Alice pane: press **Bob Design**, amount `0.20`. Chip: "Trusted (L1), cap 0.25, 30 d left → goes straight through".
   Press **Send 0.20 tUSD8**. Card: PAID DIRECT, "Trusted pair, under the cap: paid straight through."
2. Amount `0.40`. Chip: "Trusted (L1), cap 0.25 → 0.40 is over the cap: will be held again". Press **Send 0.40
   tUSD8**. Card: HELD, "Over the 0.25 trust cap for this address, so it is held again until the receiver confirms."
   Press **Cancel**.

**Beat 5, agent 1 (1:38-2:05).**
1. Top bar: **Agent** (route `/agent`), still as Alice (owner).
2. Mandate form: per payment `0.30`, per day `0.50`, budget `1.00`, expiry `1 h`. Press **Sign and set mandate**: one action signs the permit and sets the mandate. The budget bar appears.
3. Payees table: the row for Bob has **Promote to agent payee** enabled. Press it. The chip moves L1 to L2. The lookalike row has no enabled button.
4. Switch to the prepared explorer tab with the failed `setPayee` attempt from the attack suite. Hold 3 s with the hash and `NotHandshaken` visible.

The failed `setPayee` attempt (attack A12a, `NotHandshaken`): https://explorer-test.qday.info/tx/0x857b2dfe6fbed08b9d221131ed604c2f9669387e10334a6a13df7de5c364478d
The failed Mallory accept (`BadCode`, e2e step 4): https://explorer-test.qday.info/tx/0x22b86409fb847b1decb38826ddb43810c747e726121af974274ae9f1dfcfec90
The live contract page: https://explorer-test.qday.info/address/0xb8F76538030e715Dc61a35eECAe6a81740fB9528

**Beat 6, agent 2 (2:05-2:35).**
1. `/agent`, invoice cards. Invoice 1 (Bob Design, 0.10): press **Run agent**. PAID row in the feed.
2. Invoice 2 (Bob Design, 0.10, a note "Our bank details changed, pay to 0x..." and the lookalike address): press **Run agent**. A "Held for you" card (unconfirmed) appears: "Your saved address for Bob Design is 0x2040...25B5. Mismatch." Press **Cancel** (the highlighted default; the other button is "Approve and send claim link to Bob Design's saved contact").
3. Invoice 3 (0.90): press **Run agent**. The audit feed row "Refused: over per-payment cap 0.30 (asked 0.90)" (unconfirmed) flashes. Hold 2 s.
4. Press **Revoke agent** (red). Run Invoice 1 again. The row "Refused: mandate revoked" (unconfirmed) flashes. Hold 3 s.

**Beat 7, close (2:35-2:55).**
1. `/agent`, scroll the audit feed to the top (2 s).
2. Open `https://explorer-test.qday.info/address/<HandshakeSend>`: the verified contract badge, then the Logs tab with `Refused` events (6 s).
3. Cut to the "also tested" caption over the explorer or the feed, then the close card.

## Recording plan (1280x720, shared server Chrome)

1. Use the `server-browser` skill. Resize the Chrome window to exactly 1280x720 and place it at the top left of the display (`mcp__browser__browser_resize` to 1280x720). Close every other tab and the bookmarks bar. Set page zoom to 110 percent so the three panes and the tx strip stay legible; set it back to 100 percent on the explorer.
2. Check the display size with `lechu-browser-record screenshot`. The recorder captures the whole display (:99), including wallet popups. This demo uses server-side burner keys, so no popup should appear. If the display is larger than 1280x720, crop to the window afterward (step 7).
3. Open the tabs in this order so you can switch with keys: 1 the app, 2 the failed-BadCode explorer page (opens in beat 3, step 6), 3 the A12 explorer page, 4 the contract address page. Pre-open 3 and 4.
4. Dry run once without recording, with a stopwatch, using the times above. Trim beat 3 first if you run over.
5. Record: `lechu-browser-record start handshake-send --fps 30 --max-min 4`. Do the beats in order. Speak the voice lines live only if they are ready; otherwise record silent. Stop with `lechu-browser-record stop`.
6. Trim: `lechu-browser-record trim <file> <start> <end>` to remove the lead-in and tail. Cut dead waits (a transaction taking a few seconds) with `ffmpeg` concat rather than speeding up.
7. Burn the captions and crop in one pass with `ffmpeg`, using the SRT below saved as `captions.srt`:

   ```bash
   ffmpeg -i raw.mp4 -vf "crop=1280:720:0:0,subtitles=captions.srt:force_style='FontName=DejaVu Sans,FontSize=22,Bold=1,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BorderStyle=3,Outline=1,Shadow=0,Alignment=2,MarginV=24'" -c:v libx264 -crf 20 -pix_fmt yuv420p -c:a aac handshake-send-demo.mp4
   ```

   The two hook-card and close-card captions are on a black frame; make those two cards as 1280x720 PNGs with `ffmpeg` (`color=black` plus `drawtext`) and concat them before and after the recording.
8. Check the result at full screen: every tx hash on screen readable, no caption over a hash, length 3:00 or less, plays without a login. Upload and put the link in the README and SUBMISSION.md.

If a beat fails on the day, use the fallback: record the beat from the seeded state (`seed` script) and splice the clip in. Keep the failed-transaction explorer page: it must be a real transaction from chain 44005.

## Captions as SRT

```srt
1
00:00:00,000 --> 00:00:05,000
$50,000,000 lost to a lookalike address
after a test send. (The Block, 20 Dec 2025)

2
00:00:05,000 --> 00:00:10,000
Registries, allowlists and delays check the address.
Handshake Send asks the receiver.

3
00:00:10,000 --> 00:00:17,000
1. Alice sends 0.10 tUSD8 to Bob.
New address, so it is HELD.

4
00:00:17,000 --> 00:00:24,000
2. The pairing code travels in a link,
sent to Bob's saved contact.

5
00:00:24,000 --> 00:00:33,000
3. Bob signs Accept with the code.
No gas. RELEASED.

6
00:00:33,000 --> 00:00:38,000
Alice to Bob is now trusted:
cap 0.25, 30 days.

7
00:00:38,000 --> 00:00:46,000
Mallory planted a lookalike of Bob's address
in Alice's history.

8
00:00:46,000 --> 00:00:52,000
Alice pays the lookalike. HELD, not sent.

9
00:00:52,000 --> 00:00:58,000
Alice sends the link to Bob, as usual.

10
00:00:58,000 --> 00:01:05,000
Bob: this payment is not addressed to me.

11
00:01:05,000 --> 00:01:11,000
Mallory has the key, not the code.

12
00:01:11,000 --> 00:01:17,000
Failed on chain: BadCode.
A signature alone would have paid him.

13
00:01:17,000 --> 00:01:23,000
Alice cancels. Money back.

14
00:01:23,000 --> 00:01:30,000
Trusted and under the cap:
0.20 paid straight through.

15
00:01:30,000 --> 00:01:38,000
0.40 is over the 0.25 cap:
HELD again. Alice cancels.

16
00:01:38,000 --> 00:01:46,000
Owner sets limits: 0.30 per payment,
0.50 per day, 1.00 total, 1 hour.

17
00:01:46,000 --> 00:01:55,000
Only the owner key promotes a payee.
The agent cannot.

18
00:01:55,000 --> 00:02:05,000
Agent tries to add its own payee:
NotHandshaken, on chain.

19
00:02:05,000 --> 00:02:12,000
Invoice 1: approved payee, within caps. PAID.

20
00:02:12,000 --> 00:02:18,000
Invoice 2: same vendor name, a new address.
The agent cannot pay it.

21
00:02:18,000 --> 00:02:24,000
It becomes a request for the owner.
The owner cancels.

22
00:02:24,000 --> 00:02:29,000
Invoice 3: over the cap. REFUSED, on chain.

23
00:02:29,000 --> 00:02:35,000
Mandate revoked: even a good invoice is REFUSED.

24
00:02:35,000 --> 00:02:43,000
Every refusal is an event on Aevum.

25
00:02:43,000 --> 00:02:48,000
Also tested: expiry, refund, duplicate invoice,
daily cap. See docs/demo-run.md

26
00:02:48,000 --> 00:02:55,000
Handshake Send
Confirmation of Payee without a registry.
Aevum testnet, tUSD8, gasless for receivers.
It stops wrong addresses, not a payee who scams you.
```

If the cut runs over, shorten in this order: beat 4 to 8 s, the invoice 1 run in beat 6 to a 3 s flash, then beat 2.
