import {
  all,
  type Operation,
  resource,
  type Task,
  until,
  useScope,
} from "../mod.ts";
import structure from "./structure.json" with { type: "json" };

import { basename } from "https://deno.land/std@0.205.0/path/posix/basename.ts";

import remarkGfm from "npm:remark-gfm@4.0.0";
import rehypePrismPlus from "npm:rehype-prism-plus@2.0.0";

import { evaluate } from "npm:@mdx-js/mdx@3.1.0";

import {
  Fragment,
  jsx,
  jsxs,
} from "npm:@frontside/revolution@^0.9.1/jsx-runtime";

export interface DocModule {
  default: () => JSX.Element;
  frontmatter: {
    id: string;
    title: string;
  };
}

export interface Docs {
  all(): Operation<Doc[]>;
  getDoc(id?: string): Operation<Doc | undefined>;
}

export interface Topic {
  name: string;
  items: DocMeta[];
}

export interface DocMeta {
  id: string;
  title: string;
  filename: string;
  topics: Topic[];
  next?: DocMeta;
  prev?: DocMeta;
}

export interface Doc extends DocMeta {
  MDXContent: () => JSX.Element;
}

export function loadDocs(): Operation<Docs> {
  return resource<Docs>(function* () {
    let loaders: Map<string, Task<Doc>> | undefined = undefined;

    let scope = yield* useScope();

    function* load() {
      let tasks = new Map<string, Task<Doc>>();
      let entries = Object.entries(structure);

      let topics: Topic[] = [];

      for (let [name, contents] of entries) {
        let topic: Topic = { name, items: [] };
        topics.push(topic);

        let current: DocMeta | undefined = void (0);
        for (let i = 0; i < contents.length; i++) {
          let prev: DocMeta | undefined = current;
          let [filename, title] = contents[i];
          let meta: DocMeta = current = {
            id: basename(filename, ".mdx"),
            title,
            filename,
            topics,
            prev,
          };
          if (prev) {
            prev.next = current;
          }
          topic.items.push(current);

          tasks.set(
            meta.id,
            scope.run(function* () {
              let location = new URL(filename, import.meta.url);
              let source = yield* until(Deno.readTextFile(location));
              let mod = yield* until(evaluate(source, {
                jsx,
                jsxs,
                jsxDEV: jsx,
                Fragment,
                remarkPlugins: [
                  remarkGfm,
                ],
                rehypePlugins: [
                  [rehypePrismPlus, { showLineNumbers: true }],
                ],
              }));

              return {
                ...meta,
                MDXContent: () => mod.default({}),
              } as Doc;
            }),
          );
        }
      }
      return tasks;
    }

    return {
      *all() {
        if (!loaders) {
          loaders = yield* load();
        }
        return yield* all([...loaders.values()]);
      },
      *getDoc(id) {
        if (id) {
          if (!loaders) {
            loaders = yield* load();
          }
          let task = loaders.get(id);
          if (task) {
            return yield* task;
          }
        }
      },
    };
  });
}
