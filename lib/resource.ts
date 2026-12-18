import { box } from "./box.ts";
import type { Result } from "./result.ts";
import { spawn } from "./spawn.ts";
import { suspend } from "./suspend.ts";
import type { Operation } from "./types.ts";
import { withResolvers } from "./with-resolvers.ts";

/**
 * Define an Effection [resource](https://frontside.com/effection/docs/resources)
 *
 * Run `create` in a child task and resume the caller with its return value.
 * The task stays alive until the caller's scope exits, along with any work
 * started during initialization.
 *
 * Register cleanup with {@link ensure} before returning the value. The scope
 * waits for cleanup to finish on return, error, or halt.
 *
 * @example
 * ```javascript
 * import { ensure, main, once, race, resource } from "effection";
 *
 * function useWebSocket(url) {
 *   return resource(function*() {
 *     let socket = new WebSocket(url);
 *     yield* ensure(() => socket.close());
 *
 *     let event = yield* race([once(socket, "open"), once(socket, "error")]);
 *     if (event.type === "error") {
 *       throw new Error("WebSocket connection failed");
 *     }
 *     return socket;
 *   });
 * }
 *
 * await main(function*() {
 *   let socket = yield* useWebSocket("wss://example.com");
 *   socket.send("hello world");
 * });
 * ```
 *
 * @param create the operation function that initializes and returns the resource
 * @returns an operation yielding the resource
 * @since 3.0
 */
export function resource<T>(create: () => Operation<T>): Operation<T> {
  return {
    *[Symbol.iterator]() {
      let ready = withResolvers<Result<T>>();

      let task = yield* spawn(function* () {
        let result = yield* box(create);
        ready.resolve(result);
        if (result.ok) {
          yield* suspend();
        }
      });

      let result = yield* ready.operation;
      if (!result.ok) {
        yield* task;
        throw result.cause;
      }
      return result.value;
    },
  };
}
