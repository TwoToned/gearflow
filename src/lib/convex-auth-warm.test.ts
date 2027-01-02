import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keepConvexAuthWarm } from "@/lib/convex-auth-warm";
import { CONVEX_WARM_INTERVAL_MS } from "@/lib/convex-fetch";

let server: Server;
let url: string;
let queries: { path: string; auth: string | undefined }[];
let status: number;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["setInterval"] });
  queries = [];
  status = 200;
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      if (req.url === "/api/query") {
        queries.push({ path: JSON.parse(body).path, auth: req.headers.authorization });
      }
      res.statusCode = status;
      res.end(JSON.stringify({ status: "success", value: null }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(() => {
  vi.useRealTimers();
  const g = globalThis as Record<symbol, unknown>;
  delete g[Symbol.for("gearflow.convexAuthWarm.started")];
  delete g[Symbol.for("gearflow.convexFetch.pool")];
  server.closeAllConnections();
  server.close();
});

describe("keepConvexAuthWarm", () => {
  it("runs one authenticated query per interval, with the current token", async () => {
    let token = "first";
    keepConvexAuthWarm(url, async () => token);
    expect(queries).toHaveLength(0);

    vi.advanceTimersByTime(CONVEX_WARM_INTERVAL_MS);
    await vi.waitFor(() => expect(queries).toHaveLength(1));
    expect(queries[0]).toEqual({ path: "systemFlags:getFlags", auth: "Bearer first" });

    token = "second";
    vi.advanceTimersByTime(CONVEX_WARM_INTERVAL_MS);
    await vi.waitFor(() => expect(queries).toHaveLength(2));
    expect(queries[1].auth).toBe("Bearer second");
  });

  it("starts once per process", async () => {
    keepConvexAuthWarm(url, async () => "t");
    keepConvexAuthWarm(url, async () => "t");
    vi.advanceTimersByTime(CONVEX_WARM_INTERVAL_MS);
    await vi.waitFor(() => expect(queries.length).toBeGreaterThan(0));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(queries).toHaveLength(1);
  });

  it("keeps going after a failure", async () => {
    keepConvexAuthWarm(url, async () => "t");
    status = 500;
    vi.advanceTimersByTime(CONVEX_WARM_INTERVAL_MS);
    await vi.waitFor(() => expect(queries).toHaveLength(1));
    status = 200;
    vi.advanceTimersByTime(CONVEX_WARM_INTERVAL_MS);
    await vi.waitFor(() => expect(queries).toHaveLength(2));
  });
});
