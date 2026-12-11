"use client";

import { useMemo, useState } from "react";
import { isAddress, type Address, type Hex } from "viem";
import {
  claimLink,
  computeCommit,
  computeHoldId,
  fmtAmount,
  lookalikeOf,
  newCode,
  newSalt,
  parseAmount,
  sameAddr,
  shortAddr,
} from "@/lib/handshake";
import { api, ApiError } from "@/lib/client/api";
import { useDemo, useNow, type SentHold } from "@/lib/client/store";
import { AddrPair, Badge, badgeOf, BalanceLine, CopyButton, fmtDuration, LadderChip, Pane, Stepper, TxLink } from "./ui";

const TIMEOUTS = [
  { s: 900, label: "15 min" },
  { s: 3600, label: "1 hour" },
  { s: 86400, label: "24 hours" },
];

export function AlicePane() {
  const { state, local, update, refresh, stalled } = useDemo();
  const now = useNow();
  const [to, setTo] = useState("");
  const [amountText, setAmountText] = useState("0.10");
  const [capText, setCapText] = useState("0.25");
  const [timeout, setTimeoutS] = useState(900);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const alice = state?.roles.alice;
  const bob = state?.roles.bob;
  const mallory = state?.roles.mallory;
  const contacts = state?.contacts ?? [];
  const amount = parseAmount(amountText);
  const trustCap = parseAmount(capText);
  const validTo = isAddress(to) ? (to as Address) : null;
  const look = validTo ? lookalikeOf(validTo, contacts) : null;
  const contact = validTo ? contacts.find((c) => sameAddr(c.address, validTo)) : null;
  const trust = validTo && sameAddr(validTo, bob) ? state?.trust.bob : validTo && sameAddr(validTo, mallory) ? state?.trust.mallory : null;

  // Recent addresses, as the wallet's history shows them: Bob's real one and the lookalike that was dusted in.
  const recent = useMemo(() => {
    const list: { address: Address; note: string }[] = [];
    if (mallory) list.push({ address: mallory, note: "received 0.00 · 3 min ago" });
    if (bob) list.push({ address: bob, note: "sent 0.10 · yesterday" });
    return list;
  }, [bob, mallory]);

  const amountOk = amount !== null && amount >= 10_000n && amount <= 1_000_000n;
  const capOk = trustCap !== null && trustCap <= 100_000_000n;

  async function send() {
    if (!state?.contract || !alice || !validTo || !amountOk || !capOk) return;
    setBusy(true);
    setError(null);
    const code = newCode();
    const salt = newSalt();
    const holdId = computeHoldId(state.contract, state.chainId, {
      sender: alice,
      receiver: validTo,
      amount: amount!,
      timeout,
      trustCap: trustCap!,
      salt,
    });
    const codeCommit = computeCommit(holdId, code);
    const before = state.balances.alice?.tusd8;
    const base: SentHold = {
      holdId,
      code,
      receiver: validTo,
      amount: amount!.toString(),
      trustCap: trustCap!.toString(),
      timeout,
      mode: "held",
      txHash: null,
      at: Date.now(),
      aliceBefore: before,
    };
    try {
      const r = await api.demoSend({ receiver: validTo, amount: amount!.toString(), trustCap: trustCap!.toString(), timeout, codeCommit, salt });
      update((l) => ({ ...l, sent: [{ ...base, mode: r.mode, txHash: r.txHash }, ...l.sent].slice(0, 20) }));
      await refresh();
    } catch (e) {
      const plain = e instanceof ApiError ? e.plain : "Something went wrong.";
      update((l) => ({ ...l, sent: [{ ...base, holdId: null, code: null, mode: "refused" as const, refusal: plain }, ...l.sent].slice(0, 20) }));
      setError(plain);
    } finally {
      setBusy(false);
    }
  }

  const last = local.sent[0];

  return (
    <Pane
      who="Alice"
      tone="alice"
      title="Alice sends"
      sub={alice ? <span className="mono">{shortAddr(alice)}</span> : "not configured"}
    >
      <BalanceLine label="Alice's balance" now={state?.balances.alice?.tusd8} before={last?.aliceBefore} />

      <div className="hs-form">
        <label className="hs-label" htmlFor="hs-to">
          To
        </label>
        <input
          id="hs-to"
          className="field"
          placeholder="0x… or pick below"
          value={to}
          onChange={(e) => setTo(e.target.value.trim())}
          spellCheck={false}
          autoComplete="off"
        />
        <div className="hs-picks">
          {contacts.map((c) => (
            <button key={c.address} type="button" className="hs-pick" onClick={() => setTo(c.address)}>
              <span className="hs-pick-name">{c.name}</span>
              <span className="mono">{shortAddr(c.address)}</span>
              <span className="hs-pick-note">saved contact</span>
            </button>
          ))}
          {recent.map((r) => (
            <button key={r.address} type="button" className="hs-pick" onClick={() => setTo(r.address)}>
              <span className="hs-pick-name">Recent</span>
              <span className="mono">{shortAddr(r.address)}</span>
              <span className="hs-pick-note">{r.note}</span>
            </button>
          ))}
        </div>

        {look && validTo && (
          <div className="notice warn" role="alert">
            <strong>Looks like {look.name}&apos;s address but isn&apos;t.</strong>
            <AddrPair a={validTo} aLabel="You are sending to" b={look.address} bLabel={`${look.name} (saved)`} tone="warn" />
            <span className="fine">The payment will be held, so a mistake here can still be cancelled.</span>
          </div>
        )}
        {contact && <div className="hs-muted hs-small">Saved contact: {contact.name}</div>}

        <div className="hs-row3">
          <div>
            <label className="hs-label" htmlFor="hs-amt">
              Amount
            </label>
            <input id="hs-amt" className="field" inputMode="decimal" value={amountText} onChange={(e) => setAmountText(e.target.value)} />
          </div>
          <div>
            <label className="hs-label" htmlFor="hs-cap" title="After the receiver accepts, payments up to this cap go straight through for 30 days.">
              Trust cap
            </label>
            <input id="hs-cap" className="field" inputMode="decimal" value={capText} onChange={(e) => setCapText(e.target.value)} />
          </div>
          <div>
            <label className="hs-label" htmlFor="hs-timeout">
              Hold for
            </label>
            <select id="hs-timeout" className="field" value={timeout} onChange={(e) => setTimeoutS(Number(e.target.value))}>
              {TIMEOUTS.map((t) => (
                <option key={t.s} value={t.s}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>
        </div>
        {!amountOk && amountText && <div className="hs-error-line">Amount: 0.01 to 1.00 tUSD8 in this demo.</div>}

        {validTo && <LadderChip trust={trust} amount={amount} now={now} />}

        <button type="button" className="btn block" disabled={busy || stalled || !validTo || !amountOk || !capOk || !state?.contract} onClick={send}>
          {busy ? "Sending…" : `Send ${amountOk ? fmtAmount(amount!) : ""} tUSD8`}
        </button>
        <p className="fine">Alice signs once (gasless); the relayer pays the gas. The pairing code is made in this browser.</p>
        {error && (
          <div className="notice bad" role="alert">
            <span>{error}</span>
          </div>
        )}
      </div>

      <div className="hs-list">
        {local.sent.length === 0 && <div className="hs-empty">No payments yet.</div>}
        {local.sent.map((s, i) => (
          <SentCard key={s.holdId ?? `r${s.at}`} s={s} index={i} />
        ))}
      </div>
    </Pane>
  );
}

function SentCard({ s }: { s: SentHold; index: number }) {
  const { state, holdOf, update, refresh, stalled } = useDemo();
  const now = useNow();
  const h = holdOf(s.holdId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const contact = state?.contacts[0];
  const receiverName = state?.contacts.find((c) => sameAddr(c.address, s.receiver))?.name;
  const link = s.holdId && s.code && typeof window !== "undefined" ? claimLink(window.location.origin, s.holdId, s.code) : null;

  if (s.mode === "refused")
    return (
      <article className="hs-card">
        <div className="hs-card-top">
          <Badge kind="REFUSED" />
          <span className="num">{fmtAmount(s.amount)} tUSD8</span>
          <span className="mono hs-muted">→ {shortAddr(s.receiver)}</span>
        </div>
        <p className="hs-reason bad">{s.refusal}</p>
      </article>
    );

  const badge = badgeOf(h, s.mode === "direct" ? "PAID DIRECT" : "SENDING");
  const pairTrust = sameAddr(s.receiver, state?.roles.bob) ? state?.trust.bob : sameAddr(s.receiver, state?.roles.mallory) ? state?.trust.mallory : null;
  const overCapReason =
    pairTrust?.live && BigInt(s.amount) > BigInt(pairTrust.cap)
      ? `Over the ${fmtAmount(pairTrust.cap)} trust cap for this address, so it is held again until the receiver confirms.`
      : null;
  const held = h?.stateName === "Held";
  const left = h ? Math.max(0, h.expiry - now) : s.timeout;

  async function cancel() {
    if (!s.holdId) return;
    setBusy(true);
    setError(null);
    try {
      await api.demoCancel(s.holdId);
      await refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.plain : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  function shareToBob() {
    if (!s.holdId || !s.code) return;
    const holdId = s.holdId as Hex;
    const code = s.code as Hex;
    update((l) => ({
      ...l,
      sent: l.sent.map((x) => (x.holdId === holdId ? { ...x, shared: true } : x)),
      chat: l.chat.some((m) => m.holdId === holdId)
        ? l.chat
        : [...l.chat, { id: holdId, at: Date.now(), holdId, code, amount: s.amount }],
    }));
    setShareOpen(false);
  }

  return (
    <article className={`hs-card ${s.reported && held ? "reported" : ""}`}>
      <div className="hs-card-top">
        <Badge kind={badge} />
        <span className="num hs-strong">{fmtAmount(s.amount)} tUSD8</span>
        <span className="mono hs-muted">
          → {receiverName ? `${receiverName} ` : ""}
          {shortAddr(s.receiver)}
        </span>
      </div>

      {(s.mode === "direct" || h?.direct) && <p className="hs-reason good">Trusted pair, under the cap: paid straight through.</p>}

      {s.mode === "held" && !h?.direct && (
        <>
          {held && (
            <p className="hs-reason">
              {overCapReason ?? "First payment to this address. Held until the receiver confirms they own it."}{" "}
              {left > 0 ? (
                <>
                  Comes back to you in <strong className="num">{fmtDuration(left)}</strong> if nobody accepts.
                </>
              ) : (
                <>Expired: it can be sent back to you now.</>
              )}
            </p>
          )}
          <Stepper h={h} />
          {s.reported && held && (
            <p className="hs-reason bad">
              <strong>Bob says this is not his address.</strong> Cancel it.
            </p>
          )}
          {held && (
            <div className="hs-actions">
              {link && <CopyButton text={link} label="Copy claim link" />}
              {link && (
                <button type="button" className="btn small secondary" onClick={() => setShareOpen((v) => !v)}>
                  {s.shared ? "Resend link" : `Send link to ${contact?.name ?? "Bob"}`}
                </button>
              )}
              <button type="button" className={`btn small ${s.reported ? "warn" : "ghost"}`} disabled={busy || stalled} onClick={cancel}>
                {busy ? "Cancelling…" : "Cancel"}
              </button>
            </div>
          )}
          {shareOpen && (
            <div className="hs-share">
              <p>
                Send this link to Bob&apos;s saved contact, not as a reply to the invoice or chat thread it came from.
              </p>
              <button type="button" className="btn small" onClick={shareToBob}>
                Send to {contact?.name ?? "Bob"} (saved contact)
              </button>
            </div>
          )}
          {s.shared && held && <p className="fine">Link sent to {contact?.name ?? "Bob"}&apos;s saved contact.</p>}
        </>
      )}

      <div className="hs-card-foot">
        {s.txHash && <TxLink hash={s.txHash} label={s.mode === "direct" ? "payment tx" : "hold tx"} />}
        {h?.txs.accept && <TxLink hash={h.txs.accept} label="release tx" />}
        {h?.txs.cancel && <TxLink hash={h.txs.cancel} label="cancel tx" />}
        {h?.txs.refund && <TxLink hash={h.txs.refund} label="refund tx" />}
      </div>
      {error && <p className="hs-reason bad">{error}</p>}
    </article>
  );
}
