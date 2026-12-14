import { createContext, type Operation } from "effection";
import { $ } from "../context/shell.ts";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

// The legacy site reads Deno workspace manifests that EffectionX later removed.
export const effectionxRepo = "thefrontside/effectionx";
export const effectionxRevision = "f61d5bcc2e311aea5a46af7099f135d684d5e823";

const Clones = createContext<string>("clones");

export function* initClones(path: string): Operation<void> {
  yield* $(`rm -rf ${path}`);
  yield* $(`mkdir -p ${path}`);
  yield* Clones.set(path);

  // Complete the pinned checkout before concurrent requests can use it.
  let checkout = yield* useClone(effectionxRepo);
  yield* $(`git -C ${checkout} checkout --detach ${effectionxRevision}`);
}

export function* useClone(nameWithOwner: string): Operation<string> {
  let basepath = yield* Clones.expect();
  let dirpath = resolve(`${basepath}/${nameWithOwner}`);
  if (!existsSync(dirpath)) {
    yield* $(`git clone https://github.com/${nameWithOwner} ${dirpath}`);
  }
  return dirpath;
}
