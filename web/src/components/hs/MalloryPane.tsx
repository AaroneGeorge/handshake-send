"use client";

import { fmtAmount, sameAddr, shortAddr } from "@/lib/handshake";
import { api, ApiError, type HoldView } from "@/lib/client/api";
import { useDemo } from "@/lib/client/store";
import { AddrPair, Badge, badgeOf, BalanceLine, Pane, TxLink } from "./ui";

export function MalloryPane() {
  const { state } = useDemo();
  const mallory = state?.roles.mallory;
  const bob = state?.roles.bob;
  const toMallory = (state?.holds ?? []).filter((h) => mallory && sameAddr(h.receiver, mallory) && h.kind === 0);
  // Open holds first, then only the latest few settled ones (the public demo accumulates history).
  const mine = [...toMallory.filter((h) => h.stateName === "Held"), ...toMallory.filter((h) => h.stateName !== "Held").slice(0, 3)];

  return (
    <Pane
      who="Mallory"
      tone="mallory"
      title="Mallory (the poisoner)"
      sub={mallory ? <span className="mono">{shortAddr(mallory)}</span> : "not configured"}
    >
      <p className="hs-caption">Mallory has the key, not the code.</p>
      {mallory && bob && (
        <div className="hs-proof">
          <span className="hs-small">
            She holds the real private key of this lookalike of Bob&apos;s address, so she can sign as it:
          </span>
          <AddrPair a={mallory} aLabel="Mallory's address" b={bob} bLabel="Bob's address" />
        </div>
      )}
      <BalanceLine label="Mallory's balance" now={state?.balances.mallory?.tusd8} />

      <div className="hs-list">
        {mine.length === 0 && <div className="hs-empty">Nothing sent to Mallory&apos;s address yet.</div>}
        {mine.map((h) => (
          <MalloryHold key={h.holdId} h={h} />
        ))}
      </div>
    </Pane>
  );
}

function MalloryHold({ h }: { h: HoldView }) {
  const { local, update, refresh, stalled } = useDemo();
  const a = local.attempts[h.holdId] ?? {};
  const set = (patch: Partial<typeof a>) => update((l) => ({ ...l, attempts: { ...l.attempts, [h.holdId]: { ...(l.attempts[h.holdId] ?? {}), ...patch } } }));
  const held = h.stateName === "Held";

  async function tryAccept(force: boolean) {
    set({ busy: true });
    try {
      const r = await api.demoAccept({ as: "mallory", holdId: h.holdId, force });
      set({ busy: false, txHash: r.txHash, status: r.status });
      await refresh();
    } catch (e) {
      set({ busy: false, plain: e instanceof ApiError ? e.plain : "Something went wrong.", code: e instanceof ApiError ? e.code : undefined });
    }
  }

  return (
    <article className="hs-card">
      <div className="hs-card-top">
        <Badge kind={badgeOf(h)} />
        <span className="num hs-strong">{fmtAmount(h.amount)} tUSD8</span>
        <span className="hs-muted">from Alice{held ? ", waiting" : ""}</span>
      </div>
      {held && !a.plain && (
        <div className="hs-actions">
          <button type="button" className="btn small" disabled={a.busy || stalled} onClick={() => tryAccept(false)}>
            {a.busy ? "Signing…" : "Accept without the code"}
          </button>
        </div>
      )}
      {a.plain && (
        <div className="notice bad">
          <strong>Refused{a.code && a.code !== "Refused" ? ` (${a.code})` : ""}.</strong>
          <span>{a.plain}</span>
          {held && !a.txHash && (
            <button type="button" className="btn small ghost" disabled={a.busy || stalled} onClick={() => tryAccept(true)}>
              {a.busy ? "Sending…" : "Send it anyway"}
            </button>
          )}
          {a.txHash && (
            <span>
              {a.status === "reverted" ? "Sent anyway: reverted on chain (BadCode). The money stayed in the contract." : `Sent anyway: ${a.status}.`}{" "}
              <TxLink hash={a.txHash} label="failed tx" />
            </span>
          )}
        </div>
      )}
    </article>
  );
}
