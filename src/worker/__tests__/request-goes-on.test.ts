import { expect, test } from "bun:test";

import { createTakosWorker } from "../worker-composition.ts";

// Requests share work, such as one refresh of a user's credential. Workers drop
// the work of a client that disconnects unless `waitUntil` holds it.
test("a request goes on until it has its answer", async () => {
  const kept: Promise<unknown>[] = [];
  const answer = createTakosWorker().fetch(
    new Request("https://takos.example.test/health"),
    {} as never,
    { waitUntil: (work: Promise<unknown>) => void kept.push(work) } as never,
  );
  expect(kept.length).toBeGreaterThanOrEqual(1);
  const response = await answer;
  expect(await kept[0]).toBeUndefined();
  expect(response).toBeInstanceOf(Response);
});
