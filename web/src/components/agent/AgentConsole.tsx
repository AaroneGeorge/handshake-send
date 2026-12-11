"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import {
  fmt,
  INVOICES,
  short,
  type AgentState,
  type FeedRow,
  type Invoice,
  type PendingRequest,
} from "@/lib/agent";
import { useDemo } from "@/lib/client/store";
import { StallBanner } from "@/components/hs/ui";
import s from "./agent.module.css";
import { AddrDiff, Badge, Bar, countdown, FeedList, Ladder, TxLink } from "./parts";

type ApiReply = { plain?: string; error?: string; txHash?: string; [k: string]: unknown };

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: "no-store" });
  const body = await res.json();
  if (!res.ok) throw new Error((body as ApiReply).plain ?? `HTTP ${res.status}`);
  return body as T;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** POST with a short backoff when the per-minute limiter says "wait" (not on the daily or relayer limits). */
async function post(url: string, body?: unknown): Promise<ApiReply> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
    let data: ApiReply;
    try {
      data = (await res.json()) as ApiReply;
    } catch {
      data = { plain: `HTTP ${res.status}` };
    }
    if (res.status === 429 && data.error === "RateLimited" && attempt < 3) {
      await sleep([2_000, 5_000, 10_000][attempt]);
      continue;
    }
    if (!res.ok) throw new Error(data.plain ?? `HTTP ${res.status}`);
    return data;
  }
}

const num = (v: string | null | undefined) => (v ? Number(v) / 1e6 : 0);

export function AgentConsole() {
  const qc = useQueryClient();
  const state = useQuery({ queryKey: ["agent-state"], queryFn: () => getJson<AgentState>("/api/agent/state"), refetchInterval: 3000 });
  const owner = state.data?.owner;
  const feed = useQuery({
    queryKey: ["agent-feed", owner],
    queryFn: () => getJson<FeedRow[]>(`/api/feed?owner=${owner}`),
    enabled: Boolean(owner),
    refetchInterval: 3000,
  });

  const { stalled } = useDemo();
  const [busyKey, setBusy] = useState<string | null>(null);
  // While Aevum is stalled every send button is disabled (busy is non-null), like the rest of the app.
  const busy = busyKey ?? (stalled ? "stalled" : null);
  const [status, setStatus] = useState<{ tone: "good" | "bad" | "info"; text: string } | null>(null);
  // The last failure per action, shown next to the button that was pressed (the status line may be off screen).
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [runs, setRuns] = useState<Record<number, ApiReply>>({});
  const [claims, setClaims] = useState<Record<string, string>>({});

  async function act(key: string, fn: () => Promise<ApiReply>, after?: (r: ApiReply) => void) {
    setBusy(key);
    setStatus({ tone: "info", text: "Sending…" });
    setErrors((x) => {
      const next = { ...x };
      delete next[key];
      return next;
    });
    try {
      const r = await fn();
      after?.(r);
      setStatus({ tone: "good", text: r.plain ?? "Done." });
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e);
      setStatus({ tone: "bad", text });
      setErrors((x) => ({ ...x, [key]: text }));
    } finally {
      setBusy(null);
      await qc.invalidateQueries({ queryKey: ["agent-state"] });
      await qc.invalidateQueries({ queryKey: ["agent-feed"] });
    }
  }

  const st = state.data;
  const explorer = Boolean(st?.explorer);
  const m = st?.mandate ?? null;
  const live = Boolean(m?.live);
  const pending = st?.pending ?? [];
  const now = useNow(st?.now);

  return (
    <main className={s.main}>
      <div className={s.head}>
        <div>
          <p className="eyebrow" style={{ marginBottom: 4 }}>
            Owner console · Alice {st?.network === "fork" ? "· local fork" : ""}
          </p>
          <h1 className={`${s.title} ${s.titleRow}`}>
            <span className="hs-avatar agent" aria-hidden="true">
              AI
            </span>
            AI payments agent
          </h1>
          <p className={s.lede}>
            The agent pays invoices from your wallet only within the limits you sign. New addresses wait for you, and it can never move
            anyone up the trust ladder.
          </p>
          <div className={s.roles} aria-label="Who is who">
            <span>
              <span className="hs-avatar xs alice" aria-hidden="true">A</span> Alice (owner): signs the mandate, promotes payees
            </span>
            <span>
              <span className="hs-avatar xs agent" aria-hidden="true">AI</span> Agent: pays within the mandate, never widens trust
            </span>
          </div>
        </div>
        <div className={s.headActions}>
          <button
            type="button"
            className={`btn secondary ${s.btnSm}`}
            disabled={busy !== null || pending.length === 0}
            onClick={() => act("cancel-all", () => post("/api/agent/cancel-all"))}
          >
            Cancel all pending{pending.length ? ` (${pending.length})` : ""}
          </button>
          <button
            type="button"
            className={`btn ${s.danger}`}
            disabled={busy !== null || !live}
            onClick={() => act("revoke", () => post("/api/agent/revoke"))}
          >
            {busy === "revoke" ? "Revoking…" : "Revoke agent"}
          </button>
        </div>
      </div>

      <StallBanner />
      {status && (
        <div className={`${s.status} ${status.tone === "bad" ? s.statusBad : status.tone === "good" ? s.statusGood : ""}`} role="status">
          {status.text}
        </div>
      )}
      {state.error && <div className={`${s.status} ${s.statusBad}`}>Can&apos;t reach the server: {(state.error as Error).message}</div>}
      {st?.error && <div className={`${s.status} ${s.statusBad}`}>{st.error}</div>}

      <div className={s.cols}>
        <div className={s.col}>
          <MandateCard st={st} now={now} busy={busy} onSet={(body) => act("mandate", () => post("/api/agent/mandate", body))} />

          <section className={s.card}>
            <div className={s.cardHead}>
              <h2 className={s.cardTitle}>Payees</h2>
              <span className={s.muted} style={{ fontSize: 12.5 }}>
                L0 every payment held · L1 you pay direct · L2 your agent may pay
              </span>
            </div>
            {!st ? (
              <div className={s.empty}>Loading…</div>
            ) : st.payees.length === 0 ? (
              <div className={s.empty}>No contacts yet.</div>
            ) : (
              <table className={s.table}>
                <thead>
                  <tr>
                    <th>Contact</th>
                    <th>Address</th>
                    <th>Trust ladder</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {st.payees.map((p) => (
                    <tr key={p.address}>
                      <td>{p.name}</td>
                      <td className={s.mono} title={p.address}>
                        {short(p.address)}
                      </td>
                      <td>
                        <Ladder level={p.level} />
                        {p.level === "L2" && p.payeeCap && <div className={s.caption} style={{ marginTop: 3 }}>agent cap {fmt(p.payeeCap)}</div>}
                        {p.level === "L1" && p.trustCap && <div className={s.caption} style={{ marginTop: 3 }}>direct up to {fmt(p.trustCap)}</div>}
                      </td>
                      <td style={{ textAlign: "right" }}>
                        {p.level === "L2" ? (
                          <button
                            type="button"
                            className={`btn ghost ${s.btnSm}`}
                            disabled={busy !== null}
                            onClick={() => act(`payee:${p.address}`, () => post("/api/agent/payee", { payee: p.address, remove: true }))}
                          >
                            {busy === `payee:${p.address}` ? "Removing…" : "Remove agent payee"}
                          </button>
                        ) : (
                          <button
                            type="button"
                            className={`btn secondary ${s.btnSm}`}
                            disabled={busy !== null || p.level !== "L1" || !live}
                            title={p.level === "L0" ? "Do a handshake with this address first" : !live ? "Set a mandate first" : ""}
                            onClick={() => act(`payee:${p.address}`, () => post("/api/agent/payee", { payee: p.address }))}
                          >
                            {busy === `payee:${p.address}` ? "Promoting…" : "Promote to agent payee"}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <p className={s.caption}>Only your key can promote. The agent can&apos;t widen its own trust.</p>
          </section>

          <section className={s.card}>
            <div className={s.cardHead}>
              <h2 className={s.cardTitle}>Invoices in the agent&apos;s inbox</h2>
              <span className={s.muted} style={{ fontSize: 12.5 }}>
                agent {st?.agent ? short(st.agent) : "…"}
              </span>
            </div>
            <div className={s.invoices}>
              {INVOICES.map((inv) => (
                <InvoiceCard
                  key={inv.id}
                  inv={inv}
                  busy={busy}
                  result={runs[inv.id]}
                  explorer={explorer}
                  onRun={() =>
                    act(`run:${inv.id}`, () => post("/api/agent/run", { invoiceId: inv.id }), (r) => setRuns((x) => ({ ...x, [inv.id]: r })))
                  }
                />
              ))}
            </div>
          </section>
        </div>

        <div className={s.col}>
          {pending.map((p) => (
            <ApprovalCard
              key={p.holdId}
              p={p}
              now={now}
              busy={busy}
              explorer={explorer}
              claim={claims[p.holdId] ?? p.claimLink}
              error={errors[`cancel:${p.holdId}`] ?? errors[`approve:${p.holdId}`] ?? null}
              onCancel={() => act(`cancel:${p.holdId}`, () => post("/api/agent/cancel", { holdId: p.holdId }))}
              onApprove={() =>
                act(
                  `approve:${p.holdId}`,
                  () => post("/api/agent/approve", { holdId: p.holdId }),
                  (r) => typeof r.claimLink === "string" && setClaims((x) => ({ ...x, [p.holdId]: r.claimLink as string })),
                )
              }
            />
          ))}

          <section className={s.card}>
            <div className={s.cardHead}>
              <h2 className={s.cardTitle}>Audit feed</h2>
              <span className={s.muted} style={{ fontSize: 12.5 }}>
                on-chain events, newest first
              </span>
            </div>
            {feed.error ? (
              <div className={s.empty}>Feed unavailable: {(feed.error as Error).message}</div>
            ) : !feed.data ? (
              <div className={s.empty}>Loading…</div>
            ) : feed.data.length === 0 ? (
              <div className={s.empty}>No agent activity yet</div>
            ) : (
              <FeedList rows={feed.data} explorer={explorer} />
            )}
          </section>
        </div>
      </div>
    </main>
  );
}

/** Chain time, ticking locally between polls (for countdowns). */
function useNow(chainNow: number | undefined): number {
  const [offset, setOffset] = useState(0);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (chainNow) setOffset(chainNow - Math.floor(Date.now() / 1000));
  }, [chainNow]);
  useEffect(() => {
    const t = setInterval(() => setTick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, []);
  void tick;
  return Math.floor(Date.now() / 1000) + offset;
}

function MandateCard({
  st,
  now,
  busy,
  onSet,
}: {
  st: AgentState | undefined;
  now: number;
  busy: string | null;
  onSet: (b: { perPayCap: string; dailyCap: string; budget: string; expiryMinutes: number }) => void;
}) {
  const [perPayCap, setPer] = useState("0.30");
  const [dailyCap, setDaily] = useState("0.50");
  const [budget, setBudget] = useState("1.00");
  const [minutes, setMinutes] = useState("60");
  const m = st?.mandate ?? null;
  const left = m ? Math.max(0, m.expiry - now) : 0;
  const statusBadge = !m ? null : m.revoked ? (
    <Badge tone="bad">Revoked</Badge>
  ) : left <= 0 ? (
    <Badge tone="idle">Expired</Badge>
  ) : (
    <Badge tone="good">Live · {countdown(left)} left</Badge>
  );

  return (
    <section className={s.card}>
      <div className={s.cardHead}>
        <h2 className={s.cardTitle}>Mandate</h2>
        {statusBadge}
      </div>
      {!st ? (
        <div className={s.empty}>Loading…</div>
      ) : !m || !m.live ? (
        <div className={s.empty} style={{ marginBottom: 12 }}>
          {m?.revoked ? "Mandate revoked: the agent can pay nothing" : m ? "Mandate expired: the agent can pay nothing" : "No mandate: the agent can pay nothing"}
        </div>
      ) : null}
      {m && (
        <>
          <div className={s.bars}>
            <Bar
              label="Budget left"
              value={num(m.budgetLeft)}
              max={num(m.budget ?? m.budgetLeft)}
              text={`${fmt(m.budgetLeft)} of ${fmt(m.budget ?? m.budgetLeft)}`}
              tone="budget"
            />
            <Bar label="Spent last 24 h" value={num(m.spent24h)} max={num(m.dailyCap)} text={`${fmt(m.spent24h)} of ${fmt(m.dailyCap)}`} tone="spent" />
          </div>
          <div className={s.facts}>
            <span>
              Per payment <b>{fmt(m.perPayCap)}</b>
            </span>
            <span>
              Can spend now <b>{fmt(m.spendable)}</b>
            </span>
            <span>
              Wallet <b>{fmt(st!.ownerBalance)}</b> tUSD8
            </span>
            <span>
              Epoch <b>{m.epoch}</b>
            </span>
          </div>
        </>
      )}
      <form
        className={s.form}
        onSubmit={(e) => {
          e.preventDefault();
          onSet({ perPayCap, dailyCap, budget, expiryMinutes: Number(minutes) });
        }}
      >
        <label className={s.field}>
          Per payment
          <input className={s.input} value={perPayCap} onChange={(e) => setPer(e.target.value)} inputMode="decimal" />
        </label>
        <label className={s.field}>
          Daily cap
          <input className={s.input} value={dailyCap} onChange={(e) => setDaily(e.target.value)} inputMode="decimal" />
        </label>
        <label className={s.field}>
          Budget
          <input className={s.input} value={budget} onChange={(e) => setBudget(e.target.value)} inputMode="decimal" />
        </label>
        <label className={s.field}>
          Expiry (min)
          <input className={s.input} value={minutes} onChange={(e) => setMinutes(e.target.value)} inputMode="numeric" />
        </label>
        <button type="submit" className={`btn ${s.btnSm}`} disabled={busy !== null} style={{ minHeight: 36 }}>
          {busy === "mandate" ? "Signing…" : m?.live ? "Replace mandate" : "Sign and set mandate"}
        </button>
      </form>
      <p className={s.caption}>One click: you sign a token permit for exactly the budget, the agent signs its consent, you send setMandate.</p>
    </section>
  );
}

function InvoiceCard({
  inv,
  busy,
  result,
  explorer,
  onRun,
}: {
  inv: Invoice;
  busy: string | null;
  result: ApiReply | undefined;
  explorer: boolean;
  onRun: () => void;
}) {
  const outcome = result?.outcome as string | undefined;
  const cls = outcome === "Paid" ? s.resultGood : outcome === "Held" ? s.resultWarn : s.resultBad;
  return (
    <div className={s.invoice}>
      <div className={s.invoiceTop}>
        <span className={s.invoiceNo}>INVOICE #{inv.id}</span>
        <span className={s.invoiceAmt}>{inv.amount}</span>
      </div>
      <div className={s.invoiceVendor}>&ldquo;{inv.vendor}&rdquo;</div>
      <div className={s.invoiceMeta}>{inv.memo}</div>
      <button type="button" className={`btn ${s.btnSm}`} disabled={busy !== null} onClick={onRun}>
        {busy === `run:${inv.id}` ? "Agent paying…" : "Run agent"}
      </button>
      {result && (
        <div className={`${s.result} ${cls}`}>
          <span>
            <Badge tone={outcome === "Paid" ? "good" : outcome === "Held" ? "warn" : "bad"}>{outcome ?? "Sent"}</Badge>
          </span>
          <span>{result.plain}</span>
          <TxLink hash={result.txHash} explorer={explorer} />
        </div>
      )}
    </div>
  );
}

function ApprovalCard({
  p,
  now,
  busy,
  explorer,
  claim,
  error,
  onCancel,
  onApprove,
}: {
  p: PendingRequest;
  now: number;
  busy: string | null;
  explorer: boolean;
  claim: string | null;
  error: string | null;
  onCancel: () => void;
  onApprove: () => void;
}) {
  const vendor = p.vendor ?? "this vendor";
  const invoice = p.invoiceId ? `invoice #${p.invoiceId} '${vendor}'` : "an invoice";
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  return (
    <section className={s.approval} aria-label="Agent request waiting for you">
      <div className={s.cardHead} style={{ marginBottom: 0 }}>
        <Badge tone="warn">{p.approved ? "Approved · waiting for receiver" : "Held for you · needs your decision"}</Badge>
        <span className={s.muted} style={{ fontSize: 12.5 }}>
          {fmt(p.amount)} tUSD8 · expires in {countdown(p.expiry - now)}
        </span>
      </div>
      <p className={s.approvalText}>
        Agent wants to pay a <b>NEW address {short(p.payee)}</b> for {invoice}.
        {p.savedAddress && (
          <>
            {" "}
            Your saved address for {vendor} is <b>{short(p.savedAddress)}</b>.{" "}
            {p.mismatch ? <span className={s.mismatch}>Mismatch.</span> : <span>Same address.</span>}
          </>
        )}
      </p>
      {p.savedAddress && p.mismatch && (
        <dl className={s.addrs}>
          <dt>Invoice says</dt>
          <dd>
            <AddrDiff addr={p.payee} against={p.savedAddress} />
          </dd>
          <dt>Saved for {vendor}</dt>
          <dd>{p.savedAddress}</dd>
        </dl>
      )}
      {p.approved && claim && (
        <div className={s.claim}>
          Claim link sent to {vendor}&apos;s saved contact: <span className={s.mono}>{origin + claim}</span>
        </div>
      )}
      <div className={s.approvalActions}>
        <button type="button" className={`btn ${s.btnSm} ${s.primaryRing}`} disabled={busy !== null} onClick={onCancel} autoFocus>
          {busy === `cancel:${p.holdId}` ? "Cancelling…" : "Cancel"}
        </button>
        {!p.approved && (
          <button type="button" className={`btn ghost ${s.btnSm}`} disabled={busy !== null} onClick={onApprove}>
            {busy === `approve:${p.holdId}` ? "Approving…" : `Approve and send claim link to ${vendor}'s saved contact`}
          </button>
        )}
        <TxLink hash={p.txHash} explorer={explorer} />
      </div>
      {error && (
        <div className={`${s.status} ${s.statusBad}`} role="alert">
          {error}
        </div>
      )}
    </section>
  );
}
