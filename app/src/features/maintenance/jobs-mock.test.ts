/**
 * The mock backend issues job ids the way the core's registry does (`FIRST_ISSUED` in
 * `src-tauri/src/profile/jobs.rs`), so tests and the gallery see real-looking ids, never 0 or a
 * small counter (JOBID-UI).
 */
import { clearMocks } from "@tauri-apps/api/mocks";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { commands } from "../../ipc/bindings";
import { baseHandlers, createStore } from "../../ipc/mock/base";
import { installMockIpc } from "../../ipc/mock/install";
import { newJobId } from "./api";

const JOBS_RS = join(import.meta.dirname, "../../../src-tauri/src/profile/jobs.rs");

/** `FIRST_ISSUED` as the core declares it; fails loudly if the declaration changes shape. */
function firstIssued(): number {
  const m = /^pub const FIRST_ISSUED: u32 = 1 << (\d+);$/m.exec(readFileSync(JOBS_RS, "utf8"));
  if (!m?.[1])
    throw new Error("FIRST_ISSUED declaration in jobs.rs changed shape: update this test");
  return 2 ** Number(m[1]);
}

afterEach(() => {
  clearMocks();
});

describe("mock job ids", () => {
  it("start at the core's FIRST_ISSUED and only go up", async () => {
    const first = firstIssued();
    expect(first).toBe(1 << 20);
    const h = baseHandlers(createStore("empty"));
    const ids: number[] = [];
    for (let i = 0; i < 1000; i++) ids.push(await h.jobsNewId());
    expect(ids[0]).toBe(first);
    expect(ids.every((id, i) => i === 0 || id > (ids[i - 1] ?? Infinity))).toBe(true);
    expect(new Set(ids).size).toBe(1000);
    expect(await h.jobsCancel({ jobId: first })).toBeNull();
  });

  it("reach the UI through the real bindings", async () => {
    installMockIpc("?dataset=empty");
    const a = await newJobId(commands);
    const b = await newJobId(commands);
    expect(a.status === "ok" && a.data).toBeGreaterThanOrEqual(2 ** 20);
    expect(b.status === "ok" && a.status === "ok" && b.data > a.data).toBe(true);
  });
});
