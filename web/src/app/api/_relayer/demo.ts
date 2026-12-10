import "server-only";
import type { Address } from "viem";
import { roleAccount, type Role } from "@/lib/server/chain";
import type { Contact } from "@/lib/handshake";
import { Refusal } from "./rails";

/** Demo roles sign on the server (keys from env, never sent to the browser). */
export function demoAccount(role: Role) {
  const a = roleAccount(role);
  if (!a) throw new Refusal(`The demo ${role} wallet is not configured on this server.`, 503, "DemoOff");
  return a;
}

/** Alice's saved contacts. Bob Design is the real Bob. */
export function savedContacts(): Contact[] {
  const bob = roleAccount("bob")?.address;
  return bob ? [{ name: "Bob Design", address: bob }] : [];
}

/** The demo relays payments only to Bob, Mallory's lookalike and Alice's saved contacts. */
export function allowedDemoReceiver(addr: Address): boolean {
  const ok = [roleAccount("bob")?.address, roleAccount("mallory")?.address, ...savedContacts().map((c) => c.address)]
    .filter(Boolean)
    .map((a) => a!.toLowerCase());
  return ok.includes(addr.toLowerCase());
}
