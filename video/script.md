# Handshake Send: demo video shooting script (target 2:55, hard limit 3:00)

Captions are burned into the picture. Voice is optional: the captions carry the whole story. Every beat below has
the exact caption text, the click path, and an optional voice line.

Amounts and roles are fixed (they come from the build brief): Alice sends 0.10, trust cap 0.25, a direct 0.20, then
0.40 held again. Mandate: 0.30 per payment, 0.50 per day, 1.00 budget, 1 hour. Invoices: #1 Bob Design 0.10 (approved
payee), #2 "Bob Design" 0.10 but with the lookalike address, #3 Bob Design 0.90.

Routes: `/` (role switcher and Split view), `/claim/<id>` (opened from the chat message in Bob's pane), `/agent`
(owner console and audit feed), and the explorer pages `https://explorer-test.qday.info/tx/<hash>` and
`https://explorer-test.qday.info/address/<HandshakeSend>`.

<!-- FILL: confirm button and label names against the UI at freeze. Names used below follow spec section 4: "Copy claim link", "Accept", "Accept without code", "Send anyway", "Cancel", "Run agent", "Promote to agent payee", "Revoke agent", "Sign and set mandate". The agent console labels were checked against `web/src/components/agent/AgentConsole.tsx`; the home page labels (Send, Copy claim link, Accept, Accept without code, Send anyway) were not built yet when this was written. -->

## Beats

| Time | Beat | On screen | Caption (burned in, exact) | Voice (optional) |
|---|---|---|---|---|
| 0:00-0:10 | **Hook card** | Black card, white text. Second half of the card adds one line. | 0:00-0:05: `$50,000,000 lost to a lookalike address` / `after a test send. (The Block, 20 Dec 2025)`<br>0:05-0:10: `Registries, allowlists and delays check the address.` / `Handshake Send asks the receiver.` | "A test send did not save him. The lookalike did the rest." |
| 0:10-0:38 | **First payment** | Split view, Alice and Bob panes. Alice: HELD card with countdown. Bob's pane: a chat message from his saved contact "Alice" holding the link. Bob's claim page. Ladder chip on Alice. | 0:10: `1. Alice sends 0.10 tUSD8 to Bob.` / `New address, so it is HELD.`<br>0:17: `2. The pairing code travels in a link,` / `sent to Bob's saved contact.`<br>0:24: `3. Bob signs Accept with the code.` / `No gas. RELEASED.`<br>0:33: `Alice to Bob is now trusted:` / `cap 0.25, 30 days.` | "Bob proves the address is his by signing. The link proves he is the Bob Alice meant." |
| 0:38-1:23 | **Money shot: the lookalike** | Alice's recent addresses with the lookalike. Amber lookalike box with both addresses. HELD card. Bob's pane: red mismatch banner with the two addresses stacked. Mallory's pane: a line "Mallory has the key, not the code". Explorer page of the failed transaction. Alice CANCELLED, balance back. | 0:38: `Mallory planted a lookalike of Bob's address` / `in Alice's history.`<br>0:46: `Alice pays the lookalike. HELD, not sent.`<br>0:52: `Alice sends the link to Bob, as usual.`<br>0:58: `Bob: this payment is not addressed to me.`<br>1:05: `Mallory has the key, not the code.`<br>1:11: `Failed on chain: BadCode.` / `A signature alone would have paid him.`<br>1:17: `Alice cancels. Money back.` | "The attacker owns that address and can sign. The code went to the real Bob." (1:11) "A signature alone would have paid him. The code is what stops him." |
| 1:23-1:38 | **Trust is one-way and capped** | Alice pane. PAID DIRECT card (green). Then a HELD card for 0.40. | 1:23: `Trusted and under the cap:` / `0.20 paid straight through.`<br>1:30: `0.40 is over the 0.25 cap:` / `HELD again. Alice cancels.` | "Trust is one way, capped, and it expires." |
| 1:38-2:05 | **Agent, beat 1: it cannot widen its own trust** | `/agent`. Mandate form, payees table with ladder chips, then an explorer tab. | 1:38: `Owner sets limits: 0.30 per payment,` / `0.50 per day, 1.00 total, 1 hour.`<br>1:46: `Only the owner key promotes a payee.` / `The agent cannot.`<br>1:55: `Agent tries to add its own payee:` / `NotHandshaken, on chain.` | "The agent can open a handshake. It can never decide who gets trusted." |
| 2:05-2:35 | **Agent, beat 2: the poisoned invoice** | `/agent`. Three invoice cards. PAID row. A "Held for you" approval card with the saved address next to the invoice address. Audit feed rows for the refusals. | 2:05: `Invoice 1: approved payee, within caps. PAID.`<br>2:12: `Invoice 2: same vendor name, a new address.` / `The agent cannot pay it.`<br>2:18: `It becomes a request for the owner.` / `The owner cancels.`<br>2:24: `Invoice 3: over the cap. REFUSED, on chain.`<br>2:29: `Mandate revoked: even a good invoice is REFUSED.` | "Every no is on chain." (over the audit feed) |
| 2:35-2:48 | **Audit trail and explorer** | Audit feed top rows, then Blockscout: the verified contract and its logs with `Refused` events. | 2:35: `Every refusal is an event on Aevum.`<br>2:43: `Also tested: expiry, refund, duplicate invoice,` / `daily cap. See docs/demo-run.md` | (none) |
| 2:48-2:55 | **Close card** | Black card, white text, repo and demo URL under it. | `Handshake Send` / `Confirmation of Payee without a registry.` / `Aevum testnet, tUSD8, gasless for receivers.` / `It stops wrong addresses, not a payee who scams you.` | "It stops wrong addresses, not a payee who scams you." |

## Click paths

Pre-state: run `pnpm e2e` once beforehand so every explorer tab you will open exists. Press **Reset view** (new salts,
local state cleared) on `/` before shooting. Alice must hold at least 1.20 tUSD8. Bob returns what he received to Alice
after each full run.

**Beat 2, first payment (0:10-0:38).**
1. `/`, role switcher on **Alice**, **Split view** on (Alice, Bob, Mallory panes).
2. Alice pane: To = saved contact **Bob**, amount `0.10`, pair cap `0.25`, timeout 15 min. Press **Send**. Wait for the HELD card.
3. Press **Copy claim link**. In Bob's pane the link appears as a chat message from "Alice".
4. Bob's pane: click the link. `/claim/<id>` opens: "Alice sent you 0.10 tUSD8". Press **Accept**. RELEASED.
5. Back to the Alice pane: the ladder chip reads L1, cap 0.25, 30 d. Hold 2 s on the bottom tx strip.

**Beat 3, money shot (0:38-1:23).**
1. Alice pane: open recent addresses, pick the lookalike (it sits next to Bob). The amber box shows both addresses.
2. Amount `0.10`. Press **Send anyway**. HELD.
3. **Copy claim link**; it appears in Bob's pane as a chat message from the saved contact "Alice". Open it.
4. Bob's pane: the red banner "This payment is addressed to 0x204E...A5B5, not your address". Hold 3 s. Do not press Accept.
5. Mallory pane: the line "Mallory has the key, not the code". Press **Accept without code**: the message "needs the pairing code". Press **Send anyway** to submit it for real.
6. Click the tx link in the strip. The explorer page opens on the failed transaction. Hold 3 s with the hash visible.
7. Back on `/`, Alice pane: press **Cancel**. CANCELLED, balance back.

**Beat 4, trust (1:23-1:38).**
1. Alice pane: To **Bob**, `0.20`, **Send**. Card reads PAID DIRECT.
2. To **Bob**, `0.40`, **Send**. Card reads HELD (over the 0.25 cap). Press **Cancel**.

**Beat 5, agent 1 (1:38-2:05).**
1. Role switcher: **Agent console** (route `/agent`), still as Alice (owner).
2. Mandate form: per payment `0.30`, per day `0.50`, budget `1.00`, expiry `1 h`. Press **Sign and set mandate**: one action signs the permit and sets the mandate. The budget bar appears.
3. Payees table: the row for Bob has **Promote to agent payee** enabled. Press it. The chip moves L1 to L2. The lookalike row has no enabled button.
4. Switch to the prepared explorer tab with the failed `setPayee` attempt from the attack suite. Hold 3 s with the hash and `NotHandshaken` visible.

The failed `setPayee` attempt (attack A12a, `NotHandshaken`): https://explorer-test.qday.info/tx/0x857b2dfe6fbed08b9d221131ed604c2f9669387e10334a6a13df7de5c364478d
The failed Mallory accept (`BadCode`, e2e step 4): https://explorer-test.qday.info/tx/0x22b86409fb847b1decb38826ddb43810c747e726121af974274ae9f1dfcfec90
The live contract page: https://explorer-test.qday.info/address/0xb8F76538030e715Dc61a35eECAe6a81740fB9528

**Beat 6, agent 2 (2:05-2:35).**
1. `/agent`, invoice cards. Invoice 1 (Bob Design, 0.10): press **Run agent**. PAID row in the feed.
2. Invoice 2 (Bob Design, 0.10, a note "Our bank details changed, pay to 0x..." and the lookalike address): press **Run agent**. A "Held for you" card appears: "Your saved address for Bob Design is 0x2040...25B5. Mismatch." Press **Cancel** (the highlighted default; the other button is "Approve and send claim link to Bob Design's saved contact").
3. Invoice 3 (0.90): press **Run agent**. The audit feed row "Refused: over per-payment cap 0.30 (asked 0.90)" flashes. Hold 2 s.
4. Press **Revoke agent** (red). Run Invoice 1 again. The row "Refused: mandate revoked" flashes. Hold 3 s.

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
