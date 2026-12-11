"use client";

import { useEffect, useState } from "react";
import { fmtNative } from "@/lib/handshake";
import { api, ApiError } from "@/lib/client/api";
import { useDemo } from "@/lib/client/store";
import { AlicePane } from "./AlicePane";
import { BobPane } from "./BobPane";
import { MalloryPane } from "./MalloryPane";
import { CopyButton, StallBanner, TxLink } from "./ui";

type Role = "alice" | "bob" | "mallory";

/** Guided demo: plain-language hints for the main flow. Only reads state; never acts. */
const GUIDE: { role: Role; title: string; text: string }[] = [
  { role: "alice", title: "Alice sends to Bob", text: "In Alice's pane, pick Bob Design under To and press Send 0.10 tUSD8. A new address, so it is HELD." },
  { role: "alice", title: "Alice sends Bob the link", text: "On the HELD card press Send link to Bob Design, then Send to Bob Design (saved contact)." },
  { role: "bob", title: "Bob accepts with the code", text: "In Bob's pane, click the message and press Accept 0.10 tUSD8. No gas. It is RELEASED and Alice to Bob is now trusted." },
  { role: "mallory", title: "Mallory tries the lookalike", text: "Alice pays the first Recent address (a lookalike). Mallory has the key, not the code: Accept is REFUSED. Alice cancels." },
];
const ROLES: { key: Role; label: string }[] = [
  { key: "alice", label: "Alice" },
  { key: "bob", label: "Bob" },
  { key: "mallory", label: "Mallory" },
];

export function DemoShell() {
  const { state, stateError, reset, refresh, stalled } = useDemo();
  const [role, setRole] = useState<Role>("alice");
  const [split, setSplit] = useState(true);
  const [resetMsg, setResetMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const resetting = Boolean(state?.reset?.running);
  const [step, setStep] = useState(0);
  const [guide, setGuide] = useState(true);
  const g = GUIDE[step];

  useEffect(() => {
    if (window.localStorage.getItem("hs-guide") === "off") setGuide(false);
  }, []);
  useEffect(() => {
    if (!resetMsg) return;
    const t = setTimeout(() => setResetMsg(null), 6000);
    return () => clearTimeout(t);
  }, [resetMsg]);

  function showGuide(on: boolean) {
    setGuide(on);
    window.localStorage.setItem("hs-guide", on ? "on" : "off");
  }

  async function resetDemo() {
    if (
      !window.confirm(
        "Reset the demo for everyone? This cancels Alice's open payments and her agent's requests, revokes her trust in Bob and Mallory and her agent's mandate, and sends Bob's and Mallory's test tUSD8 back to Alice.",
      )
    )
      return;
    setResetMsg(null);
    try {
      await api.demoReset();
      reset();
      setResetMsg({ ok: true, text: "Reset started. Progress shows in the transaction strip." });
      await refresh();
    } catch (e) {
      setResetMsg({ ok: false, text: e instanceof ApiError ? e.plain : "Could not start the reset." });
    }
  }

  useEffect(() => {
    // Phones get one pane at a time.
    if (window.matchMedia("(max-width: 900px)").matches) setSplit(false);
  }, []);

  return (
    <div className="hs-demo">
      <div className="hs-toolbar">
        <div className="hs-toolbar-left">
          <div className="hs-seg" role="radiogroup" aria-label="Act as">
            {ROLES.map((r) => (
              <button
                key={r.key}
                type="button"
                role="radio"
                aria-checked={!split && role === r.key}
                onClick={() => {
                  setRole(r.key);
                  setSplit(false);
                }}
              >
                <span className={`hs-avatar xs ${r.key}`} aria-hidden="true">
                  {r.label[0]}
                </span>
                {r.label}
              </button>
            ))}
          </div>
          <button type="button" className={`hs-toggle ${split ? "on" : ""}`} aria-pressed={split} onClick={() => setSplit((v) => !v)}>
            Split view
          </button>
          {!guide && (
            <button type="button" className="hs-toggle" onClick={() => showGuide(true)}>
              Show guide
            </button>
          )}
        </div>
        <div className="hs-toolbar-right">
          {state && (
            <span className="hs-net" title={state.contract ?? "not deployed"}>
              <span className={`net-dot ${state.network}`} aria-hidden="true" />
              {state.network === "fork" ? "Local fork" : "Aevum testnet"} · relayer gas {fmtNative(state.relayer.native)} tQDAY
            </span>
          )}
          <button
            type="button"
            className="btn small ghost"
            title="Clears this browser's sent list and messages. On-chain payments are not touched."
            onClick={reset}
          >
            Reset view
          </button>
          <button type="button" className="btn small secondary" disabled={resetting || stalled} onClick={resetDemo}>
            {resetting ? "Resetting…" : "Reset demo"}
          </button>
        </div>
      </div>
      {resetMsg && (
        <div className={`hs-toast ${resetMsg.ok ? "good" : "bad"}`} role="status">
          <span aria-hidden="true">{resetMsg.ok ? "✓" : "!"}</span>
          <span>{resetMsg.text}</span>
          <button type="button" className="hs-toast-x" aria-label="Dismiss" onClick={() => setResetMsg(null)}>
            ×
          </button>
        </div>
      )}

      {guide && (
        <div className="hs-guide" role="region" aria-label="Guided demo">
          <div className="hs-guide-dots" aria-hidden="true">
            {GUIDE.map((_, i) => (
              <span key={i} className={i === step ? "on" : i < step ? "done" : ""} />
            ))}
          </div>
          <div className="hs-guide-body">
            <span className="hs-guide-k">
              Step {step + 1} of {GUIDE.length}: <strong>{g.title}</strong>
            </span>
            <span className="hs-guide-t">{g.text}</span>
          </div>
          <div className="hs-guide-nav">
            <button type="button" className="btn small ghost" disabled={step === 0} onClick={() => setStep((v) => v - 1)}>
              Back
            </button>
            {step < GUIDE.length - 1 ? (
              <button type="button" className="btn small" onClick={() => setStep((v) => v + 1)}>
                Next
              </button>
            ) : (
              <button type="button" className="btn small secondary" onClick={() => setStep(0)}>
                Start over
              </button>
            )}
            <button type="button" className="hs-guide-x" aria-label="Hide guide" onClick={() => showGuide(false)}>
              ×
            </button>
          </div>
        </div>
      )}

      <StallBanner />
      {stateError && (
        <div className="notice warn hs-wide">
          <strong>The relayer is not answering.</strong>
          <span>{stateError} The page retries every 3 seconds.</span>
        </div>
      )}
      {state && !state.contract && (
        <div className="notice warn hs-wide">
          <strong>The contract is not deployed on this network yet.</strong>
        </div>
      )}
      {state?.relayer.low && (
        <div className="notice warn hs-wide">
          <strong>The relayer is low on gas (under 0.05 tQDAY).</strong>
          <span>Sends are paused until it is topped up.</span>
        </div>
      )}

      <div className={`hs-panes ${split ? "split" : "single"}`} data-guide={guide ? g.role : undefined}>
        {(split || role === "alice") && <AlicePane />}
        {(split || role === "bob") && <BobPane />}
        {(split || role === "mallory") && <MalloryPane />}
      </div>

      <TxStrip />
    </div>
  );
}

function TxStrip() {
  const { state } = useDemo();
  const txs = state?.txs ?? [];
  return (
    <footer className="hs-strip" aria-label="Transactions">
      <span className="hs-strip-title">Transactions</span>
      {txs.length === 0 && <span className="hs-muted">No transactions yet. Sends, accepts and cancels show here with explorer links.</span>}
      <div className="hs-strip-list">
        {txs.slice(0, 14).map((t) => (
          <span key={t.hash ?? `${t.at}:${t.event}`} className={`hs-strip-item ${t.status}`}>
            <span className="num hs-muted">{new Date(t.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>
            <span>{t.event}</span>
            {t.hash && <TxLink hash={t.hash} />}
            {t.hash && <CopyButton text={t.hash} label="⧉" className="hs-copy" ariaLabel="Copy transaction hash" />}
          </span>
        ))}
      </div>
    </footer>
  );
}
