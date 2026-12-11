"use client";

import type { ReactNode } from "react";
import { short, txLink, type FeedRow, type Level } from "@/lib/agent";
import s from "./agent.module.css";

export function TxLink({ hash, explorer }: { hash: string | null | undefined; explorer: boolean }) {
  if (!hash) return null;
  if (!explorer) {
    return (
      <span className={s.feedTx} title={`${hash} (local fork: no explorer)`}>
        {short(hash)}
      </span>
    );
  }
  return (
    <a className={s.feedTx} href={txLink(hash)} target="_blank" rel="noreferrer" title={hash}>
      {short(hash)} ↗
    </a>
  );
}

const RUNGS: { level: Level; label: string; cls: string }[] = [
  { level: "L0", label: "L0 New", cls: s.rungL0 },
  { level: "L1", label: "L1 Handshaken", cls: s.rungL1 },
  { level: "L2", label: "L2 Agent payee", cls: s.rungL2 },
];

/** Three chips per payee; only the current rung is lit. */
export function Ladder({ level }: { level: Level }) {
  return (
    <span className={s.ladder} aria-label={`Trust level ${level}`}>
      {RUNGS.map((r) => (
        <span key={r.level} className={`${s.rung} ${r.level === level ? r.cls : ""}`}>
          {r.label}
        </span>
      ))}
    </span>
  );
}

export function Bar({ label, value, max, text, tone }: { label: string; value: number; max: number; text: string; tone: "budget" | "spent" }) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <div>
      <div className={s.barLabel}>
        <span>{label}</span>
        <span>{text}</span>
      </div>
      <div className={s.bar} role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
        <span className={tone === "budget" ? s.barBudget : s.barSpent} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export function Badge({ tone, children }: { tone: "good" | "warn" | "bad" | "info" | "idle"; children: ReactNode }) {
  return <span className={`${s.badge} ${s[tone]}`}>{children}</span>;
}

/**
 * An address with the characters that differ from `against` highlighted (lookalikes share the first and last
 * characters, so the difference hides in the middle).
 */
export function AddrDiff({ addr, against }: { addr: string; against?: string | null }) {
  if (!against) return <span>{addr}</span>;
  const a = addr.toLowerCase();
  const b = against.toLowerCase();
  let pre = 0;
  while (pre < a.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  if (pre === a.length) return <span>{addr}</span>;
  return (
    <span>
      {addr.slice(0, pre)}
      <span className={s.diff}>{addr.slice(pre, addr.length - suf)}</span>
      {addr.slice(addr.length - suf)}
    </span>
  );
}

const DOT: Record<FeedRow["tone"], string> = { good: s.dotGood, warn: s.dotWarn, bad: s.dotBad, info: s.dotInfo };

export function FeedList({ rows, explorer }: { rows: FeedRow[]; explorer: boolean }) {
  return (
    <div className={s.feed}>
      {rows.map((r, i) => (
        <div className={s.feedRow} key={`${r.txHash}-${r.event}-${i}`}>
          <span className={s.feedTime}>{new Date(r.at * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })}</span>
          <span className={`${s.feedDot} ${DOT[r.tone]}`} aria-hidden="true" />
          <span>
            {r.plain} <span className={s.feedEvent}>{r.event}</span>
          </span>
          <TxLink hash={r.txHash} explorer={explorer} />
        </div>
      ))}
    </div>
  );
}

export function countdown(seconds: number): string {
  if (seconds <= 0) return "expired";
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d} d ${h} h`;
  if (h > 0) return `${h} h ${m} min`;
  return `${m} min ${seconds % 60} s`;
}
