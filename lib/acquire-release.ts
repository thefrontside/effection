import { call } from "./call.ts";
import { ensure } from "./ensure.ts";
import { resource } from "./resource.ts";
import type { Operation } from "./types.ts";

/**
 * Acquire a value and release it once when its owning scope exits.
 * Acquisition starts when the operation is interpreted. Either callback
 * can perform asynchronous work by returning an Effection operation.
 *
 * If acquisition fails or is halted before it returns a value, its scope
 * unwinds. The acquire callback owns any partial acquisition.
 *
 * @example
 * ```ts
 * let lease = yield* acquireRelease(
 *   function* () { return yield* pool.borrow(); },
 *   (lease) => pool.giveBack(lease),
 * );
 * ```
 */
export function acquireRelease<T>(
  acquire: () => Operation<T>,
  release: (value: T) => void | Operation<unknown>,
): Operation<T>;
export function acquireRelease<T>(
  acquire: () => T & (T extends PromiseLike<unknown> ? never : unknown),
  release: (value: T) => void | Operation<unknown>,
): Operation<T>;
export function acquireRelease<T>(
  acquire: () => T | Operation<T>,
  release: (value: T) => void | Operation<unknown>,
): Operation<T> {
  return resource<T>(function* (provide) {
    let close: (() => void | Operation<unknown>) | undefined;
    yield* ensure(() => close?.());
    let value = yield* call<T, []>(acquire as () => Operation<T>);
    close = () => release(value);
    yield* provide(value);
  });
}
