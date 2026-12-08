import { describe, expect, it } from "vitest";
import {
  flaggedAssetEmail,
  overdueMaintenanceEmail,
  overdueReturnEmail,
  pendingInvitationEmail,
  pendingOffersEmail,
  pendingTimesheetsEmail,
  quoteExpiringEmail,
  upcomingProjectEmail,
} from "@/lib/notification-emails";

const XSS_PAYLOAD = `'<img src=x onerror=alert(1)>'`;
const ESCAPED_PAYLOAD = "&#39;&lt;img src=x onerror=alert(1)&gt;&#39;";

const base = {
  recipientName: XSS_PAYLOAD,
  orgName: XSS_PAYLOAD,
  appBaseUrl: "https://app.example.com",
  href: "/x",
  notificationKey: "k",
};

describe("notification emails — XSS hardening (POLICY.md R-8.11.3)", () => {
  it("escapes recipientName, orgName, title, description in overdueMaintenanceEmail", () => {
    const email = overdueMaintenanceEmail({
      ...base,
      title: XSS_PAYLOAD,
      description: XSS_PAYLOAD,
      scheduledDate: null,
    });
    expect(email.html).not.toContain(XSS_PAYLOAD);
    expect(email.html).toContain(ESCAPED_PAYLOAD);
  });

  it("escapes recipientName, orgName, projectNumber, projectName in overdueReturnEmail", () => {
    const email = overdueReturnEmail({
      ...base,
      projectNumber: XSS_PAYLOAD,
      projectName: XSS_PAYLOAD,
      rentalEndDate: null,
      itemsDeployed: 1,
    });
    expect(email.html).not.toContain(XSS_PAYLOAD);
    expect(email.html).toContain(ESCAPED_PAYLOAD);
  });

  it("escapes recipientName, orgName, projectNumber, projectName in upcomingProjectEmail", () => {
    const email = upcomingProjectEmail({
      ...base,
      projectNumber: XSS_PAYLOAD,
      projectName: XSS_PAYLOAD,
      rentalStartDate: null,
    });
    expect(email.html).not.toContain(XSS_PAYLOAD);
    expect(email.html).toContain(ESCAPED_PAYLOAD);
  });

  it("escapes invitingOrgName and role in pendingInvitationEmail", () => {
    const email = pendingInvitationEmail({
      ...base,
      invitingOrgName: XSS_PAYLOAD,
      role: XSS_PAYLOAD,
    });
    expect(email.html).not.toContain(XSS_PAYLOAD);
    expect(email.html).toContain(ESCAPED_PAYLOAD);
  });

  it("escapes recipientName and orgName in pendingOffersEmail", () => {
    const email = pendingOffersEmail({ ...base, count: 3 });
    expect(email.html).not.toContain(XSS_PAYLOAD);
    expect(email.html).toContain(ESCAPED_PAYLOAD);
  });

  it("escapes recipientName and orgName in pendingTimesheetsEmail", () => {
    const email = pendingTimesheetsEmail({ ...base, count: 2 });
    expect(email.html).not.toContain(XSS_PAYLOAD);
    expect(email.html).toContain(ESCAPED_PAYLOAD);
  });

  it("escapes assetLabel, reason, projectNumber, projectName in flaggedAssetEmail", () => {
    const email = flaggedAssetEmail({
      ...base,
      assetLabel: XSS_PAYLOAD,
      reason: XSS_PAYLOAD,
      projectNumber: XSS_PAYLOAD,
      projectName: XSS_PAYLOAD,
    });
    expect(email.html).not.toContain(XSS_PAYLOAD);
    expect(email.html).toContain(ESCAPED_PAYLOAD);
  });
});

describe("quoteExpiringEmail — status words", () => {
  const quote = { ...base, projectNumber: "261201", clientName: null, version: 2, total: null };
  it("a quote on its last day expires today, it has not expired", () => {
    const email = quoteExpiringEmail({ ...quote, daysLeft: 0, expired: false });
    expect(email.subject).toContain("Expiring soon");
    expect(email.html).toContain("expires today");
    expect(email.html).not.toContain("0 more day");
  });
  it("counts the days left otherwise", () => {
    expect(quoteExpiringEmail({ ...quote, daysLeft: 1, expired: false }).html).toContain("is valid for 1 more day,");
    expect(quoteExpiringEmail({ ...quote, daysLeft: 3, expired: false }).html).toContain("is valid for 3 more days");
  });
  it("an expired quote says expired", () => {
    const email = quoteExpiringEmail({ ...quote, daysLeft: -2, expired: true });
    expect(email.subject).toContain("Expired");
    expect(email.html).toContain("expired 2 days ago");
  });
});
