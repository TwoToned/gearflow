import { describe, expect, it } from "vitest";

import { assetNowWords } from "@/lib/asset-now";
import type { Whereabouts } from "@/lib/asset-whereabouts";

const label = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();
const job = { projectId: "p1", name: "Active End Of Year Concert", number: "260701", lineItemId: "li1" };
const words = (w: Whereabouts, lateDays = 0, dueBack: string | null = null) => assetNowWords(w, { lateDays, dueBack, statusLabel: label });

describe("assetNowWords — the asset Now card's one sentence", () => {
  it("out on a job: names the job, the number and the due-back day", () => {
    const n = words({ kind: "deployed", job, home: "Hurstville" }, 0, "12 Dec 2026");
    expect(n.headline).toBe("Out on Active End Of Year Concert");
    expect(n.late).toBeNull();
    expect(n.detail).toEqual(["260701", "due back 12 Dec 2026"]);
    expect(n.job).toEqual({ projectId: "p1", name: "Active End Of Year Concert" });
  });

  it("out and late: the lateness is its own word, and the day reads as `was due`", () => {
    const n = words({ kind: "deployed", job, home: null }, 6, "5 Dec 2026");
    expect(n.late).toBe("6 days overdue");
    expect(n.detail).toEqual(["260701", "was due 5 Dec 2026"]);
    expect(words({ kind: "deployed", job, home: null }, 1, "10 Dec 2026").late).toBe("1 day overdue");
  });

  it("in the building, in maintenance and sold never repeat the header's place", () => {
    expect(words({ kind: "available", home: "Warehouse A" })).toMatchObject({ headline: "In the building", detail: [], job: null });
    expect(words({ kind: "maintenance", home: "Warehouse A" })).toMatchObject({ headline: "In maintenance", detail: [] });
    expect(words({ kind: "sold", job })).toMatchObject({ headline: "Sold on Active End Of Year Concert", tone: "muted", detail: ["260701"] });
  });

  it("a missing unit reads red, a retired one muted", () => {
    expect(words({ kind: "status", status: "LOST", home: null })).toMatchObject({ headline: "Missing", tone: "out" });
    expect(words({ kind: "status", status: "RETIRED", home: null })).toMatchObject({ headline: "Retired", tone: "muted" });
  });
});
