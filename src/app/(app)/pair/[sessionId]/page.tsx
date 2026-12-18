import type { Metadata } from "next";
import { PairPhoneScreen } from "@/components/scanner/pair-phone-screen";

export const metadata: Metadata = { title: "Scan for the laptop" };

/**
 * Phone as scanner (FEATUREDOCS/85): the page a laptop's pairing QR opens. Signed in only (not a public route). The
 * one-time secret is in the URL fragment, which never reaches this server; the client screen reads and strips it.
 */
export default async function PairPage({ params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = await params;
  return <PairPhoneScreen sessionId={sessionId} />;
}
