import assert from "node:assert/strict";
import test from "node:test";
import { createLatestRequest } from "../src/lib/request-lifecycle.ts";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

test("an older response cannot replace a newer query or page result", async () => {
  const requests = createLatestRequest<string>();
  const states: unknown[] = [];
  const older = deferred<string>();
  const newer = deferred<string>();

  const olderRun = requests.run(() => older.promise, (state) => states.push(state));
  const newerRun = requests.run(() => newer.promise, (state) => states.push(state));

  newer.resolve("newest result");
  await newerRun;
  older.resolve("stale result");
  await olderRun;

  assert.deepEqual(states, [
    { status: "loading" },
    { status: "loading" },
    { status: "success", data: "newest result" },
  ]);
});

test("a failed request can be retried successfully and clears its error", async () => {
  const requests = createLatestRequest<string[]>();
  const states: unknown[] = [];

  await requests.run(
    () => Promise.reject(new Error("temporary network failure")),
    (state) => states.push(state)
  );
  assert.deepEqual(states.at(-1), {
    status: "error",
    message: "temporary network failure",
  });

  await requests.run(
    () => Promise.resolve(["One Piece"]),
    (state) => states.push(state)
  );

  assert.deepEqual(states, [
    { status: "loading" },
    { status: "error", message: "temporary network failure" },
    { status: "loading" },
    { status: "success", data: ["One Piece"] },
  ]);
});

test("retrying reuses the same loader for the active query or page", async () => {
  const requests = createLatestRequest<number>();
  const calls: string[] = [];
  const loadCurrentPage = async () => {
    calls.push("browse:page=4");
    return 4;
  };

  await requests.run(loadCurrentPage, () => {});
  await requests.run(loadCurrentPage, () => {});

  assert.deepEqual(calls, ["browse:page=4", "browse:page=4"]);
});

test("cancelled requests cannot publish after the screen unmounts or changes key", async () => {
  const requests = createLatestRequest<string>();
  const states: unknown[] = [];
  const pending = deferred<string>();

  const run = requests.run(() => pending.promise, (state) => states.push(state));
  requests.cancel();
  pending.resolve("late result");
  await run;

  assert.deepEqual(states, [{ status: "loading" }]);
});
