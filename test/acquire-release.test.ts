import { acquireRelease, ensure, run, suspend, withResolvers } from "../mod.ts";
import { describe, expect, it } from "./suite.ts";

describe("acquireRelease", () => {
  it("opens lazily and releases the same value on return", async () => {
    let events: string[] = [];
    let handle = ["lease"];
    let op = acquireRelease(() => {
      events.push("open");
      return handle;
    }, (value) => {
      expect(value).toBe(handle);
      events.push("close");
    });
    expect(events).toEqual([]);
    await run(function* () {
      expect(yield* op).toBe(handle);
      expect(events).toEqual(["open"]);
    });
    expect(events).toEqual(["open", "close"]);
  });

  it("releases even if synchronous acquisition requests an owner halt", async () => {
    let start = withResolvers<void>();
    let closed: string[] = [];
    let owner = run(function* () {
      yield* start.operation;
      yield* acquireRelease(() => {
        owner.halt();
        return "socket";
      }, (value) => {
        closed.push(value);
      });
      yield* suspend();
    });
    start.resolve();
    await owner.halt();
    expect(closed).toEqual(["socket"]);
  });

  it("unwinds a failed attempt before the caller catches the error", async () => {
    let events: string[] = [];
    let failure = new Error("borrow failed");
    await run(function* () {
      try {
        yield* acquireRelease(function* () {
          yield* ensure(() => {
            events.push("partial");
          });
          throw failure;
        }, () => {
          events.push("close");
        });
      } catch (error) {
        expect(error).toBe(failure);
        events.push("caught");
      }
    });
    expect(events).toEqual(["partial", "caught"]);
  });

  it("cancels a pending acquire without calling release", async () => {
    let entered = withResolvers<void>();
    let closed = false;
    let worker = run(() =>
      acquireRelease(function* () {
        entered.resolve();
        yield* suspend();
      }, () => {
        closed = true;
      })
    );
    await run(() => entered.operation);
    await worker.halt();
    expect(closed).toBe(false);
  });

  it("joins operational release when halted after handoff", async () => {
    let ready = withResolvers<void>();
    let closing = withResolvers<void>();
    let gate = withResolvers<void>();
    let events: string[] = [];
    let worker = run(function* () {
      let value = yield* acquireRelease(function* () {
        return 42;
      }, function* (n) {
        closing.resolve();
        yield* gate.operation;
        events.push(n.toFixed());
      });
      expect(value).toBe(42);
      ready.resolve();
      yield* suspend();
    });
    await run(() => ready.operation);
    let halt = worker.halt().then(() => {
      events.push("halted");
    });
    await run(() => closing.operation);
    expect(events).toEqual([]);
    gate.resolve();
    await halt;
    expect(events).toEqual(["42", "halted"]);
  });

  it("propagates release failure", async () => {
    let failure = new Error("close failed");
    await expect(run(() =>
      acquireRelease(() => undefined, function* () {
        throw failure;
      })
    )).rejects.toBe(failure);
  });

  it("excludes promise callbacks from the public signature", () => {
    // @ts-expect-error acquisition uses operations for asynchronous work
    acquireRelease(() => Promise.resolve(1), () => {});
    // @ts-expect-error release uses operations for asynchronous work
    acquireRelease(() => 1, () => Promise.resolve());
  });
});
