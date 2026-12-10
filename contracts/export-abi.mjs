// Regenerates packages/aevum/src/handshake-abi.ts from the Foundry build output. Run after `forge build`.
import { readFileSync, writeFileSync } from "node:fs";
const j = JSON.parse(readFileSync(new URL("./out/HandshakeSend.sol/HandshakeSend.json", import.meta.url)));
writeFileSync(
  new URL("../packages/aevum/src/handshake-abi.ts", import.meta.url),
  "// Generated from contracts/out/HandshakeSend.sol/HandshakeSend.json by contracts/export-abi.mjs.\nexport const handshakeSendAbi = " +
    JSON.stringify(j.abi, null, 2) + " as const;\n",
);
console.log(`handshakeSendAbi: ${j.abi.length} entries`);
