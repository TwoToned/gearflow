import { describe, it, expect } from "vitest";
import { dbRegionFromUrl } from "./db-region";

describe("dbRegionFromUrl", () => {
  it("reads Neon's region from the host (pooler or direct)", () => {
    expect(dbRegionFromUrl("postgresql://u:p@ep-bold-1-pooler.ap-southeast-2.aws.neon.tech/db?sslmode=require")).toEqual({
      provider: "neon",
      region: "ap-southeast-2",
      sydney: true,
    });
    expect(dbRegionFromUrl("postgresql://u:p@ep-bold-1.us-east-2.aws.neon.tech/db")).toMatchObject({ region: "us-east-2", sydney: false });
  });

  it("reads DigitalOcean managed Postgres and Supabase pooler regions", () => {
    expect(dbRegionFromUrl("postgresql://u:p@db-postgresql-syd1-12345-do-user-1-0.b.db.ondigitalocean.com:25060/d")).toEqual({
      provider: "digitalocean",
      region: "syd1",
      sydney: true,
    });
    expect(dbRegionFromUrl("postgresql://u:p@db-postgresql-nyc3-999-do-user-1-0.b.db.ondigitalocean.com/d")).toMatchObject({ region: "nyc3", sydney: false });
    expect(dbRegionFromUrl("postgresql://u:p@aws-0-ap-southeast-2.pooler.supabase.com:6543/postgres")).toMatchObject({
      provider: "supabase",
      region: "ap-southeast-2",
      sydney: true,
    });
  });

  it("treats localhost and a docker service name as local", () => {
    expect(dbRegionFromUrl("postgresql://dummy:dummy@localhost:5432/dummy")).toMatchObject({ provider: "local", sydney: true });
    expect(dbRegionFromUrl("postgresql://u:p@postgres:5432/gearflow")).toMatchObject({ provider: "local" });
  });

  it("never guesses: an IP, a junk URL or nothing is unknown", () => {
    expect(dbRegionFromUrl("postgresql://u:p@10.0.0.5:5432/d")).toEqual({ provider: "unknown", region: "unknown", sydney: null });
    expect(dbRegionFromUrl("not a url")).toMatchObject({ provider: "unknown" });
    expect(dbRegionFromUrl(undefined)).toMatchObject({ provider: "unknown" });
  });

  it("returns only labels, never credentials or the host", () => {
    const out = JSON.stringify(dbRegionFromUrl("postgresql://secretuser:secretpw@ep-x.ap-southeast-2.aws.neon.tech/secretdb"));
    expect(out).not.toMatch(/secret|ep-x/);
  });
});
