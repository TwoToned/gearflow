import { describe, test, expect } from "vitest";
import { productEventName, toPostHogEvent, RULES, GENERIC_EVENT, type ExportableAuditRow } from "./productEvents";

const row = (over: Partial<ExportableAuditRow> = {}): ExportableAuditRow => ({
  id: "audit_1",
  organizationId: "org_1",
  action: "UPDATE",
  entityType: "asset",
  entityId: "asset_1",
  entityName: "LX-04",
  userId: "user_1",
  summary: "Edited",
  _creationTime: Date.UTC(2026, 11, 14),
  ...over,
});

describe("productEventName", () => {
  test("names the job, money and warehouse events", () => {
    expect(productEventName("project", "CREATE")).toBe("job_created");
    expect(productEventName("project", "STATUS_CHANGE")).toBe("job_status_changed");
    expect(productEventName("quote", "QUOTE_SENT")).toBe("quote_sent");
    expect(productEventName("invoice", "INVOICE_ISSUED")).toBe("invoice_issued");
    expect(productEventName("payment", "CREATE")).toBe("payment_recorded");
    expect(productEventName("asset", "CHECK_OUT")).toBe("gear_deployed");
    expect(productEventName("kit", "CHECK_IN")).toBe("gear_returned");
  });

  test("a generic action on another entity is not mistaken for a named event", () => {
    expect(productEventName("client", "CREATE")).toBe(GENERIC_EVENT);
    expect(productEventName("crew_assignment", "STATUS_CHANGE")).toBe(GENERIC_EVENT);
  });

  test("every rule names a distinct (entityType, action)", () => {
    const keys = RULES.map((r) => `${r.entityType ?? "*"}|${r.action}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("toPostHogEvent", () => {
  test("files the event under the acting user and their org, at the write's time", () => {
    const e = toPostHogEvent(row({ createdAt: Date.UTC(2026, 11, 14, 3) }));
    expect(e.distinct_id).toBe("user_1");
    expect(e.timestamp).toBe("2026-12-14T03:00:00.000Z");
    expect(e.properties).toMatchObject({ $groups: { organization: "org_1" }, entity_type: "asset", actor: "user" });
  });

  test("a job status change carries from/to; an agent write is marked", () => {
    const e = toPostHogEvent(
      row({
        entityType: "project",
        action: "STATUS_CHANGE",
        details: { changes: [{ field: "status", from: "QUOTED", to: "CONFIRMED" }] },
        metadata: { actorType: "apiKey", apiKeyId: "k1" },
        projectId: "p1",
      }),
    );
    expect(e.event).toBe("job_status_changed");
    expect(e.properties).toMatchObject({ from_status: "QUOTED", to_status: "CONFIRMED", actor: "agent", project_id: "p1" });
  });

  test("a row with no user goes to the `server` person; a long summary is cut", () => {
    const e = toPostHogEvent(row({ userId: undefined, summary: "x".repeat(900) }));
    expect(e.distinct_id).toBe("server");
    expect(String(e.properties.summary)).toHaveLength(500);
  });
});
