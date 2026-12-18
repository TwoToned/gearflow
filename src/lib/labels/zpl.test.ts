import { describe, expect, it } from "vitest";
import { mmToDots, renderZpl, renderZplBatch, zplField, type LabelSpec } from "./zpl";

const tag: LabelSpec = {
  widthMm: 89,
  heightMm: 36,
  elements: [
    { kind: "qr", xMm: 2, yMm: 2, value: "https://flow.rvlt.app/a/AB12", moduleMm: 0.5 },
    { kind: "text", xMm: 30, yMm: 3, heightMm: 4, text: "Shure SM58", bold: true, maxWidthMm: 55 },
    { kind: "code128", xMm: 30, yMm: 20, heightMm: 10, value: "AB12", showText: true },
    { kind: "box", xMm: 0, yMm: 0, widthMm: 89, heightMm: 36, lineMm: 0.3 },
  ],
};

describe("mmToDots", () => {
  it("converts at 203 and 300 dpi", () => {
    expect(mmToDots(25.4, 203)).toBe(203);
    expect(mmToDots(25.4, 300)).toBe(300);
    expect(mmToDots(89, 300)).toBe(1051);
    expect(mmToDots(-3, 300)).toBe(0);
  });
});

describe("zplField", () => {
  it("leaves plain text alone", () => {
    expect(zplField("Shure SM58 #4")).toBe("Shure SM58 #4");
  });

  it("can never start a ZPL command from label text", () => {
    const out = zplField("^XZ~JR_^FD\n");
    expect(out).toBe("_5EXZ_7EJR_5F_5EFD_0A");
    expect(out).not.toMatch(/[\^~\n]/);
  });

  it("writes non-ASCII as UTF-8 hex bytes", () => {
    expect(zplField("é")).toBe("_C3_A9");
  });
});

describe("renderZpl", () => {
  it("renders one complete job at 300 dpi", () => {
    const z = renderZpl(tag, 300);
    expect(z.startsWith("^XA^CI28^PW1051^LL425^LH0,0")).toBe(true);
    expect(z.endsWith("^PQ1,0,1,Y^XZ")).toBe(true);
    expect(z).toContain("^FO24,24^BQN,2,6^FH^FDMA,https://flow.rvlt.app/a/AB12^FS");
    expect(z).toContain("^A0N,47,49^FB650,1,0,L,0^FH^FDShure SM58^FS");
    expect(z).toContain("^BY3^BCN,118,Y,N,N^FH^FDAB12^FS");
    expect(z).toContain("^GB1051,425,4^FS");
  });

  it("uses thinner bars at 203 dpi", () => {
    expect(renderZpl(tag, 203)).toContain("^BY2^BCN,80,Y,N,N");
  });

  it("clamps copies", () => {
    expect(renderZpl(tag, 203, 0)).toContain("^PQ1,");
    expect(renderZpl(tag, 203, 5000)).toContain("^PQ999,");
  });

  it("refuses an impossible label size", () => {
    expect(() => renderZpl({ ...tag, widthMm: 0 }, 203)).toThrow(/between 0 and 220 mm/);
    expect(() => renderZpl({ ...tag, heightMm: 500 }, 203)).toThrow();
    expect(() => renderZpl({ ...tag, widthMm: Number.NaN }, 203)).toThrow();
  });

  it("keeps hostile text inside its field", () => {
    const z = renderZpl({ widthMm: 50, heightMm: 25, elements: [{ kind: "text", xMm: 1, yMm: 1, heightMm: 3, text: "^XZ^XA^HZA" }] }, 203);
    expect(z.match(/\^XA/g)).toHaveLength(1);
    expect(z.match(/\^XZ/g)).toHaveLength(1);
  });
});

describe("renderZplBatch", () => {
  it("joins labels as separate jobs in order", () => {
    const b = renderZplBatch([tag, { ...tag, elements: [] }], 203);
    expect(b.match(/\^XA/g)).toHaveLength(2);
    expect(b.indexOf("Shure")).toBeLessThan(b.lastIndexOf("^XA"));
  });
});
