import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const source = await readFile(new URL("../src/lib/progress-store.ts", import.meta.url), "utf8");
const { outputText, diagnostics = [] } = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.ESNext,
    target: ts.ScriptTarget.ES2022,
  },
  reportDiagnostics: true,
});
const errors = diagnostics.filter((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error);
assert.equal(errors.length, 0, "Progress store should transpile without TypeScript errors");

const moduleUrl = `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`;
const { upsertProgress } = await import(moduleUrl);

const createEntry = (episode) => ({
  url: `https://anime3rb.example/watch/episode-${episode}`,
  name: `Episode ${episode}`,
  anime: "Regression Test Anime",
  image: "https://anime3rb.example/poster.jpg",
  time: episode * 60,
  duration: 1440,
  at: episode,
});

const initialHistory = Array.from({ length: 30 }, (_, index) => createEntry(index + 1));
const thirtyFirst = createEntry(31);
const expandedHistory = upsertProgress(initialHistory, thirtyFirst);

assert.equal(expandedHistory.length, 31, "Saving episode 31 must not truncate the history");
assert.equal(expandedHistory[0].url, thirtyFirst.url, "The newly saved episode should be first");
for (const entry of initialHistory) {
  assert.ok(
    expandedHistory.some((saved) => saved.url === entry.url),
    `Existing progress for ${entry.url} should be preserved`
  );
}

const manuallyWatched = { ...createEntry(15), manualWatched: true };
const withManualStatus = upsertProgress(expandedHistory, manuallyWatched);
const updatedEpisode = { ...createEntry(15), time: 975, at: 99 };
const updatedHistory = upsertProgress(withManualStatus, updatedEpisode);
assert.equal(updatedHistory.length, 31, "Updating an episode must not change the number of distinct records");
assert.equal(updatedHistory[0].url, updatedEpisode.url, "The updated episode should move to the front");
assert.equal(
  updatedHistory.filter((entry) => entry.url === updatedEpisode.url).length,
  1,
  "Updating an episode must replace its prior record instead of creating a duplicate"
);
assert.equal(
  updatedHistory.find((entry) => entry.url === updatedEpisode.url)?.time,
  975,
  "The updated resume position should be retained"
);
assert.equal(
  updatedHistory.find((entry) => entry.url === updatedEpisode.url)?.manualWatched,
  true,
  "Automatic progress checkpoints must preserve the explicit manual status"
);

const manuallyUnwatched = upsertProgress(updatedHistory, {
  ...updatedEpisode,
  manualWatched: false,
});
assert.equal(
  manuallyUnwatched.find((entry) => entry.url === updatedEpisode.url)?.manualWatched,
  false,
  "The manual status must be reversible without losing the saved progress position"
);
assert.equal(
  manuallyUnwatched.find((entry) => entry.url === updatedEpisode.url)?.time,
  975,
  "Changing the manual status must not reset the saved playback position"
);
assert.ok(
  updatedHistory.some((entry) => entry.url === initialHistory[0].url),
  "An older unrelated episode must remain available after an update"
);

console.log("Progress retention regression tests passed (31 distinct episodes and per-episode updates).");
