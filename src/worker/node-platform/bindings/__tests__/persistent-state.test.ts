import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPersistentKvStoreBinding } from "../kv/persistent.ts";
import { createPersistentObjectStore } from "../object-store/persistent.ts";
import { createPersistentQueue } from "../queue/persistent.ts";
import type { LocalQueue } from "../queue/runtime.ts";
import { createPersistentRoutingStore } from "../routing/local.ts";

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "takos-persistent-state-"));
});
afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

const COUNT = 40;
const names = Array.from({ length: COUNT }, (_, index) => `item-${index}`);
const queue = (file: string) => createPersistentQueue<string>(file) as unknown as LocalQueue<string>;
const receiveAll = (from: LocalQueue<string>) =>
  Promise.all(names.map(async () => (await from.receive())?.body));

test("a queue hands out each message once, also while its file is being read", async () => {
  const file = join(directory, "queue.json");
  await writeFile(file, JSON.stringify({ messages: names.map((body) => ({ body })) }));
  expect(await receiveAll(queue(file))).toEqual(names);
  expect(JSON.parse(await readFile(file, "utf8"))).toEqual({ messages: [] });
  expect(await queue(file).receive()).toBeNull();
});

test("changes made at the same time are all in the file", async () => {
  const messages = queue(join(directory, "queue.json"));
  await Promise.all(names.map((name) => messages.send(name)));
  expect(await receiveAll(queue(join(directory, "queue.json")))).toEqual(names);

  const kv = createPersistentKvStoreBinding(join(directory, "kv.json"));
  await Promise.all(names.map((name) => kv.put(name, name)));
  const kvAgain = createPersistentKvStoreBinding(join(directory, "kv.json"));
  expect(await Promise.all(names.map((name) => kvAgain.get(name)))).toEqual(names);

  const objects = createPersistentObjectStore(join(directory, "objects.json"));
  await Promise.all(names.map((name) => objects.put(name, name)));
  const objectsAgain = createPersistentObjectStore(join(directory, "objects.json"));
  expect(
    await Promise.all(names.map(async (name) => (await objectsAgain.get(name))?.text())),
  ).toEqual(names);

  const routes = createPersistentRoutingStore(join(directory, "routes.json"));
  await Promise.all(names.map(() => routes.deleteRecord("app.example", 1, 1)));
  const routesAgain = createPersistentRoutingStore(join(directory, "routes.json"));
  expect((await routesAgain.getRecord("app.example"))?.version).toBe(COUNT);
});

test("a file that could not be read is read again", async () => {
  const file = join(directory, "kv.json");
  await writeFile(file, "{");
  const kv = createPersistentKvStoreBinding(file);
  await expect(kv.get("name")).rejects.toThrow();
  await writeFile(file, "{}");
  await kv.put("name", "value");
  expect(await kv.get<string>("name", "text")).toBe("value");
});
