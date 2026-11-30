import assert from "node:assert/strict";
import test from "node:test";
import { createLatestRequest } from "../src/lib/request-lifecycle.ts";

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

test("an older response cannot replace a newer query or page result", async () => {
  const requests = createLatestRequest();
  const states = [];
  const older = deferred();
  const newer = deferred();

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
  const requests = createLatestRequest();
  const states = [];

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
  const requests = createLatestRequest();
  const calls = [];
  const loadCurrentPage = async () => {
    calls.push("browse:page=4");
    return 4;
  };

  await requests.run(loadCurrentPage, () => {});
  await requests.run(loadCurrentPage, () => {});

  assert.deepEqual(calls, ["browse:page=4", "browse:page=4"]);
});

test("cancelled requests cannot publish after the screen unmounts or changes key", async () => {
  const requests = createLatestRequest();
  const states = [];
  const pending = deferred();

  const run = requests.run(() => pending.promise, (state) => states.push(state));
  requests.cancel();
  pending.resolve("late result");
  await run;

  assert.deepEqual(states, [{ status: "loading" }]);
});

// Home, Anime details, and Watch use the same latest-request controller as Search/Browse.
const retryScreens = ["Home catalog", "Anime details", "Watch episode data"];

for (const screen of retryScreens) {
  test(`${screen}: a failed load can be retried successfully`, async () => {
    const requests = createLatestRequest();
    const states = [];
    let calls = 0;
    const load = async () => {
      calls += 1;
      if (calls === 1) throw new Error("Network unavailable");
      return `${screen} loaded`;
    };
    const publish = (state) => states.push(state);

    await requests.run(load, publish);
    assert.deepEqual(states.at(-1), {
      status: "error",
      message: "Network unavailable",
    });

    await requests.run(load, publish);
    assert.equal(calls, 2);
    assert.deepEqual(states, [
      { status: "loading" },
      { status: "error", message: "Network unavailable" },
      { status: "loading" },
      { status: "success", data: `${screen} loaded` },
    ]);
  });

  test(`${screen}: an older overlapping request cannot replace the latest retry result`, async () => {
    const requests = createLatestRequest();
    const states = [];
    const older = deferred();
    const retry = deferred();
    const publish = (state) => states.push(state);

    const olderRun = requests.run(() => older.promise, publish);
    const retryRun = requests.run(() => retry.promise, publish);

    retry.resolve(`${screen} latest result`);
    await retryRun;
    older.reject(new Error("Stale failure"));
    await olderRun;

    assert.deepEqual(states, [
      { status: "loading" },
      { status: "loading" },
      { status: "success", data: `${screen} latest result` },
    ]);
  });
}
