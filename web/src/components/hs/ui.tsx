"use client";

import { useState, type ReactNode } from "react";
import { diffSegments, fmtAmount, shortHash } from "@/lib/handshake";
import type { HoldView, TrustView } from "@/lib/client/api";
import { useDemo } from "@/lib/client/store";

export type BadgeKind = "HELD" | "RELEASED" | "CANCELLED" | "REFUNDED" | "REFUSED" | "PAID DIRECT" | "EXPIRED" | "SENDING";

const BADGE_CLASS: Record<BadgeKind, string> = {
  HELD: "warn",
  RELEASED: "good",
  "PAID DIRECT": "good",
  CANCELLED: "grey",
  REFUNDED: "grey",
  EXPIRED: "grey",
  REFUSED: "bad",
  SENDING: "info",
};

const BADGE_ICON: Record<BadgeKind, string> = {
  HELD: "◷",
  RELEASED: "✓",
  "PAID DIRECT": "✓",
  CANCELLED: "↺",
  REFUNDED: "↺",
  EXPIRED: "◌",
  REFUSED: "✕",
  SENDING: "↗",
};

export function Badge({ kind }: { kind: BadgeKind }) {
  return (
    <span className={`hs-badge ${BADGE_CLASS[kind]}`}>
      <span className="hs-badge-i" aria-hidden="true">
        {BADGE_ICON[kind]}
      </span>
      {kind}
    </span>
  );
}

export function badgeOf(h: HoldView | undefined, fallback: BadgeKind = "SENDING"): BadgeKind {
  if (!h) return fallback;
  if (h.direct) return "PAID DIRECT";
  switch (h.stateName) {
    case "Held":
      return h.secondsLeft <= 0 ? "EXPIRED" : "HELD";
    case "Released":
      return "RELEASED";
    case "Cancelled":
      return "CANCELLED";
    case "Refunded":
      return "REFUNDED";
    default:
      return fallback;
  }
}

/** An address with the parts that match `other` dimmed and the differing middle highlighted. */
export function AddrDiff({ addr, other, tone = "bad" }: { addr: string; other?: string | null; tone?: "bad" | "warn" }) {
  if (!other) return <span className="mono hs-addr">{addr}</span>;
  return (
    <span className="mono hs-addr">
      {diffSegments(addr, other).map((s, i) =>
        s.match ? (
          <span key={i} className="hs-same">
            {s.text}
          </span>
        ) : (
          <mark key={i} className={`hs-diff ${tone}`}>
            {s.text}
          </mark>
        ),
      )}
    </span>
  );
}

/** Two addresses stacked, matching prefix / suffix shown as matching, the middle highlighted. */
export function AddrPair({ a, aLabel, b, bLabel, tone = "bad" }: { a: string; aLabel: string; b: string; bLabel: string; tone?: "bad" | "warn" }) {
  return (
    <div className="hs-pair">
      <div>
        <span className="hs-pair-label">{aLabel}</span>
        <AddrDiff addr={a} other={b} tone={tone} />
      </div>
      <div>
        <span className="hs-pair-label">{bLabel}</span>
        <AddrDiff addr={b} other={a} tone={tone} />
      </div>
    </div>
  );
}

export function fmtDuration(s: number): string {
  if (s <= 0) return "0s";
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${String(m).padStart(2, "0")}m`;
  return `${m}m ${String(sec).padStart(2, "0")}s`;
}

const STEPS = ["Sent", "Held", "Accepted", "Released"] as const;

export function Stepper({ h }: { h: HoldView | undefined }) {
  let reached = 0;
  let stopped: string | null = null;
  if (h) {
    reached = 2; // Sent, Held
    if (h.stateName === "Released") reached = 4;
    if (h.stateName === "Cancelled") stopped = "Cancelled";
    if (h.stateName === "Refunded") stopped = "Refunded";
  } else reached = 1;
  return (
    <ol className="hs-stepper" aria-label="Progress">
      {STEPS.map((s, i) => {
        const done = i < reached;
        const last = stopped && i === reached;
        return (
          <li key={s} className={done ? "done" : last ? "stopped" : ""}>
            <span className="hs-step-dot" aria-hidden="true" />
            {last ? stopped : s}
          </li>
        );
      })}
    </ol>
  );
}

export function TxLink({ hash, label }: { hash: string; label?: string }) {
  const { state } = useDemo();
  const text = label ?? shortHash(hash);
  if (!state?.explorer)
    return (
      <span className="mono hs-tx" title={`${hash} (local fork: no explorer)`}>
        {text}
      </span>
    );
  return (
    <a className="mono hs-tx" href={`${state.explorer}/tx/${hash}`} target="_blank" rel="noreferrer" title={hash}>
      {text} ↗
    </a>
  );
}

/** Where the sender stands with this receiver on the trust ladder, before sending. */
export function LadderChip({ trust, amount, now }: { trust: TrustView | null | undefined; amount: bigint | null; now: number }) {
  const live = trust && trust.live && trust.until > now;
  if (!live)
    return (
      <div className="hs-ladder new">
        <span className="hs-ladder-tag">New address</span>
        <span>→ will be held until the receiver confirms</span>
      </div>
    );
  const days = Math.max(0, Math.round((trust.until - now) / 86400));
  const cap = BigInt(trust.cap);
  if (amount !== null && amount > cap)
    return (
      <div className="hs-ladder over">
        <span className="hs-ladder-tag">Trusted (L1), cap {fmtAmount(cap)}</span>
        <span>
          → {fmtAmount(amount)} is over the cap: will be held again
        </span>
      </div>
    );
  return (
    <div className="hs-ladder trusted">
      <span className="hs-ladder-tag">
        Trusted (L1), cap {fmtAmount(cap)}, {days} d left
      </span>
      <span>→ goes straight through</span>
    </div>
  );
}

export function CopyButton({
  text,
  label = "Copy",
  className = "btn small secondary",
  ariaLabel,
}: {
  text: string;
  label?: string;
  className?: string;
  ariaLabel?: string;
}) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={className}
      aria-label={ariaLabel}
      title={ariaLabel}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
        } catch {
          window.prompt("Copy this:", text);
        }
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
    >
      {done ? (ariaLabel ? "✓" : "Copied") : label}
    </button>
  );
}

export function Pane({ who, title, sub, children, tone }: { who: string; title: ReactNode; sub?: ReactNode; children: ReactNode; tone: "alice" | "bob" | "mallory" }) {
  return (
    <section className={`hs-pane ${tone}`} aria-label={who}>
      <header className="hs-pane-head">
        <span className={`hs-avatar ${tone}`} aria-hidden="true">
          {who[0]}
        </span>
        <div className="hs-pane-title">
          <h2>{title}</h2>
          {sub && <div className="hs-pane-sub">{sub}</div>}
        </div>
      </header>
      <div className="hs-pane-body">{children}</div>
    </section>
  );
}

/** "4.90 tUSD8" or "5.00 → 4.90 tUSD8" when a before value is known and differs. */
export function BalanceLine({ label, now, before }: { label: string; now: string | undefined | null; before?: string | null }) {
  const changed = before != null && now != null && before !== now;
  return (
    <div className="hs-balance">
      <span className="hs-balance-label">{label}</span>
      <span className="num mono">
        {changed && <span className="hs-before">{fmtAmount(before)} → </span>}
        <strong>{now == null ? "–" : fmtAmount(now)}</strong> tUSD8
      </span>
    </div>
  );
}

/** Thin amber banner while Aevum is not producing blocks (latest block over 120 s old). */
export function StallBanner() {
  const { state, stalled } = useDemo();
  if (!stalled || !state?.lastBlock) return null;
  const at = new Date(state.lastBlock.timestamp * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return (
    <div className="notice warn hs-wide hs-stall" role="status">
      <span>Aevum testnet is not producing blocks right now (last block {at}). Payments will go through when it resumes.</span>
    </div>
  );
}
