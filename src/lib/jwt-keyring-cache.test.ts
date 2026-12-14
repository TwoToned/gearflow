import { describe, it, expect, vi, beforeEach } from "vitest";
import { resetSharedTtlValueCaches } from "./ttl-value-cache";

const findMany = vi.fn();
const create = vi.fn();
vi.mock("@/lib/prisma", () => ({
  prisma: { jwks: { findMany: (...a: unknown[]) => findMany(...a), create: (...a: unknown[]) => create(...a) } },
}));

vi.mock("@/lib/posthog-server", () => ({ captureServerEvent: vi.fn() }));

const row = (over: Record<string, unknown> = {}) => ({
  id: "k1",
  publicKey: "{}",
  privateKey: "{}",
  createdAt: new Date("2026-01-01"),
  expiresAt: null,
  alg: "ES256",
  crv: "P-256",
  ...over,
});

describe("cachedJwtKeyring", () => {
  beforeEach(() => {
    vi.resetModules();
    resetSharedTtlValueCaches();
    findMany.mockReset();
    create.mockReset();
  });

  it("reads the jwks table once for many signatures", async () => {
    findMany.mockResolvedValue([row()]);
    const { cachedJwtKeyring } = await import("./jwt-keyring-cache");
    await cachedJwtKeyring.getJwks();
    await cachedJwtKeyring.getJwks();
    await cachedJwtKeyring.getJwks();
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it("maps nullable columns to absent fields (the shape Better Auth filters on)", async () => {
    const { toJwk } = await import("./jwt-keyring-cache");
    const jwk = toJwk(row({ alg: null, crv: null }));
    expect(jwk).toEqual({ id: "k1", publicKey: "{}", privateKey: "{}", createdAt: new Date("2026-01-01") });
    expect("expiresAt" in jwk).toBe(false);
  });

  it("a created key is visible to the next read (the create invalidates)", async () => {
    findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([row({ id: "k2" })]);
    create.mockResolvedValue(row({ id: "k2" }));
    const { cachedJwtKeyring } = await import("./jwt-keyring-cache");
    expect(await cachedJwtKeyring.getJwks()).toEqual([]);
    const created = await cachedJwtKeyring.createJwk({
      publicKey: "{}",
      privateKey: "{}",
      createdAt: new Date("2026-01-01"),
      alg: "ES256",
      crv: "P-256",
    });
    expect(created.id).toBe("k2");
    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({ alg: "ES256", crv: "P-256", expiresAt: null }),
    });
    expect((await cachedJwtKeyring.getJwks()).map((k) => k.id)).toEqual(["k2"]);
  });

  it("is ONE keyring per process: a second module copy does not reload", async () => {
    findMany.mockResolvedValue([row()]);
    const a = (await import("./jwt-keyring-cache")).cachedJwtKeyring;
    vi.resetModules();
    const b = (await import("./jwt-keyring-cache")).cachedJwtKeyring;
    await Promise.all([a.getJwks(), b.getJwks()]);
    await b.getJwks();
    expect(findMany).toHaveBeenCalledTimes(1);
  });
});
