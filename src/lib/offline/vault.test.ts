import { describe, it, expect } from "vitest";
import { OfflineVault, memoryVaultBackend } from "./vault";

const DAY = 24 * 60 * 60 * 1000;

describe("offline vault", () => {
  it("round-trips a record for its scope once signed in online", async () => {
    const b = memoryVaultBackend();
    const v = (await OfflineVault.open("u1:o1", b))!;
    await v.touchOnline(1000);
    await v.write("job:1", { name: "Hamlet" });
    expect(await v.read("job:1", 2000)).toEqual({ name: "Hamlet" });
  });

  it("stores ciphertext, never the plain record", async () => {
    const b = memoryVaultBackend();
    const v = (await OfflineVault.open("u1:o1", b))!;
    await v.write("job:1", { name: "Hamlet" });
    const stored = JSON.stringify([...b.raw.values()].map((x) => (x && typeof x === "object" && "data" in x ? new Uint8Array((x as { data: ArrayBuffer }).data) : null)));
    expect(stored).not.toContain("Hamlet");
    expect(new TextDecoder().decode((b.raw.get("r:job:1") as { data: ArrayBuffer }).data)).not.toContain("Hamlet");
  });

  it("wipes the previous scope when another user or org opens it", async () => {
    const b = memoryVaultBackend();
    const a = (await OfflineVault.open("u1:o1", b))!;
    await a.touchOnline(1000);
    await a.write("job:1", { name: "Hamlet" });
    const other = (await OfflineVault.open("u2:o1", b))!;
    expect(await other.names()).toEqual([]);
    await other.touchOnline(1000);
    expect(await other.read("job:1", 2000)).toBeNull();
  });

  it("locks reads after 7 days without an online sign-in, and unlocks on the next one", async () => {
    const b = memoryVaultBackend();
    const v = (await OfflineVault.open("u1:o1", b))!;
    await v.touchOnline(0);
    await v.write("job:1", { n: 1 });
    expect(await v.read("job:1", 7 * DAY)).toEqual({ n: 1 });
    expect(await v.read("job:1", 7 * DAY + 1)).toBeNull();
    await v.touchOnline(8 * DAY);
    expect(await v.read("job:1", 8 * DAY + 1)).toEqual({ n: 1 });
  });

  it("is locked before any online sign-in", async () => {
    const v = (await OfflineVault.open("u1:o1", memoryVaultBackend()))!;
    await v.write("job:1", { n: 1 });
    expect(v.locked(0)).toBe(true);
    expect(await v.read("job:1", 0)).toBeNull();
  });

  it("refuses a record moved to another name", async () => {
    const b = memoryVaultBackend();
    const v = (await OfflineVault.open("u1:o1", b))!;
    await v.touchOnline(0);
    await v.write("job:1", { n: 1 });
    b.raw.set("r:job:2", b.raw.get("r:job:1"));
    expect(await v.read("job:2", 1)).toBeNull();
  });

  it("reopens the stored scope with no network and wipes on sign-out", async () => {
    const b = memoryVaultBackend();
    const v = (await OfflineVault.open("u1:o1", b))!;
    await v.touchOnline(0);
    await v.write("job:1", { n: 1 });
    const again = (await OfflineVault.openExisting(b))!;
    expect(again.scope).toBe("u1:o1");
    expect(await again.read("job:1", 1)).toEqual({ n: 1 });
    await OfflineVault.wipe(b);
    expect(await OfflineVault.openExisting(b)).toBeNull();
  });

  it("has no store without a backend", async () => {
    expect(await OfflineVault.open("u1:o1", null)).toBeNull();
  });
});
