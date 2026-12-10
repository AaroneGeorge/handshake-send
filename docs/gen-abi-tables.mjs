#!/usr/bin/env node
// Prints markdown tables (functions, events, errors, structs) built from the HandshakeSend ABI.
// Reads packages/aevum/src/handshake-abi.ts, which `contracts/export-abi.mjs` writes after `forge build`.
//
//   node docs/gen-abi-tables.mjs            print to stdout
//   node docs/gen-abi-tables.mjs --write    replace the block between the ABI-TABLES markers in docs/api.md
//
// The only hand-written part is the CALLER map below (the ABI cannot say who may call a function).
// A function missing from the map gets "see source" and a warning on stderr, so drift is visible.
import { readFileSync, writeFileSync } from "node:fs";

const abiPath = new URL("../packages/aevum/src/handshake-abi.ts", import.meta.url);
const apiPath = new URL("./api.md", import.meta.url);

const CALLER = {
  deposit: "anyone (the relayer); funds come from the sender's EIP-3009 signature",
  accept: "anyone (the relayer); needs the receiver's signature and the code",
  cancel: "the hold's payer only, direct transaction",
  cancelWithSig: "anyone (the relayer); needs the payer's signature",
  refund: "anyone, after the hold's expiry",
  withdrawOwed: "anyone with a pull balance",
  revokeTrust: "either side of a pair",
  setMandate: "the owner (msg.sender); needs the agent's Bind signature",
  revokeMandate: "the owner",
  setPayee: "the owner only, and only for a live handshake",
  removePayee: "the owner",
  ownerApprove: "the payer (owner) of an agent request",
  tryAgentPay: "the bound agent only",
};

const src = readFileSync(abiPath, "utf8");
const json = src
  .replace(/^\s*\/\/.*$/gm, "")
  .replace(/^\s*export const \w+\s*=\s*/, "")
  .replace(/\s*as const;?\s*$/, "");
const abi = JSON.parse(json);

const structs = new Map();

function typeOf(p) {
  if (p.type.startsWith("tuple")) {
    const name = (p.internalType || "").replace(/^struct\s+/, "").replace(/^\w+\./, "").replace(/\[\]$/, "");
    const suffix = p.type.slice("tuple".length);
    structs.set(name, p.components);
    for (const c of p.components) if (c.type.startsWith("tuple")) typeOf(c);
    return name + suffix;
  }
  if (p.internalType && p.internalType.startsWith("enum ")) return p.internalType.replace(/^enum\s+\w+\./, "") + " (" + p.type + ")";
  return p.type;
}
const params = (list, withIndexed = false) =>
  list.map((p) => `${typeOf(p)}${withIndexed && p.indexed ? " indexed" : ""}${p.name ? " " + p.name : ""}`).join(", ");
const esc = (s) => s.replace(/\|/g, "\\|");

const fns = abi.filter((e) => e.type === "function");
const evs = abi.filter((e) => e.type === "event");
const errs = abi.filter((e) => e.type === "error");

const out = [];
const rank = { nonpayable: 0, payable: 0, view: 1, pure: 1 };
const writes = fns.filter((f) => rank[f.stateMutability] === 0).sort((a, b) => a.name.localeCompare(b.name));
const reads = fns.filter((f) => rank[f.stateMutability] === 1);
const constants = reads.filter((f) => /^[A-Z0-9_]+$/.test(f.name) && f.inputs.length === 0);
const views = reads.filter((f) => !constants.includes(f)).sort((a, b) => a.name.localeCompare(b.name));

out.push("### State-changing functions", "");
out.push("| Function | Mutability | Returns | Who may call |", "|---|---|---|---|");
for (const f of writes) {
  const caller = CALLER[f.name] ?? "see source";
  if (!CALLER[f.name]) console.error(`warning: no caller note for ${f.name}`);
  out.push(`| \`${esc(f.name)}(${esc(params(f.inputs))})\` | ${f.stateMutability} | ${esc(params(f.outputs) || "-")} | ${esc(caller)} |`);
}
out.push("", "### Views and public getters", "");
out.push("| Function | Returns |", "|---|---|");
for (const f of views) out.push(`| \`${esc(f.name)}(${esc(params(f.inputs))})\` | ${esc(params(f.outputs) || "-")} |`);
out.push("", "### Constants", "");
out.push("| Name | Type |", "|---|---|");
for (const f of constants) out.push(`| \`${f.name}\` | ${typeOf(f.outputs[0])} |`);
out.push("", "### Events", "");
out.push("| Event | Parameters |", "|---|---|");
for (const e of evs) out.push(`| \`${e.name}\` | ${esc(params(e.inputs, true)) || "-"} |`);
out.push("", "### Custom errors", "");
out.push("| Error | Parameters |", "|---|---|");
for (const e of errs.filter((e) => !/^(ECDSA|ERC|Invalid|ShortString|StringTooLong|SafeERC20|Address|Reentrancy|FailedInner)/.test(e.name) || e.name === "ReentrancyGuardReentrantCall")) {
  out.push(`| \`${e.name}\` | ${esc(params(e.inputs)) || "-"} |`);
}
out.push("", "### Structs", "");
out.push("| Struct | Fields |", "|---|---|");
for (const [name, comps] of [...structs.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
  out.push(`| \`${name}\` | ${esc(params(comps))} |`);
}
out.push("");
const md = out.join("\n");

if (process.argv.includes("--write")) {
  const doc = readFileSync(apiPath, "utf8");
  const re = /(<!-- ABI-TABLES:START[^>]*-->\n)[\s\S]*?(<!-- ABI-TABLES:END -->)/;
  if (!re.test(doc)) throw new Error("docs/api.md has no ABI-TABLES markers");
  writeFileSync(apiPath, doc.replace(re, (_, a, b) => `${a}\n${md}\n${b}`));
  console.error(`updated docs/api.md (${writes.length} functions, ${views.length} views, ${evs.length} events, ${errs.length} errors)`);
} else {
  process.stdout.write(md);
}
