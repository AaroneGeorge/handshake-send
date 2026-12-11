"use client";

import { useCallback, useEffect, useState } from "react";
import type { Address, Hex } from "viem";
import { acceptTypedData, deadlineIn, fmtAmount, longAddr, sameAddr, shortAddr } from "@/lib/handshake";
import { api, ApiError, type HoldView } from "@/lib/client/api";
import { useDemo, useNow } from "@/lib/client/store";
import { AddrPair, Badge, badgeOf, fmtDuration, TxLink } from "./ui";

export type Identity =
  | { kind: "demo"; role: "bob" | "mallory"; name: string; address: Address }
  | { kind: "wallet"; name: string; address: Address; sign: (typed: ReturnType<typeof acceptTypedData>) => Promise<Hex> };

/** The receiver's one-screen accept view, used by /claim/[holdId] and inside Bob's pane. */
export function ClaimView({ holdId, code, identity }: { holdId: Hex; code: Hex | null; identity: Identity | null }) {
  const { state, update, stalled } = useDemo();
  const now = useNow();
  const [hold, setHold] = useState<HoldView | null>(null);
  const [loadError, setLoadError] = useState<{ plain: string; status: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ txHash: Hex; status: string } | null>(null);
  const [reported, setReported] = useState(false);

  const load = useCallback(async () => {
    try {
      setHold(await api.hold(holdId));
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof ApiError ? { plain: e.plain, status: e.status } : { plain: "Can't reach the relayer.", status: 0 });
    }
  }, [holdId]);

  useEffect(() => {
    load();
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [load]);

  const payerName = hold && state?.roles.alice && sameAddr(hold.payer, state.roles.alice) ? "Alice" : hold ? shortAddr(hold.payer) : "";

  if (!hold) {
    if (loadError?.status === 404)
      return (
        <div className="hs-claim">
          <div className="notice bad">
            <strong>No payment with this id on this network.</strong>
            <span>Check that the link is complete, or ask the sender to resend it.</span>
          </div>
        </div>
      );
    if (loadError)
      return (
        <div className="hs-claim">
          <div className="notice warn">
            <strong>The relayer is not answering.</strong>
            <span>{loadError.plain}</span>
            <button type="button" className="btn small secondary" onClick={load}>
              Retry
            </button>
          </div>
        </div>
      );
    return <div className="hs-claim hs-muted">Loading the payment…</div>;
  }

  const badge = badgeOf(hold);
  const secondsLeft = hold.stateName === "Held" ? Math.max(0, hold.expiry - now) : 0;
  const expired = hold.stateName === "Held" && secondsLeft <= 0;
  const mismatch = identity && !sameAddr(identity.address, hold.receiver);
  const receiverIsMe = identity && sameAddr(identity.address, hold.receiver);

  async function accept() {
    if (!identity || !code || !hold) return;
    setBusy(true);
    setError(null);
    try {
      let r;
      if (identity.kind === "demo") r = await api.demoAccept({ as: identity.role, holdId, code });
      else {
        if (!state?.contract) throw new ApiError("The contract address is not known yet.", "NotReady", 503);
        const deadline = deadlineIn(600);
        const typed = acceptTypedData(state.chainId, state.contract, {
          holdId,
          payer: hold.payer,
          receiver: hold.receiver,
          token: state.token,
          amount: BigInt(hold.amount),
          code,
          deadline,
        });
        const signature = await identity.sign(typed);
        r = await api.accept({ holdId, code, deadline: deadline.toString(), signature });
      }
      setResult(r);
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.plain : e instanceof Error ? e.message.split("\n")[0] : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  async function refund() {
    setBusy(true);
    setError(null);
    try {
      setResult(await api.refund(holdId));
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.plain : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="hs-claim">
      <div className="hs-claim-top">
        <Badge kind={badge} />
        {hold.stateName === "Held" && !expired && <span className="hs-muted num">expires in {fmtDuration(secondsLeft)}</span>}
      </div>
      <div className="hs-claim-amount num">
        {fmtAmount(hold.amount)} <small>tUSD8</small>
      </div>
      <div className="hs-muted">
        from <strong className="hs-strong">{payerName}</strong> to <span className="mono">{shortAddr(hold.receiver)}</span>
      </div>

      {hold.stateName === "Released" && (
        <div className="notice good">
          <strong>{hold.direct ? "Paid directly (trusted pair)." : "Released."}</strong>
          <span>
            {fmtAmount(hold.amount)} tUSD8 is in {shortAddr(hold.receiver)}.
          </span>
          {(result?.txHash || hold.txs.accept) && <TxLink hash={(result?.txHash || hold.txs.accept)!} />}
        </div>
      )}
      {hold.stateName === "Cancelled" && (
        <div className="notice hs-grey">
          <strong>Cancelled by the sender.</strong>
          <span>The money went back to {payerName}. Nothing to accept.</span>
        </div>
      )}
      {hold.stateName === "Refunded" && (
        <div className="notice hs-grey">
          <strong>Refunded.</strong>
          <span>The payment timed out and went back to {payerName}.</span>
        </div>
      )}
      {expired && (
        <div className="notice hs-grey">
          <strong>This payment expired.</strong>
          <span>It can only go back to {payerName} now. Anyone can send it back.</span>
          <button type="button" className="btn small secondary" disabled={busy || stalled} onClick={refund}>
            Send it back to {payerName}
          </button>
        </div>
      )}

      {hold.stateName === "Held" && !expired && (
        <>
          {!code ? (
            <div className="notice warn">
              <strong>This link is incomplete.</strong>
              <span>It is missing its pairing code. Ask the sender to resend it.</span>
            </div>
          ) : !identity ? (
            <div className="notice warn">
              <strong>Connect the wallet this payment was sent to.</strong>
            </div>
          ) : mismatch ? (
            <div className="hs-mismatch" role="alert">
              <p className="hs-mismatch-q">Wrong wallet connected?</p>
              <div className="notice bad">
                <strong>
                  This payment is addressed to {longAddr(hold.receiver)}, not your address {longAddr(identity.address)}. Do not accept. Tell{" "}
                  {payerName} she used the wrong address.
                </strong>
                <AddrPair a={hold.receiver} aLabel="Payment is to" b={identity.address} bLabel={`Your address (${identity.name})`} />
                {identity.kind === "demo" && identity.role === "bob" && (
                  <button
                    type="button"
                    className="btn small secondary"
                    disabled={reported}
                    onClick={() => {
                      setReported(true);
                      update((l) => ({ ...l, sent: l.sent.map((s) => (s.holdId === holdId ? { ...s, reported: true } : s)) }));
                    }}
                  >
                    {reported ? "Reported to Alice" : "Report to sender"}
                  </button>
                )}
              </div>
            </div>
          ) : receiverIsMe ? (
            <div className="hs-accept">
              <p>
                {payerName} sent you {fmtAmount(hold.amount)} tUSD8. Sign to release it.
              </p>
              <p className="hs-muted">No gas and no tokens needed: you only sign.</p>
              <button type="button" className="btn big block" disabled={busy || stalled} onClick={accept}>
                {busy ? "Releasing…" : `Accept ${fmtAmount(hold.amount)} tUSD8`}
              </button>
            </div>
          ) : null}
        </>
      )}

      {error && (
        <div className="notice bad" role="alert">
          <span>{error}</span>
        </div>
      )}
      {result && result.status === "pending" && (
        <div className="notice warn">
          <span>Submitted, waiting for the block.</span> <TxLink hash={result.txHash} />
        </div>
      )}
    </div>
  );
}
