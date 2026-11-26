/** Owns the main-thread client for the Pyodide worker: promise-based calls + boot status. */
import { signal } from "./signal";

export type PyStatus = { state: "loading" | "ready" | "error"; text: string; bootMs?: number };
export const pyStatus = signal<PyStatus>({ state: "loading", text: "Starting Python runtime" });

const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
let next = 0;
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

worker.onmessage = (e) => {
  const m = e.data;
  if (m.type === "progress") {
    pyStatus.set({ state: "loading", text: m.text });
    return;
  }
  const p = pending.get(m.id);
  if (!p) return;
  pending.delete(m.id);
  if (m.ok) p.resolve(m.result);
  else p.reject(new Error(m.error));
};

export function call<T>(method: string, ...args: unknown[]): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const id = next++;
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
    worker.postMessage({ id, method, args });
  });
}

export const ready: Promise<void> = call<{ boot_ms: number }>("init").then(
  (r) => pyStatus.set({ state: "ready", text: "Python ready", bootMs: r.boot_ms }),
  (err: Error) => {
    pyStatus.set({ state: "error", text: `Python runtime failed: ${err.message}` });
    throw err;
  },
);
