/** A minimal observable value + Preact hook (avoids adding a state library). */
import { useEffect, useState } from "preact/hooks";

export function signal<T>(initial: T) {
  let value = initial;
  const subs = new Set<(v: T) => void>();
  return {
    get: () => value,
    set(v: T) {
      value = v;
      subs.forEach((f) => f(v));
    },
    subscribe(f: (v: T) => void) {
      subs.add(f);
      return () => subs.delete(f);
    },
  };
}

export function useSignal<T>(s: ReturnType<typeof signal<T>>): T {
  const [v, setV] = useState(s.get());
  useEffect(() => {
    setV(s.get());
    return s.subscribe(setV) as () => void;
  }, [s]);
  return v;
}
