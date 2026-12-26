import { AsyncLocalStorage } from "node:async_hooks";
import { TZ } from "./config.ts";

const store = new AsyncLocalStorage<string>();

export const zone = (): string => store.getStore() ?? TZ;
export const presentZone = (): string | null => store.getStore() ?? null;
export const inZone = <T>(z: string, fn: () => T): T => store.run(z, fn);

export function validZone(z: unknown): string | undefined {
  if (typeof z !== "string" || !z || z.length > 64 || !/^[A-Za-z0-9_+\-/]+$/.test(z)) return undefined;
  try {
    new Intl.DateTimeFormat("en", { timeZone: z });
    return z;
  } catch {
    return undefined;
  }
}
