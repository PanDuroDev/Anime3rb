import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const source = await readFile(new URL("../src/lib/progress-store.ts", import.meta.url), "utf8");
const identitySource = await readFile(new URL("../src/lib/media-identity.ts", import.meta.url), "utf8");
const providersSource = await readFile(new URL("../src/lib/providers.ts", import.meta.url), "utf8");
const providersOutput = ts.transpileModule(providersSource, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const providersModuleUrl = `data:text/javascript;base64,${Buffer.from(providersOutput).toString("base64")}`;
const definitionsSource = await readFile(new URL("../src/lib/provider-definitions.ts", import.meta.url), "utf8");
const definitionsOutput = ts.transpileModule(definitionsSource, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const definitionsModuleUrl = `data:text/javascript;base64,${Buffer.from(definitionsOutput).toString("base64")}`;
const identityOutput = ts
  .transpileModule(identitySource, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  })
  .outputText.replaceAll('"./providers"', `"${providersModuleUrl}"`)
  .replaceAll('"./provider-definitions.ts"', `"${definitionsModuleUrl}"`);
const identityModuleUrl = `data:text/javascript;base64,${Buffer.from(identityOutput).toString("base64")}`;
const { outputText: rawOutputText, diagnostics = [] } = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.ESNext,
    target: ts.ScriptTarget.ES2022,
  },
  reportDiagnostics: true,
});
const warningSource = await readFile(new URL("../src/lib/storage-warning.ts", import.meta.url), "utf8");
const warningOutput = ts.transpileModule(warningSource, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const warningModuleUrl = `data:text/javascript;base64,${Buffer.from(warningOutput).toString("base64")}`;
const outputText = rawOutputText
  .replaceAll('"./media-identity.js"', `"${identityModuleUrl}"`)
  .replaceAll('"./provider-definitions.ts"', `"${definitionsModuleUrl}"`)
  .replaceAll('"./storage-warning.js"', `"${warningModuleUrl}"`);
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
  "Automatic playback checkpoints must retain the manual watched override"
);

const manuallyUnwatched = upsertProgress(updatedHistory, {
  ...updatedEpisode,
  manualWatched: false,
});
assert.equal(manuallyUnwatched[0].manualWatched, false);
assert.equal(manuallyUnwatched[0].time, 975, "Changing status must not reset playback position");
assert.ok(
  updatedHistory.some((entry) => entry.url === initialHistory[0].url),
  "An older unrelated episode must remain available after an update"
);

console.log("Progress retention regression tests passed (31 distinct episodes and per-episode updates).");
