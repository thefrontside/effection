import { type ApiInternal, decorateApi } from "./api-internal.ts";
import { api as effection } from "./api.ts";
import { Children, Priority } from "./contexts.ts";
import { createFuture } from "./future.ts";
import { Err, Ok, unbox } from "./result.ts";
import { createTask } from "./task.ts";

import type { Api, Context, Operation, Scope, Task } from "./types.ts";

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
  let scope = new ScopeImpl(parent);
  let destroy = () => api.invoke(scope, "destroy", [scope]);

  scope.unbind = parent
    ? (parent as ScopeInternal).ensure(() => destroy())
    : () => {};

  scope.set(Priority, scope.expect(Priority) + 1);
  scope.set(Children, new Set());
  parent?.expect(Children).add(scope);

  return [scope, destroy];
}

class ScopeImpl implements ScopeInternal {
  contexts: Record<string, unknown>;
  unbind: () => void = () => {};

  private destructors = new Set<() => Operation<void>>();
  private destruction = createFuture<void>();
  private signaled = false;

  constructor(private parent?: Scope) {
    this.contexts = Object.create(
      parent ? (parent as ScopeInternal).contexts : null,
    );
  }

  get [Symbol.toStringTag]() {
    return "Scope";
  }

  get<T>(context: Context<T>): T | undefined {
    return (this.contexts[context.name] ?? context.defaultValue) as
      | T
      | undefined;
  }

  set<T>(context: Context<T>, value: T): T {
    return api.invoke(this, "set", [this, context, value]) as T;
  }

  expect<T>(context: Context<T>): T {
    let value = this.get(context);
    if (typeof value === "undefined") {
      let error = new Error(context.name);
      error.name = `MissingContextError`;
      throw error;
    }
    return value;
  }

  delete<T>(context: Context<T>): boolean {
    return api.invoke(this, "delete", [this, context]);
  }

  hasOwn<T>(context: Context<T>): boolean {
    return !!Reflect.getOwnPropertyDescriptor(this.contexts, context.name);
  }

  run<T>(operation: () => Operation<T>): Task<T> {
    return createTask({ owner: this, operation });
  }

  spawn<T>(operation: () => Operation<T>): Operation<Task<T>> {
    let create = () => createTask({ owner: this, operation });
    return {
      *[Symbol.iterator]() {
        return create();
      },
    };
  }

  around<A>(
    api: Api<A>,
    ...params: Parameters<Api<A>["around"]>
  ): void {
    decorateApi(this, api as ApiInternal<A>, ...params);
  }

  ensure(op: () => Operation<void>): () => void {
    this.destructors.add(op);
    return () => this.destructors.delete(op);
  }

  *destroy(): Operation<void> {
    if (this.signaled) {
      return yield* this.destruction.future;
    }
    this.signaled = true;
    this.parent?.expect(Children).delete(this);
    this.unbind();
    let outcome = Ok();
    try {
      while (this.destructors.size > 0) {
        let current = [...this.destructors];
        this.destructors.clear();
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
        this.destruction.resolve();
      } else {
        this.destruction.reject(outcome.error);
      }
    }

    unbox(outcome);
  }

  [Symbol.asyncDispose](): Promise<void> {
    if (!this.parent) {
      return Promise.resolve();
    }
    return this.parent.run(() => api.invoke(this, "destroy", [this]));
  }
}

export interface ScopeInternal extends Scope, AsyncDisposable {
  contexts: Record<string, unknown>;
  ensure(op: () => Operation<void>): () => void;
  destroy(): Operation<void>;
}
