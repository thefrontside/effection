import { type ApiInternal, decorateApi } from "./api-internal.ts";
import { api as effection } from "./api.ts";
import { Children, Priority } from "./contexts.ts";
import { createFuture } from "./future.ts";
import { Err, Ok, unbox } from "./result.ts";
import { createTask } from "./task.ts";

import type { ContextKey, Operation, Scope, Task } from "./types.ts";

const api = effection.Scope;

export function createScopeInternal(
  parent?: Scope,
): [ScopeInternal, () => Operation<void>] {
  if (!parent) {
    let [global, destroy] = buildScopeInternal();
    global.around(api, {
      create([parent]) {
        return buildScopeInternal(parent);
      },
    }, { at: "min" });
    return [global, destroy] as const;
  } else {
    return api.invoke(parent, "create", [parent]) as [
      ScopeInternal,
      () => Operation<void>,
    ];
  }
}

export function buildScopeInternal(
  parent?: Scope,
): [ScopeInternal, () => Operation<void>] {
  let destructors = new Set<() => Operation<void>>();
  let destruction = createFuture<void>();
  let signaled = false;
  let unbind = parent
    ? (parent as ScopeInternal).ensure(() => destroy())
    : () => {};

  let contexts: Record<string, unknown> = Object.create(
    parent ? (parent as ScopeInternal).contexts : null,
  );
  let scope: ScopeInternal = Object.create({
    [Symbol.toStringTag]: "Scope",
    contexts,
    get<T>(context: ContextKey<T>): T | undefined {
      return (contexts[context.name] ?? context.defaultValue) as T | undefined;
    },
    set<T>(context: ContextKey<T>, value: T): T {
      return api.invoke(scope, "set", [scope, context, value]) as T;
    },
    expect<T>(context: ContextKey<T>): T {
      let value = scope.get(context);
      if (typeof value === "undefined") {
        let error = new Error(context.name);
        error.name = `MissingContextError`;
        throw error;
      }
      return value;
    },
    delete<T>(context: ContextKey<T>): boolean {
      return api.invoke(scope, "delete", [scope, context]);
    },
    hasOwn<T>(context: ContextKey<T>): boolean {
      return !!Reflect.getOwnPropertyDescriptor(contexts, context.name);
    },
    run<T>(operation: () => Operation<T>): Task<T> {
      return createTask({ owner: scope, operation });
    },
    spawn<T>(operation: () => Operation<T>): Operation<Task<T>> {
      return {
        *[Symbol.iterator]() {
          return createTask({ owner: scope, operation });
        },
      };
    },
    around<A extends {}>(
      api: ApiInternal<A>,
      ...params: Parameters<ApiInternal<A>["around"]>
    ) {
      decorateApi(scope, api, ...params);
    },

    ensure(op: () => Operation<void>): () => void {
      destructors.add(op);
      return () => destructors.delete(op);
    },

    *destroy(): Operation<void> {
      if (signaled) {
        return yield* destruction.future;
      }
      signaled = true;
      parent?.expect(Children).delete(scope);
      unbind();
      let outcome = Ok();
      try {
        while (destructors.size > 0) {
          let current = [...destructors];
          destructors.clear();
          for (let i = current.length - 1; i >= 0; i--) {
            let destructor = current[i];
            try {
              yield* destructor();
            } catch (error) {
              outcome = Err(error);
            }
          }
        }
      } finally {
        if (outcome.ok) {
          destruction.resolve();
        } else {
          destruction.reject(outcome.cause);
        }
      }

      unbox(outcome);
    },
  });

  scope.set(Priority, scope.expect(Priority) + 1);
  scope.set(Children, new Set());
  parent?.expect(Children).add(scope);

  let destroy = () => api.invoke(scope, "destroy", [scope]);

  return [scope, destroy];
}

export interface ScopeInternal extends Scope, AsyncDisposable {
  contexts: Record<string, unknown>;
  ensure(op: () => Operation<void>): () => void;
  destroy(): Operation<void>;
}
