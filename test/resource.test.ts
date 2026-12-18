import { describe, expect, expectType, it } from "./suite.ts";
import {
  ensure,
  type Operation,
  resource,
  run,
  sleep,
  spawn,
  suspend,
  until,
  withResolvers,
} from "../mod.ts";

type State = { status: string };

describe("resource", () => {
  it("runs resource in task scope", async () => {
    let state = { status: "pending" };
    await run(function* () {
      let result = yield* createResource(state);
      expect(result).toBe(state);
      expect(state.status).toEqual("pending");
      yield* sleep(10);
      expect(state.status).toEqual("active");
    });
    expect(state.status).toEqual("finalized");
  });

  it("throws init error", async () => {
    let task = run(function* () {
      yield* resource(function* () {
        throw new Error("moo");
      });
      yield* suspend();
    });

    await expect(task).rejects.toHaveProperty("message", "moo");
  });

  it("finishes cleanup before the caller catches an initialization error", async () => {
    let cleaned = false;
    let result = await run(function* () {
      try {
        yield* resource(function* () {
          yield* ensure(function* () {
            yield* sleep(0);
            cleaned = true;
          });
          throw new Error("moo");
        });
      } catch (error) {
        expect(cleaned).toBe(true);
        return error;
      }
    });

    expect(result).toMatchObject({ message: "moo" });
  });

  it("raises an error if an error occurs after init", async () => {
    let task = run(function* () {
      yield* resource(function* () {
        yield* spawn(function* () {
          yield* sleep(1);
          throw new Error("moo");
        });
      });
      try {
        yield* suspend();
      } catch (error) {
        return error;
      }
    });
    await expect(task).rejects.toMatchObject({ message: "moo" });
  });

  it("does not catch sibling failures as initialization errors", async () => {
    let error = new Error("sibling failed");
    let task = run(function* () {
      let started = withResolvers<void>();
      yield* spawn(function* () {
        yield* started.operation;
        throw error;
      });

      try {
        yield* resource(function* () {
          started.resolve();
          yield* suspend();
        });
      } catch (cause) {
        return cause;
      }
    });

    await expect(task).rejects.toBe(error);
  });

  it("terminates resource when task completes", async () => {
    let result = await run(function* () {
      return yield* createResource({ status: "pending" });
    });
    expect(result.status).toEqual("finalized");
  });

  it("can halt the resource constructor if the containing task halts", async () => {
    let state = { status: "pending" };
    let task = run(function* () {
      yield* createResource(state);
      yield* suspend();
    });

    await task.halt();

    expect(state.status).toEqual("pending");
  });

  it("runs registered cleanup if halted during initialization", async () => {
    let events: string[] = [];
    await run(function* () {
      let registered = withResolvers<void>();
      let task = yield* spawn(function* () {
        yield* resource(function* () {
          yield* ensure(() => {
            events.push("cleanup");
          });
          registered.resolve();
          yield* suspend();
        });
        events.push("resumed");
      });

      yield* registered.operation;
      yield* task.halt();
    });
    expect(events).toEqual(["cleanup"]);
  });

  it("schedules initialization in order with other spawned tasks", async () => {
    let sequence: string[] = [];

    await run(function* () {
      yield* spawn(function* () {
        sequence.push("sibling");
      });

      let value = yield* resource(function* () {
        sequence.push("initialize");
        return "ready";
      });
      sequence.push(value);
    });

    expect(sequence).toEqual(["sibling", "initialize", "ready"]);
  });

  it("initializes afresh on each use and releases in reverse order", async () => {
    let sequence: string[] = [];
    let count = 0;
    let operation = resource(function* () {
      let id = ++count;
      yield* ensure(function* () {
        sequence.push(`start ${id}`);
        yield* sleep(0);
        sequence.push(`done ${id}`);
      });
      return id;
    });

    expectType<Operation<number>>(operation);
    expect(count).toEqual(0);
    await run(function* () {
      expect(yield* operation).toEqual(1);
      expect(yield* operation).toEqual(2);
      expect(sequence).toEqual([]);
    });
    expect(sequence).toEqual(["start 2", "done 2", "start 1", "done 1"]);
  });

  // https://github.com/thefrontside/effection/issues/1153 — task.halt()
  // resolved before async resource cleanup finished. The parent body
  // completes naturally, encapsulate's finally halts the resource, and
  // the resource finalizer blocks on an external promise. External
  // task.halt() must not settle until the finalizer drains.
  it("task.halt() does not resolve until async resource cleanup finishes", async () => {
    let events: string[] = [];
    let cleanupEntered = Promise.withResolvers<void>();
    let release = Promise.withResolvers<void>();

    let task = run(function* () {
      yield* resource(function* () {
        yield* ensure(function* () {
          events.push("cleanup:entered");
          cleanupEntered.resolve();
          yield* until(release.promise);
          events.push("cleanup:after-block");
        });
        return "resource";
      });
      events.push("main:return");
    });

    // parent body returns; encapsulate's finally halts the resource;
    // resource cleanup starts and blocks on `release`.
    await cleanupEntered.promise;
    events.push("outside:calling-halt");

    let haltSettled = false;
    let haltPromise = task.halt().then(() => {
      haltSettled = true;
      events.push("halt:resolved");
    });

    // give halt a chance to mistakenly resolve early; it must not
    await new Promise((r) => setTimeout(r, 10));
    expect(haltSettled).toBe(false);

    events.push("outside:releasing-cleanup");
    release.resolve();
    await haltPromise;

    expect(haltSettled).toBe(true);
    expect(events).toEqual([
      "main:return",
      "cleanup:entered",
      "outside:calling-halt",
      "outside:releasing-cleanup",
      "cleanup:after-block",
      "halt:resolved",
    ]);
  });
});

function createResource(container: State): Operation<State> {
  return resource(function* () {
    yield* spawn(function* () {
      yield* sleep(5);
      container.status = "active";
    });

    yield* sleep(0);

    yield* ensure(() => {
      container.status = "finalized";
    });
    return container;
  });
}
