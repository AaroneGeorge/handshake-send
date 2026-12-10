"use client";

import { useEffect, useState } from "react";
import { fmtNative } from "@/lib/handshake";
import { useDemo } from "@/lib/client/store";
import { AlicePane } from "./AlicePane";
import { BobPane } from "./BobPane";
import { MalloryPane } from "./MalloryPane";
import { TxLink } from "./ui";

type Role = "alice" | "bob" | "mallory";
const ROLES: { key: Role; label: string }[] = [
  { key: "alice", label: "Alice" },
  { key: "bob", label: "Bob" },
  { key: "mallory", label: "Mallory" },
];

export function DemoShell() {
  const { state, stateError, reset } = useDemo();
  const [role, setRole] = useState<Role>("alice");
  const [split, setSplit] = useState(true);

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
                {r.label}
              </button>
            ))}
          </div>
          <button type="button" className={`hs-toggle ${split ? "on" : ""}`} aria-pressed={split} onClick={() => setSplit((v) => !v)}>
            Split view
          </button>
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
        </div>
      </div>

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

      <div className={`hs-panes ${split ? "split" : "single"}`}>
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
      {txs.length === 0 && <span className="hs-muted">No transactions yet.</span>}
      <div className="hs-strip-list">
        {txs.slice(0, 12).map((t) => (
          <span key={t.hash} className={`hs-strip-item ${t.status}`}>
            <span className="num hs-muted">{new Date(t.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>
            <span>{t.event}</span>
            <TxLink hash={t.hash} />
          </span>
        ))}
      </div>
    </footer>
  );
}
