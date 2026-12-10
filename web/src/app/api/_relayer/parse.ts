import "server-only";
import { isAddress, isHex, type Address, type Hex } from "viem";
import { isBytes32 } from "@/lib/handshake";
import { Refusal } from "./rails";

/** Strict field readers for request bodies. Each throws a 400 Refusal naming the field. */

export function bytes32(v: unknown, name: string): Hex {
  if (!isBytes32(v)) throw new Refusal(`${name} must be a 32-byte hex value.`, 400);
  return v as Hex;
}

export function address(v: unknown, name: string): Address {
  if (typeof v !== "string" || !isAddress(v)) throw new Refusal(`${name} must be an address.`, 400);
  return v as Address;
}

/** A non-negative integer given as a decimal string or a safe number. */
export function uint(v: unknown, name: string, max = 2n ** 96n): bigint {
  if (typeof v === "number" && Number.isSafeInteger(v) && v >= 0) v = String(v);
  if (typeof v !== "string" || !/^\d{1,30}$/.test(v)) throw new Refusal(`${name} must be a whole number.`, 400);
  const n = BigInt(v);
  if (n > max) throw new Refusal(`${name} is too large.`, 400);
  return n;
}

export function sig(v: unknown, name = "signature"): Hex {
  if (typeof v !== "string" || !isHex(v) || (v.length !== 132 && v.length !== 130)) throw new Refusal(`${name} must be a 65-byte signature.`, 400);
  return v as Hex;
}

export function obj(v: unknown, name: string): Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Refusal(`${name} is missing.`, 400);
  return v as Record<string, unknown>;
}
