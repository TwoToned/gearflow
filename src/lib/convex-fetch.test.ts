import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  convexFetch,
  CONVEX_KEEP_ALIVE_MS,
  CONVEX_WARM_CONNECTIONS,
  CONVEX_WARM_INTERVAL_MS,
} from "@/lib/convex-fetch";

let server: Server | undefined;

/** A server that counts the TCP connections it accepts and never hangs up an idle one. */
async function startServer(onRequest?: (n: number, drop: () => void) => boolean) {
  const stats = { connections: 0, requests: 0, warming: 0 };
  const s = createServer((req, res) => {
    if (req.url === "/version") {
      stats.warming += 1;
      res.end("unknown");
      return;
    }
    stats.requests += 1;
    if (onRequest?.(stats.requests, () => req.socket.destroy())) return;
    req.resume();
    req.on("end", () => res.end(JSON.stringify({ status: "success", value: null })));
  });
  s.keepAliveTimeout = 0;
  s.on("connection", () => (stats.connections += 1));
  await new Promise<void>((resolve) => s.listen(0, "127.0.0.1", resolve));
  server = s;
  return { stats, url: `http://127.0.0.1:${(s.address() as AddressInfo).port}` };
}

const post = (url: string) => convexFetch(url, { method: "POST", body: "{}" }).then((r) => r.json());

afterEach(() => {
  vi.useRealTimers();
  // Each test gets its own process-wide pool and timer.
  delete (globalThis as Record<symbol, unknown>)[Symbol.for("gearflow.convexFetch.pool")];
  server?.closeAllConnections();
  server?.close();
  server = undefined;
});

describe("convexFetch", () => {
  it("reuses the connection after an idle gap that Node's default fetch would not survive", async () => {
    const { stats, url } = await startServer();
    await post(`${url}/api/query`);
    // Node's built-in fetch drops an idle connection after 4 s.
    await new Promise((resolve) => setTimeout(resolve, 4_500));
    await post(`${url}/api/query`);
    expect(stats.requests).toBe(2);
    expect(stats.connections).toBe(1);
  }, 10_000);

  it("keeps an idle connection longer than a client that polls every three minutes", () => {
    expect(CONVEX_KEEP_ALIVE_MS).toBeGreaterThan(3 * 60 * 1000);
  });

  it("sends a query again, once, when a kept connection turns out to be dead", async () => {
    const { stats, url } = await startServer((n, drop) => (n === 2 ? (drop(), true) : false));
    await post(`${url}/api/query`);
    await expect(post(`${url}/api/query`)).resolves.toEqual({ status: "success", value: null });
    expect(stats.requests).toBe(3);
  });

  it("gives up on a query after the one retry", async () => {
    const { stats, url } = await startServer((_n, drop) => (drop(), true));
    await expect(post(`${url}/api/query`)).rejects.toThrow();
    expect(stats.requests).toBe(2);
  });

  it("never sends a mutation twice: it may already have run", async () => {
    const { stats, url } = await startServer((n, drop) => (n === 2 ? (drop(), true) : false));
    await post(`${url}/api/mutation`);
    await expect(post(`${url}/api/mutation`)).rejects.toThrow();
    expect(stats.requests).toBe(2);
  });
  it("keeps enough connections in use for a burst of calls after a quiet spell", async () => {
    vi.useFakeTimers({ toFake: ["setInterval"] });
    const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
    const { stats, url } = await startServer();
    await post(`${url}/api/query`);
    await settle();
    vi.advanceTimersByTime(CONVEX_WARM_INTERVAL_MS);
    await vi.waitFor(() => expect(stats.warming).toBe(CONVEX_WARM_CONNECTIONS));
    await settle();
    expect(stats.connections).toBe(CONVEX_WARM_CONNECTIONS);
    // The next round uses the same connections, and so do calls arriving together.
    vi.advanceTimersByTime(CONVEX_WARM_INTERVAL_MS);
    await vi.waitFor(() => expect(stats.warming).toBe(2 * CONVEX_WARM_CONNECTIONS));
    await settle();
    await Promise.all(Array.from({ length: CONVEX_WARM_CONNECTIONS }, () => post(`${url}/api/query`)));
    expect(stats.connections).toBe(CONVEX_WARM_CONNECTIONS);
  });

  it("warms more often than the shortest idle time Convex was seen to allow (1 minute)", () => {
    expect(CONVEX_WARM_INTERVAL_MS).toBeLessThan(60_000);
  });

  it("does not fail when a warming request fails", async () => {
    vi.useFakeTimers({ toFake: ["setInterval"] });
    const { url } = await startServer();
    await post(`${url}/api/query`);
    server?.closeAllConnections();
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    server = undefined;
    vi.advanceTimersByTime(CONVEX_WARM_INTERVAL_MS);
    await new Promise((resolve) => setTimeout(resolve, 100)); // an unhandled rejection would fail the run
  });
});
