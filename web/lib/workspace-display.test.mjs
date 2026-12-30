import assert from "node:assert/strict";
import test from "node:test";
import { jobGroups } from "./job-groups.ts";
import { projectLabels } from "./project-label.ts";
import { cacheRate, hitRate } from "./usage-display.ts";

test("local calendar groups use creation, fallback to update, newest first", () => {
  const now = new Date(2026, 0, 1, 15);
  const today = new Date(2026, 0, 1).getTime();
  const jobs = [{updated: today}, {created: today - 1, updated: +now},
    {updated: +now}, {updated: new Date(2025,11,30,23).getTime()}];
  assert.deepEqual(jobGroups(jobs, now), [[jobs[2],jobs[0]], [jobs[1]], [jobs[3]]]);
});

test("paths disambiguate only distinct roots and respect home boundaries", () => {
  const a = "/home/me/work/lmtp";
  const b = "/home/me2/lmtp";
  assert.equal(projectLabels([a,a+"/"])(a), "lmtp");
  assert.equal(projectLabels([a], undefined, new Map([[a + "/", "Alias"]]))(a), "Alias");
  assert.equal(projectLabels(["C:/me/x"], undefined, new Map([["C:/me/x", "Alias"]]))("C:\\me\\x\\"), "Alias");
  const label = projectLabels([a,b], "/home/me");
  assert.equal(label(a), "~/work/lmtp");
  assert.equal(label(b), b);
  assert.equal(projectLabels([a,b],"/home/me",new Map([[a,"Alias"]]))(a),"Alias");
  assert.equal(projectLabels(["C:/me/x","D:/x"],"C:/me")("C:\\me\\x"),"~/x");
});

test("cache reads as a share of all input tokens", () => {
  assert.equal(cacheRate({input: 10, cacheRead: 80, cacheWrite: 10}), "80.0%");
  assert.equal(hitRate(0,10), "0.0%");
  assert.equal(hitRate(10,10), "100.0%");
  assert.equal(hitRate(0,0), null);
  assert.equal(hitRate(9,undefined), null);
  assert.equal(hitRate(9,8), null);
});
