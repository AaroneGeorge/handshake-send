/**
 * `pnpm fund`: the deployer / relayer tops up native gas (tQDAY) for ALICE, AGENT, BOB and MALLORY, then prints
 * every role's tQDAY and tUSD8 balance. Never moves tUSD8.
 *
 * FUND_GAS (tQDAY per role, default 0.05). Addresses already at or above that amount are skipped.
 */
import { formatEther, parseEther } from "viem";
import { chain, fail, isLive, network, printTable, publicClient, requireRoles, token, tusd8Balance, fmtUsd, txLink, walletFor, rpcUrl, type Role } from "./lib";

async function main() {
  const amountStr = process.env.FUND_GAS?.trim() || "0.05";
  let amount: bigint;
  try {
    amount = parseEther(amountStr);
  } catch {
    fail(`FUND_GAS must be a decimal tQDAY amount, got "${amountStr}".`);
  }
  if (amount <= 0n || amount > parseEther("1")) fail("FUND_GAS must be between 0 and 1 tQDAY.");

  const roles: Role[] = ["relayer", "alice", "agent", "bob", "mallory"];
  const acct = requireRoles(roles);
  const deployer = acct.relayer;
  console.log(`Network ${network} (chain ${chain.id}, ${rpcUrl}); funder ${deployer.address}; ${amountStr} tQDAY per role\n`);

  const wallet = walletFor(deployer);
  for (const role of ["alice", "agent", "bob", "mallory"] as Role[]) {
    const to = acct[role].address;
    const bal = await publicClient.getBalance({ address: to });
    if (bal >= amount) {
      console.log(`${role.padEnd(8)} ${to} has ${formatEther(bal)} tQDAY: skip`);
      continue;
    }
    const mine = await publicClient.getBalance({ address: deployer.address });
    if (mine < amount + parseEther("0.001")) fail(`Deployer has only ${formatEther(mine)} tQDAY: not enough to fund ${role}.`);
    const hash = await wallet.sendTransaction({
      account: deployer,
      chain,
      to,
      value: amount - bal,
      type: "legacy",
      gasPrice: await publicClient.getGasPrice(),
    });
    const r = await publicClient.waitForTransactionReceipt({ hash });
    console.log(`${role.padEnd(8)} ${to} +${formatEther(amount - bal)} tQDAY  ${r.status}  ${hash} ${isLive ? txLink(hash) : ""}`);
  }

  console.log("");
  const rows: string[][] = [];
  for (const role of roles) {
    const a = acct[role].address;
    rows.push([role, a, formatEther(await publicClient.getBalance({ address: a })), fmtUsd(await tusd8Balance(a))]);
  }
  printTable(["role", "address", "tQDAY", "tUSD8"], rows);
  console.log(`\ntUSD8 ${token}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
