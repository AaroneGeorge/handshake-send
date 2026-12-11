import { handshakeSendAbi } from "@aevum-kit/aevum";
import { isAddress, parseUnits, type Address } from "viem";
import { publicClient } from "@/lib/server/chain";
import { fmt, TOKEN_DECIMALS } from "@/lib/agent";
import { invalidateLogs } from "../_lib/logs";
import { ApiError, chainNow, fail, hsAddress, knownName, ok, readBody, requireRole, sendAs, vendorBook } from "../_lib/server";

export const dynamic = "force-dynamic";

const NOT_HANDSHAKEN = "Do a handshake with this address first";

/**
 * POST /api/agent/payee {payee, cap?, untilDays?} : Alice promotes a handshaken (L1) payee to agent payee (L2) with
 * setPayee, her own transaction ({payee, remove: true} demotes it again with removePayee). cap defaults to the mandate's per-payment cap; until is clipped to the L1 expiry.
 */
export async function POST(req: Request) {
  try {
    const body = await readBody(req);
    const owner = requireRole("alice");
    const payee = (typeof body.payee === "string" && body.payee ? body.payee : vendorBook()[0]?.address) as Address | undefined;
    if (!payee || !isAddress(payee)) throw new ApiError(400, "payee must be an address.", "BadParams");
    if (body.remove === true) {
      const { txHash, receipt } = await sendAs("alice", "removePayee", [payee]);
      invalidateLogs();
      return ok({ payee, txHash, pending: !receipt, plain: `${knownName(payee) ?? payee} is no longer an agent payee` });
    }
    const hs = hsAddress();
    const now = await chainNow();

    const [trust, mo] = await Promise.all([
      publicClient.readContract({ address: hs, abi: handshakeSendAbi, functionName: "trust", args: [owner, payee] }),
      publicClient.readContract({ address: hs, abi: handshakeSendAbi, functionName: "mandateOf", args: [owner] }),
    ]);
    const tUntil = BigInt((trust as unknown as [bigint, number])[1]);
    if (tUntil <= now) throw new ApiError(422, NOT_HANDSHAKEN, "NotHandshaken");
    const m = (mo as unknown as [{ agent: string; perPayCap: bigint }])[0];
    if (/^0x0{40}$/.test(m.agent)) throw new ApiError(422, "Set a mandate first.", "NoMandate");

    let cap = m.perPayCap;
    if (body.cap !== undefined && body.cap !== null && body.cap !== "") {
      const s = String(body.cap).trim();
      if (!/^\d+(\.\d{1,6})?$/.test(s)) throw new ApiError(400, "cap must be an amount like 0.30.", "BadParams");
      cap = parseUnits(s, TOKEN_DECIMALS);
    }
    if (cap <= 0n || cap > m.perPayCap) throw new ApiError(400, `The payee cap must be above 0 and at most the per-payment cap ${fmt(m.perPayCap)}.`, "BadParams");
    const days = body.untilDays === undefined ? 30 : Number(body.untilDays);
    if (!Number.isFinite(days) || days <= 0) throw new ApiError(400, "untilDays must be a positive number.", "BadParams");
    let until = now + BigInt(Math.round(days * 86400));
    if (until > tUntil) until = tUntil;

    const { txHash, receipt } = await sendAs("alice", "setPayee", [payee, cap, Number(until)]);
    invalidateLogs();
    return ok({ payee, cap: cap.toString(), until: Number(until), txHash, pending: !receipt, plain: `${knownName(payee) ?? payee} is now an agent payee (L2), cap ${fmt(cap)}` });
  } catch (e) {
    return fail(e, { NotHandshaken: NOT_HANDSHAKEN, NoMandate: "Set a mandate first." });
  }
}
