import { createContext as createCoreContext } from "./context-internal.ts";
import { scoped as coreScoped } from "./scoped.ts";
import type {
  Context,
  ContextBinding,
  Operation,
  RequirementsOf,
  Yielded,
} from "./types.ts";

/**
 * Create a context whose literal name identifies requirements in operation
 * types.
 */
export function createContext<Value, const Name extends string = string>(
  name: Name,
): Context<Value, Name, false>;
export function createContext<Value, const Name extends string = string>(
  name: Name,
  defaultValue: Value,
): Context<Value, Name, true>;
export function createContext<Value, const Name extends string = string>(
  name: Name,
  defaultValue?: Value,
): Context<Value, Name, boolean> {
  let core = arguments.length === 1
    ? createCoreContext<Value>(name)
    : createCoreContext<Value>(name, defaultValue as Value);

  return {
    name,
    defaultValue,
    get: () => core.get() as Operation<Value | undefined, never>,
    set: (value) => core.set(value) as Operation<Value, never>,
    expect: () => core.expect() as Operation<Value, Name>,
    delete: () => core.delete() as Operation<boolean, never>,
    with<Child extends Operation<unknown, unknown>>(
      value: Value,
      operation: (value: Value) => Child,
    ): Operation<Yielded<Child>, Exclude<RequirementsOf<Child>, Name>> {
      return core.with(value, operation) as Operation<
        Yielded<Child>,
        Exclude<RequirementsOf<Child>, Name>
      >;
    },
    of(value: Value): ContextBinding<Value, Name> {
      return { context: this, value };
    },
    from<Provider extends Operation<Value, unknown>>(
      operation: Provider,
    ): ContextBinding<Value, Name, Provider> {
      return { context: this, operation };
    },
  };
}

type AnyBinding = ContextBinding<
  unknown,
  string,
  Operation<unknown, unknown>
>;

type BindingRequirements<Binding> = Binding extends ContextBinding<
  unknown,
  string,
  infer Provider
> ? RequirementsOf<Provider>
  : never;

type BindingName<Binding> = Binding extends ContextBinding<
  unknown,
  infer Name,
  Operation<unknown, unknown>
> ? Name
  : never;

type SetupRequirements<
  Bindings extends readonly AnyBinding[],
  Available extends string = never,
> = Bindings extends readonly [
  infer First extends AnyBinding,
  ...infer Rest extends AnyBinding[],
] ?
    | Exclude<BindingRequirements<First>, Available>
    | SetupRequirements<Rest, Available | BindingName<First>>
  : never;

/**
 * Install context values for the duration of an operation.
 *
 * Bindings are evaluated from left to right. An operation-backed binding may
 * depend on values installed by an earlier binding.
 *
 * @example
 * ```ts
 * import { createContext, provide } from "effection";
 *
 * let Database = createContext<Database, "database">("database");
 * let Logger = createContext<Logger, "logger">("logger");
 *
 * function* app() {
 *   let database = yield* Database.expect();
 *   let logger = yield* Logger.expect();
 *   logger.info(database.query("select 1"));
 * }
 *
 * yield* provide(
 *   Database.of(database),
 *   Logger.of(logger),
 *   app,
 * );
 * ```
 */
export function provide<
  const Bindings extends readonly AnyBinding[],
  Child extends Operation<unknown, unknown>,
>(
  ...args: [...bindings: Bindings, operation: () => Child]
): Operation<
  Yielded<Child>,
  | SetupRequirements<Bindings>
  | Exclude<RequirementsOf<Child>, BindingName<Bindings[number]>>
> {
  let bindings = args.slice(0, -1) as unknown as Bindings;
  let operation = args[args.length - 1] as () => Child;

  return coreScoped(function* () {
    for (let binding of bindings) {
      if ("operation" in binding) {
        yield* binding.context.set(yield* binding.operation);
      } else {
        yield* binding.context.set(binding.value);
      }
    }
    return yield* operation();
  }) as Operation<
    Yielded<Child>,
    | SetupRequirements<Bindings>
    | Exclude<RequirementsOf<Child>, BindingName<Bindings[number]>>
  >;
}
