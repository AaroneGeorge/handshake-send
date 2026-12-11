"use client";

import { useState } from "react";
import { claimPath, fmtAmount, parseAmount, sameAddr, shortAddr } from "@/lib/handshake";
import { api, ApiError } from "@/lib/client/api";
import { useDemo } from "@/lib/client/store";
import { ClaimView, type Identity } from "./ClaimView";
import { Badge, badgeOf, BalanceLine, Pane, TxLink } from "./ui";

export function BobPane() {
  const { state, local, update, holdOf, refresh } = useDemo();
  const bob = state?.roles.bob;
  const identity: Identity | null = bob ? { kind: "demo", role: "bob", name: "Bob", address: bob } : null;
  const open = local.openClaim ? local.chat.find((m) => m.holdId === local.openClaim) : null;

  // Holds addressed to Bob that he has no link for: unsolicited, no code, cannot be accepted.
  const linked = new Set(local.chat.map((m) => m.holdId.toLowerCase()));
  const unlinked = (state?.holds ?? []).filter((h) => bob && sameAddr(h.receiver, bob) && h.stateName === "Held" && !linked.has(h.holdId.toLowerCase()));

  return (
    <Pane who="Bob" tone="bob" title="Bob receives" sub={bob ? <span className="mono">{shortAddr(bob)}</span> : "not configured"}>
      <BalanceLine label="Bob's balance" now={state?.balances.bob?.tusd8} />

      <div className="hs-chat" aria-label="Messages from Alice">
        <div className="hs-chat-head">Messages</div>
        {local.chat.length === 0 && <div className="hs-empty small">No links yet. Alice&apos;s claim links arrive here.</div>}
        {local.chat.map((m) => {
          const h = holdOf(m.holdId);
          return (
            <button
              key={m.id}
              type="button"
              className={`hs-bubble ${local.openClaim === m.holdId ? "open" : ""}`}
              onClick={() => update((l) => ({ ...l, openClaim: l.openClaim === m.holdId ? null : m.holdId }))}
            >
              <span className="hs-bubble-from">Alice (saved contact)</span>
              <span>here is the link for the {fmtAmount(m.amount)}</span>
              <span className="hs-bubble-link mono">{claimPath(m.holdId, m.code).slice(0, 26)}…</span>
              {h && <Badge kind={badgeOf(h)} />}
            </button>
          );
        })}
      </div>

      {open && (
        <div className="hs-embedded">
          <div className="hs-embedded-head">
            <span>Claim page</span>
            <a href={claimPath(open.holdId, open.code)} target="_blank" rel="noreferrer" className="hs-small">
              open full page ↗
            </a>
          </div>
          <ClaimView holdId={open.holdId} code={open.code} identity={identity} />
        </div>
      )}

      {unlinked.length > 0 && (
        <div className="hs-list">
          <div className="hs-chat-head">Inbox: held for Bob, no link</div>
          {unlinked.map((h) => (
            <article key={h.holdId} className="hs-card">
              <div className="hs-card-top">
                <Badge kind={badgeOf(h)} />
                <span className="num">{fmtAmount(h.amount)} tUSD8</span>
                <span className="hs-muted">unverified, no code</span>
              </div>
              <p className="fine">Bob can accept only with the claim link from the sender.</p>
            </article>
          ))}
        </div>
      )}

      <ReturnFunds />
    </Pane>
  );
}

/** Demo housekeeping: Bob gives the test tUSD8 he received back to Alice (gasless, relayed). */
function ReturnFunds() {
  const { refresh, stalled } = useDemo();
  const [amt, setAmt] = useState("0.30");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; hash?: string } | null>(null);
  const value = parseAmount(amt);
  return (
    <details className="hs-return">
      <summary>Return test funds to Alice</summary>
      <div className="hs-return-row">
        <input className="field" value={amt} onChange={(e) => setAmt(e.target.value)} inputMode="decimal" aria-label="Amount to return" />
        <button
          type="button"
          className="btn small secondary"
          disabled={busy || stalled || !value}
          onClick={async () => {
            setBusy(true);
            setMsg(null);
            try {
              const r = await api.demoReturn(value!.toString());
              setMsg({ ok: true, text: `Returned ${fmtAmount(value!)} tUSD8.`, hash: r.txHash });
              await refresh();
            } catch (e) {
              setMsg({ ok: false, text: e instanceof ApiError ? e.plain : "Something went wrong." });
            } finally {
              setBusy(false);
            }
          }}
        >
          Return
        </button>
      </div>
      {msg && (
        <p className={`hs-reason ${msg.ok ? "good" : "bad"}`}>
          {msg.text} {msg.hash && <TxLink hash={msg.hash} />}
        </p>
      )}
    </details>
  );
}
