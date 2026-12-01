import { createContext } from "./context-internal.ts";
import type { Coroutine, Scope } from "./types.ts";

export const Routine = createContext<Coroutine<unknown>>(
  "@effection/coroutine",
);

export const Priority = createContext<number>(
  "@effection/scope.generation",
  0,
);

export const Children = createContext<Set<Scope>>(
  "@effection/scope.children",
);
