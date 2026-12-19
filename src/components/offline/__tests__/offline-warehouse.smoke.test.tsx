// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { OfflineJob, OfflineJobIndex } from "@/lib/offline/jobs";

const job: OfflineJob = {
  id: "p1", name: "Hamlet", projectNumber: "2341", status: "CONFIRMED", clientName: "State Theatre", start: null, end: null,
  liveVersionId: "v1", syncedAt: Date.now(),
  lines: [
    { id: "l1", name: "SM58", quantity: 2, status: "PENDING", prepStatus: "PACKED", isKitChild: false, parentLineItemId: null, kitId: null, tag: null,
      units: [{ tag: "MIC-001", status: "PENDING", prepStatus: "PACKED" }] },
  ],
};
const index: OfflineJobIndex = { jobs: [{ id: "p1", name: "Hamlet", projectNumber: "2341", status: "CONFIRMED", clientName: "State Theatre", start: null, end: null, stage: null }], syncedAt: Date.now() };

const vaultState = { exists: true, locked: false };
vi.mock("@/lib/offline/vault", () => ({
  OfflineVault: {
    openExisting: async () =>
      vaultState.exists
        ? {
            scope: "u1:o1",
            locked: () => vaultState.locked,
            read: async (name: string) => (name === "jobs" ? index : name === "job:p1" ? job : null),
          }
        : null,
  },
}));

import { OfflineWarehouse, warehouseRoute } from "../offline-warehouse";

function at(path: string) {
  window.history.replaceState(null, "", path);
}

function renderPage() {
  return render(<OfflineWarehouse fallback={<p>No signal</p>} lockedNote={<p>Locked</p>} />);
}

beforeEach(() => {
  vaultState.exists = true;
  vaultState.locked = false;
  window.localStorage.clear();
});
afterEach(cleanup);

describe("offline warehouse", () => {
  it("reads warehouse routes", () => {
    expect(warehouseRoute("/warehouse")).toEqual({ jobId: null });
    expect(warehouseRoute("/warehouse/p1")).toEqual({ jobId: "p1" });
    expect(warehouseRoute("/warehouse/returns")).toEqual({ jobId: null });
    expect(warehouseRoute("/projects/p1")).toBeNull();
  });

  it("shows the no-signal screen off the warehouse", async () => {
    at("/projects/p1");
    renderPage();
    expect(await screen.findByText("No signal")).toBeTruthy();
  });

  it("shows the no-signal screen with no device copy, and the lock note when locked", async () => {
    at("/warehouse");
    vaultState.exists = false;
    renderPage();
    expect(await screen.findByText("No signal")).toBeTruthy();
    cleanup();
    vaultState.exists = true;
    vaultState.locked = true;
    renderPage();
    expect(await screen.findByText("Locked")).toBeTruthy();
  });

  it("lists the kept jobs and opens one", async () => {
    at("/warehouse");
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: /#2341 Hamlet/ }));
    expect(await screen.findByRole("heading", { name: "#2341 Hamlet" })).toBeTruthy();
    expect(window.location.pathname).toBe("/warehouse/p1");
  });

  it("saves a scan on the device for the job page to send, and refuses a tag not on the job", async () => {
    at("/warehouse/p1");
    renderPage();
    const box = await screen.findByLabelText("Barcode");
    await userEvent.type(box, "NOPE{Enter}");
    expect(await screen.findByText("NOPE isn’t on this job.".replace("’", "'"))).toBeTruthy();
    await userEvent.type(box, "MIC-001{Enter}");
    expect(await screen.findByText(/MIC-001: saved on this device/)).toBeTruthy();
    expect(screen.getByText("1 waiting to send")).toBeTruthy();
    const keys = Object.keys(window.localStorage).filter((k) => k.startsWith("flow.scan.v1:"));
    expect(keys).toHaveLength(1);
    const saved = JSON.parse(window.localStorage.getItem(keys[0])!);
    expect(saved).toMatchObject({ orgId: "o1", userId: "u1", projectId: "p1", expectedVersionId: "v1", operation: "deploy", raw: "MIC-001", state: "pending" });
  });

  it("saves a check-in with its condition", async () => {
    at("/warehouse/p1");
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Check in" }));
    await userEvent.selectOptions(screen.getByLabelText("Condition"), "DAMAGED");
    await userEvent.type(screen.getByLabelText("Barcode"), "MIC-001{Enter}");
    await waitFor(() => expect(Object.keys(window.localStorage).some((k) => k.startsWith("flow.scan.v1:"))).toBe(true));
    const key = Object.keys(window.localStorage).find((k) => k.startsWith("flow.scan.v1:"))!;
    expect(JSON.parse(window.localStorage.getItem(key)!)).toMatchObject({ operation: "return", condition: "DAMAGED" });
  });
});
