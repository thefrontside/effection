import { ensure } from "./ensure.ts";
import { resource } from "./resource.ts";
import { createSignal } from "./signal.ts";
import type { Stream } from "./types.ts";

/**
 * Consume an interval as an infinite stream.
 *
 * @example
 * ```ts
 * let startTime = Date.now();
 *
 * for (let _ of yield* each(interval(10))) {
 *   let elapsed = Date.now() - startTime;
 *   console.log(`elapsed time: ${elapsed} ms`);
 *   yield* each.next();
 * }
 * ```
 *
 * @param milliseconds - how long to delay between each item in the stream
 * @since 3.6
 */
export function interval(milliseconds: number): Stream<void, never> {
  return resource(function* () {
    let signal = createSignal<void, never>();
    let id = setInterval(signal.send, milliseconds);
    yield* ensure(() => clearInterval(id));
    return yield* signal;
  });
}
