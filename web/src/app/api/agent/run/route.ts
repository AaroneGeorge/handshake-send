import { handshakeSendAbi } from "@aevum-kit/aevum";
import { randomBytes } from "node:crypto";
import { decodeEventLog, parseUnits, type Hex } from "viem";
import { publicClient } from "@/lib/server/chain";
import { fmt, invoiceById, invoiceRefFor, REASONS, reasonText, short, TOKEN_DECIMALS, type Outcome, type RunResult } from "@/lib/agent";
import { invalidateLogs } from "../_lib/logs";
import { ApiError, fail, hsAddress, ok, payeeFor, readBody, requireRole, sendAs } from "../_lib/server";

export const dynamic = "force-dynamic";

/**
 * POST /api/agent/run {invoiceId: 1|2|3} : the scripted agent (plain deterministic code) reads a canned invoice and
 * calls tryAgentPay from its own key, with a fresh invoiceRef per click. The receipt's event is the outcome.
 */
export async function POST(req: Request) {
  try {
    const { invoiceId } = await readBody(req);
    const inv = invoiceById(Number(invoiceId));
    if (!inv) throw new ApiError(400, "invoiceId must be 1, 2 or 3.", "BadParams");
    const owner = requireRole("alice");
    requireRole("agent");
    const payee = payeeFor(inv.payTo);
    const amount = parseUnits(inv.amount, TOKEN_DECIMALS);
    const invoiceRef = invoiceRefFor(inv.id, randomBytes(28));
    const hs = hsAddress();

    // Caps as they are now, for the plain reason text.
    const [m] = (await publicClient.readContract({ address: hs, abi: handshakeSendAbi, functionName: "mandateOf", args: [owner] })) as unknown as [
      { perPayCap: bigint; dailyCap: bigint; budgetLeft: bigint },
    ];
    const pe = (await publicClient.readContract({ address: hs, abi: handshakeSendAbi, functionName: "payees", args: [owner, payee] })) as unknown as [bigint, number];

    const { txHash, receipt } = await sendAs("agent", "tryAgentPay", [payee, amount, invoiceRef]);
    invalidateLogs();
    if (!receipt) {
      return ok({ outcome: null, reason: null, plain: "Sent; waiting for the block. The feed will show the result.", holdId: null, txHash, pending: true });
    }

    let result: RunResult | null = null;
    for (const log of receipt.logs) {
      if (log.address.toLowerCase() !== hs.toLowerCase()) continue;
      let d;
      try {
        d = decodeEventLog({ abi: handshakeSendAbi, topics: log.topics, data: log.data });
      } catch {
        continue;
      }
      const a = d.args as Record<string, unknown>;
      const ctx = { amount, perPayCap: m.perPayCap, dailyCap: m.dailyCap, budgetLeft: m.budgetLeft, payeeCap: pe[0] };
      let outcome: Outcome | null = null;
      let plain = "";
      let reason: string | null = null;
      let holdId: Hex | null = null;
      if (d.eventName === "AgentPaid") {
        outcome = "Paid";
        plain = `Paid ${inv.vendor} ${fmt(amount)}`;
      } else if (d.eventName === "AgentHeld") {
        const code = Number(a.reason);
        outcome = "Held";
        reason = REASONS[code] ?? String(code);
        holdId = a.holdId as Hex;
        plain = `${reasonText(code, ctx)}${inv.payTo === "lookalike" ? `: ${short(payee)} is not the saved address for ${inv.vendor}` : ""}`;
      } else if (d.eventName === "Refused") {
        const code = Number(a.reason);
        outcome = "Refused";
        reason = REASONS[code] ?? String(code);
        plain = reasonText(code, ctx);
      }
      if (outcome) result = { outcome, reason, plain, holdId, txHash };
    }
    if (!result) throw new ApiError(500, "The transaction went through but no agent event was found.", "NoEvent");
    return ok({ ...result, invoiceId: inv.id, invoiceRef });
  } catch (e) {
    return fail(e);
  }
}
