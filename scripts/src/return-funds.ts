/**
 * `pnpm return-funds`: Bob and Mallory send ALL their tUSD8 back to Alice through a relayed EIP-3009
 * transferWithAuthorization (they sign, the relayer submits and pays gas). Run it after a demo session.
 */
import { fmtUsd, network, requireRoles, relayedTransfer, tusd8Balance, txLink } from "./lib";

async function main() {
  const { relayer, alice, bob, mallory } = requireRoles(["relayer", "alice", "bob", "mallory"]);
  console.log(`return-funds on ${network}: Bob and Mallory -> Alice ${alice.address}\n`);
  for (const [name, who] of [
    ["Bob", bob],
    ["Mallory", mallory],
  ] as const) {
    const bal = await tusd8Balance(who.address);
    if (bal === 0n) {
      console.log(`${name}: 0 tUSD8, nothing to return`);
      continue;
    }
    const r = await relayedTransfer(relayer, who, alice.address, bal);
    console.log(`${name}: returned ${fmtUsd(bal)} tUSD8  ${r.status}  ${r.hash} ${txLink(r.hash)}`);
  }
  console.log(`\nAlice now holds ${fmtUsd(await tusd8Balance(alice.address))} tUSD8`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
