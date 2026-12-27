import assert from "node:assert/strict";
import { test } from "node:test";
import { readOptionalListeners } from "./read-optional-listeners.mjs";
import { snapshot } from "./terminal-priority.mjs";
import { priorityDecisions } from "./terminal-priority-policy.mjs";

const noMatch = { code: 1, stdout: "", stderr: "" };
const rejectWith = (error) => async () => {
  throw error;
};

test("preserves discovered listener PIDs and exact lsof arguments", async () => {
  assert.equal(
    await readOptionalListeners(async (file, args) => {
      assert.equal(file, "/usr/sbin/lsof");
      assert.deepEqual(args, ["-nP", "-iTCP:8081", "-sTCP:LISTEN", "-Fp"]);
      return "p123\np456\n";
    }),
    "p123\np456\n",
  );
});

test("accepts only a clean no-match exit as an empty optional listener", async () => {
  assert.equal(await readOptionalListeners(rejectWith(noMatch)), "");
});

for (const [name, error] of Object.entries({
  diagnostic: { ...noMatch, stderr: "permission denied" },
  partial: { ...noMatch, stdout: "p123\n" },
  failure: { ...noMatch, code: 2 },
  missing: { ...noMatch, code: "ENOENT" },
  timeout: { ...noMatch, killed: true },
  signal: { ...noMatch, signal: "SIGTERM" },
  unknown: { code: 1 },
})) {
  test(`does not hide ${name} discovery errors`, async () => {
    await assert.rejects(readOptionalListeners(rejectWith(error)), (actual) => actual === error);
  });
}

test("snapshot completes without Metro while priority changes remain fail-closed", async () => {
  const result = await snapshot(async (file, args) => {
    if (file.endsWith("dobius")) {
      return JSON.stringify({ ok: true, result: { terminals: [] } });
    }
    if (file.endsWith("lsof")) {
      throw noMatch;
    }
    return args.includes("pid=,comm=")
      ? "123 /Applications/Dobius+.app/Contents/MacOS/Dobius+\n"
      : "";
  });
  assert.deepEqual(result.metroPids, []);
  assert.deepEqual(result.appPids, [123]);
  assert.deepEqual(priorityDecisions(result), [
    { action: "skip", reason: "protected process discovery incomplete" },
  ]);
});

test("snapshot still fails if terminal discovery fails", async () => {
  await assert.rejects(
    snapshot(async (file) => {
      if (file.endsWith("dobius")) {
        return JSON.stringify({ ok: false });
      }
      return "";
    }),
    /terminal discovery unavailable/,
  );
});
