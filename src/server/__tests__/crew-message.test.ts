import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * BK-P: `sendCrewMessage` (crew record `Message <name>…`). Gated on crew:update, mails CREW MEMBERS of the caller's
 * org through the same sender the offers use, reports (never throws) a member that is another org's or has no
 * email, caps its batch, and dedupes a retry through the `messageId` in its idempotency key.
 */
const members = vi.hoisted(() => new Map<string, Record<string, unknown>>());
const mailed = vi.hoisted(() => [] as { idempotencyKey: string; to: string; subject: string; html: string }[]);
const perm = vi.hoisted(() => ({ calls: [] as string[], deny: false }));

vi.mock("@/lib/org-context", () => ({
  requirePermission: vi.fn(async (r: string, a: string) => {
    perm.calls.push(`${r}:${a}`);
    if (perm.deny) throw new Error("Forbidden");
    return { organizationId: "org1", userId: "u1", userName: "Alice" };
  }),
}));
vi.mock("@/lib/prisma", () => ({ prisma: { organization: { findUnique: vi.fn(async () => ({ name: "RVLT" })) } } }));
vi.mock("@/lib/activity-log", () => ({ logActivity: vi.fn(async () => undefined) }));
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn() }));
vi.mock("@/lib/email-side-effect", () => ({ deliverSideEffectEmail: vi.fn(async (m: (typeof mailed)[number]) => { mailed.push(m); }) }));
vi.mock("@/env", () => ({ env: { NEXT_PUBLIC_APP_URL: "https://flow.test" } }));
vi.mock("@/lib/convex-client", () => ({ getConvexClient: vi.fn(async () => ({})) }));
vi.mock("@/lib/crew-read", () => ({ getCrewMemberById: vi.fn(async (id: string) => members.get(id) ?? null), getCrewRoleMap: vi.fn(async () => new Map()) }));
vi.mock("@/lib/crew-scheduling-read", () => ({ getAssignmentById: vi.fn(), getAssignmentsByProject: vi.fn(async () => []) }));
vi.mock("@/lib/projects-read", () => ({ getProjectByIdMapped: vi.fn(async () => null) }));
vi.mock("@/lib/locations-read", () => ({ getLocationById: vi.fn(async () => null) }));

import { sendCrewMessage } from "../crew-communication";

const member = (id: string, over: Record<string, unknown> = {}) =>
  members.set(id, { id, organizationId: "org1", firstName: "Sam", lastName: "Lee", email: `${id}@x.com`, ...over });

beforeEach(() => {
  members.clear();
  mailed.length = 0;
  perm.calls.length = 0;
  perm.deny = false;
});

describe("sendCrewMessage", () => {
  it("gates on crew:update and mails each crew member once, keyed by the message id", async () => {
    member("c1");
    member("c2");
    const res = await sendCrewMessage({ crewMemberIds: ["c1", "c2", "c1"], message: "  Bring gloves  ", messageId: "m1" });
    expect(perm.calls).toEqual(["crew:update"]);
    expect(res).toMatchObject({ sent: 2, total: 2, errors: [] });
    expect(mailed.map((m) => m.idempotencyKey)).toEqual(["crew-message:c1:m1", "crew-message:c2:m1"]);
    expect(mailed[0].to).toBe("c1@x.com");
    expect(mailed[0].html).toContain("Bring gloves");
  });

  it("escapes the message and never mails a member of another org or without an email", async () => {
    member("c1");
    member("theirs", { organizationId: "org2" });
    member("noemail", { email: null });
    const res = await sendCrewMessage({ crewMemberIds: ["c1", "theirs", "noemail", "ghost"], message: "<script>x</script>", messageId: "m2" });
    expect(res.sent).toBe(1);
    expect(res.errors).toEqual(["Crew member not found", "Sam Lee has no email address", "Crew member not found"]);
    expect(mailed).toHaveLength(1);
    expect(mailed[0].html).not.toContain("<script>");
  });

  it("refuses an empty message, an empty list and a batch over the cap, and a caller without crew:update", async () => {
    member("c1");
    await expect(sendCrewMessage({ crewMemberIds: ["c1"], message: "   ", messageId: "m" })).rejects.toThrow();
    await expect(sendCrewMessage({ crewMemberIds: [], message: "hi", messageId: "m" })).rejects.toThrow();
    await expect(sendCrewMessage({ crewMemberIds: Array.from({ length: 101 }, (_, i) => `c${i}`), message: "hi", messageId: "m" })).rejects.toThrow();
    perm.deny = true;
    await expect(sendCrewMessage({ crewMemberIds: ["c1"], message: "hi", messageId: "m" })).rejects.toThrow(/Forbidden/);
    expect(mailed).toHaveLength(0);
  });
});
