/**
 * The test & tag label (89 × 36 mm, the one size confirmed in the repo) as a
 * `LabelSpec`, laid out like `LabelTemplate`: the tag id and a QR of it on the
 * left, result and dates on the right.
 */
import { formatDate } from "@/lib/formatters";
import type { LabelSpec } from "./zpl";

export interface TestTagLabelData {
  testTagId: string;
  result: "PASS" | "FAIL";
  testDate: number;
  nextDueDate: number;
  testerName: string;
}

const TEST_TAG_LABEL_MM = { widthMm: 89, heightMm: 36 } as const;

export function testTagLabelSpec(l: TestTagLabelData): LabelSpec {
  return {
    ...TEST_TAG_LABEL_MM,
    elements: [
      { kind: "qr", xMm: 3, yMm: 3, value: l.testTagId, moduleMm: 0.5 },
      { kind: "text", xMm: 3, yMm: 29, heightMm: 3, text: l.testTagId, maxWidthMm: 26 },
      { kind: "text", xMm: 33, yMm: 3, heightMm: 4, text: l.testTagId, bold: true, maxWidthMm: 53 },
      { kind: "text", xMm: 33, yMm: 9, heightMm: 5, text: l.result, bold: true },
      { kind: "text", xMm: 33, yMm: 17, heightMm: 3, text: `Tested: ${formatDate(new Date(l.testDate))}`, maxWidthMm: 53 },
      { kind: "text", xMm: 33, yMm: 22, heightMm: 3, text: `Next due: ${formatDate(new Date(l.nextDueDate))}`, maxWidthMm: 53 },
      { kind: "text", xMm: 33, yMm: 27, heightMm: 3, text: `By: ${l.testerName}`, maxWidthMm: 53 },
    ],
  };
}
