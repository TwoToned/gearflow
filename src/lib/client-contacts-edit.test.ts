import { describe, expect, it } from "vitest";

import { diffContacts, isBlankContact, type ContactRow } from "./client-contacts-edit";

const row = (id: string, o: Partial<ContactRow> = {}): ContactRow => ({ id, name: "", role: "", email: "", phone: "", ...o });
const PAT = row("p1", { name: "Pat", email: "pat@x.com" });
const SAM = row("p2", { name: "Sam", role: "PM" });

describe("diffContacts", () => {
  it("is null when nothing changed, and a blank added row is not a contact", () => {
    expect(diffContacts([PAT, SAM], [PAT, SAM], "p1", "p1")).toBeNull();
    expect(isBlankContact(row("n", { name: "  " }))).toBe(true);
    expect(diffContacts([PAT], [PAT, row("n")], "p1", "p1")).toBeNull();
  });

  it("adds, sets, clears and removes, trimming what it sends", () => {
    const d = diffContacts([PAT, SAM], [{ ...PAT, email: "" }, row("n1", { name: " Kim ", phone: "0400" })], "p1", "p1");
    expect(d).toEqual({
      add: [{ id: "n1", name: "Kim", phone: "0400" }],
      update: [{ contactId: "p1", set: {}, clear: ["email"] }],
      remove: ["p2"],
    });
  });

  it("names the primary only when it moved to a contact that is kept", () => {
    expect(diffContacts([PAT, SAM], [PAT, SAM], "p1", "p2")).toEqual({ add: [], update: [], remove: [], primaryId: "p2" });
    expect(diffContacts([PAT, SAM], [PAT], "p2", "p2")?.primaryId).toBeUndefined();
  });
});
