import { tusd8Domain } from "@aevum-kit/aevum";
import { parseAbi, parseSignature, parseUnits } from "viem";
import { chain, publicClient, roleAccount, tokenAddress } from "@/lib/server/chain";
import { fmt, TOKEN_DECIMALS } from "@/lib/agent";
import { invalidateLogs } from "../_lib/logs";
import { ApiError, chainNow, fail, hsAddress, ok, readBody, sendAs } from "../_lib/server";

export const dynamic = "force-dynamic";

const nonceAbi = parseAbi(["function nonces(address owner) view returns (uint256)"]);

function amount(v: unknown, label: string): bigint {
  const s = typeof v === "number" ? String(v) : typeof v === "string" ? v.trim() : "";
  if (!/^\d+(\.\d{1,6})?$/.test(s)) throw new ApiError(400, `${label} must be an amount like 0.30.`, "BadParams");
  const x = parseUnits(s, TOKEN_DECIMALS);
  if (x < 10_000n) throw new ApiError(400, `${label} must be at least 0.01.`, "BadParams");
  return x;
}

/**
 * POST /api/agent/mandate {perPayCap, dailyCap, budget, expiryMinutes}
 * Alice signs an EIP-2612 permit for exactly the budget, the agent key signs its Bind(owner, agent, deadline)
 * consent, and Alice sends setMandate (her own transaction).
 */
export async function POST(req: Request) {
  try {
    const body = await readBody(req);
    const perPayCap = amount(body.perPayCap, "Per-payment cap");
    const dailyCap = amount(body.dailyCap, "Daily cap");
    const budget = amount(body.budget, "Budget");
    const minutes = Number(body.expiryMinutes);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 30 * 24 * 60) throw new ApiError(400, "Expiry must be 1 minute to 30 days.", "BadParams");
    if (perPayCap > dailyCap) throw new ApiError(400, "The per-payment cap can't be above the daily cap.", "BadParams");
    if (dailyCap > budget) throw new ApiError(400, "The daily cap can't be above the budget.", "BadParams");
    if (budget > 5_000_000n) throw new ApiError(400, "Demo budget is at most 5.00 tUSD8.", "BadParams");

    const alice = roleAccount("alice");
    const agent = roleAccount("agent");
    if (!alice || !agent) throw new ApiError(503, "Alice's or the agent's key is not configured on the server.", "NoKey");
    const hs = hsAddress();
    const now = await chainNow();
    // The permit and the Bind are both used by setMandate in this same request: 10 minutes is plenty.
    const deadline = now + 600n;

    const nonce = await publicClient.readContract({ address: tokenAddress, abi: nonceAbi, functionName: "nonces", args: [alice.address] });
    const permitSig = await alice.signTypedData({
      domain: tusd8Domain(chain.id, tokenAddress),
      types: {
        Permit: [
          { name: "owner", type: "address" },
          { name: "spender", type: "address" },
          { name: "value", type: "uint256" },
          { name: "nonce", type: "uint256" },
          { name: "deadline", type: "uint256" },
        ],
      },
      primaryType: "Permit",
      message: { owner: alice.address, spender: hs, value: budget, nonce, deadline },
    });
    const ps = parseSignature(permitSig);
    const v = Number(ps.v ?? BigInt(ps.yParity + 27));

    const bindSig = await agent.signTypedData({
      domain: { name: "HandshakeSend", version: "1", chainId: chain.id, verifyingContract: hs },
      types: {
        Bind: [
          { name: "owner", type: "address" },
          { name: "agent", type: "address" },
          { name: "deadline", type: "uint64" },
        ],
      },
      primaryType: "Bind",
      message: { owner: alice.address, agent: agent.address, deadline },
    });

    const expiry = now + BigInt(minutes) * 60n;
    const { txHash, receipt } = await sendAs("alice", "setMandate", [
      agent.address,
      perPayCap,
      dailyCap,
      budget,
      Number(expiry),
      { deadline, v, r: ps.r, s: ps.s },
      deadline,
      bindSig,
    ]);
    invalidateLogs();
    return ok({
      txHash,
      pending: !receipt,
      plain: `Mandate set: per payment ${fmt(perPayCap)}, 24 h cap ${fmt(dailyCap)}, budget ${fmt(budget)}, ${minutes} min`,
    });
  } catch (e) {
    return fail(e, {
      BadParams:
        "The contract refused these limits. Check: per-payment cap <= daily cap <= budget, expiry within 30 days, enough tUSD8 allowance, and the agent not bound to someone else.",
    });
  }
}
