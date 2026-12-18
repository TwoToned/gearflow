/**
 * One label definition → ZPL for Zebra and ZPL-compatible printers
 * (FEATUREDOCS/86, "Direct label printing"; spec "One template, two outputs").
 *
 * Sizes and positions are in millimetres and converted to printer dots here, so
 * the same definition can later drive the HTML sheets too. Text and Code 128 use
 * native ZPL commands; QR uses ^BQ. Micro QR needs a bitmap (^GFA) and is not
 * supported yet.
 */

export type LabelDpi = 203 | 300;

interface Placed {
  xMm: number;
  yMm: number;
}

type LabelElement =
  | (Placed & { kind: "text"; text: string; heightMm: number; bold?: boolean; maxWidthMm?: number })
  | (Placed & { kind: "code128"; value: string; heightMm: number; showText?: boolean })
  | (Placed & { kind: "qr"; value: string; moduleMm: number })
  | (Placed & { kind: "box"; widthMm: number; heightMm: number; lineMm: number });

export interface LabelSpec {
  widthMm: number;
  heightMm: number;
  elements: readonly LabelElement[];
}

const MM_PER_INCH = 25.4;
/** Largest label a ZD421 takes is 104 mm wide; keep a little room for other printers. */
const MAX_LABEL_MM = 220;

export function mmToDots(mm: number, dpi: LabelDpi): number {
  return Math.max(0, Math.round((mm / MM_PER_INCH) * dpi));
}

/**
 * Field data goes through ^FH, so `^`, `~` and `_` (and any control character)
 * are written as `_xx` hex and can never start a ZPL command inside a label.
 */
export function zplField(text: string): string {
  let out = "";
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (ch === "^" || ch === "~" || ch === "_" || code < 0x20 || code === 0x7f) {
      out += `_${code.toString(16).padStart(2, "0").toUpperCase()}`;
    } else if (code > 0x7e) {
      // ^CI28 makes the field UTF-8; write each byte as hex so nothing is lost in transit.
      for (const b of new TextEncoder().encode(ch)) out += `_${b.toString(16).padStart(2, "0").toUpperCase()}`;
    } else {
      out += ch;
    }
  }
  return out;
}

function at(e: Placed, dpi: LabelDpi): string {
  return `^FO${mmToDots(e.xMm, dpi)},${mmToDots(e.yMm, dpi)}`;
}

function textCmd(e: Extract<LabelElement, { kind: "text" }>, dpi: LabelDpi): string {
  const h = Math.max(10, mmToDots(e.heightMm, dpi));
  const font = `^A0N,${h},${e.bold ? Math.round(h * 1.05) : h}`;
  // ^FB wraps to one line of the given width and truncates instead of running off the label.
  const block = e.maxWidthMm ? `^FB${mmToDots(e.maxWidthMm, dpi)},1,0,L,0` : "";
  return `${at(e, dpi)}${font}${block}^FH^FD${zplField(e.text)}^FS`;
}

function code128Cmd(e: Extract<LabelElement, { kind: "code128" }>, dpi: LabelDpi): string {
  const bar = dpi === 300 ? 3 : 2;
  return `${at(e, dpi)}^BY${bar}^BCN,${mmToDots(e.heightMm, dpi)},${e.showText ? "Y" : "N"},N,N^FH^FD${zplField(e.value)}^FS`;
}

function qrCmd(e: Extract<LabelElement, { kind: "qr" }>, dpi: LabelDpi): string {
  const mag = Math.min(10, Math.max(1, mmToDots(e.moduleMm, dpi)));
  // Error correction M, automatic input mode ("MA,").
  return `${at(e, dpi)}^BQN,2,${mag}^FH^FDMA,${zplField(e.value)}^FS`;
}

function boxCmd(e: Extract<LabelElement, { kind: "box" }>, dpi: LabelDpi): string {
  const t = Math.max(1, mmToDots(e.lineMm, dpi));
  return `${at(e, dpi)}^GB${mmToDots(e.widthMm, dpi)},${mmToDots(e.heightMm, dpi)},${t}^FS`;
}

function elementCmd(e: LabelElement, dpi: LabelDpi): string {
  switch (e.kind) {
    case "text":
      return textCmd(e, dpi);
    case "code128":
      return code128Cmd(e, dpi);
    case "qr":
      return qrCmd(e, dpi);
    case "box":
      return boxCmd(e, dpi);
  }
}

function assertSize(spec: LabelSpec) {
  const ok = (n: number) => Number.isFinite(n) && n > 0 && n <= MAX_LABEL_MM;
  if (!ok(spec.widthMm) || !ok(spec.heightMm)) throw new Error("Label size must be between 0 and 220 mm.");
}

/** One label as a complete ZPL job (^XA … ^XZ), `copies` times. */
export function renderZpl(spec: LabelSpec, dpi: LabelDpi, copies = 1): string {
  assertSize(spec);
  const n = Math.min(999, Math.max(1, Math.floor(copies)));
  const head = `^XA^CI28^PW${mmToDots(spec.widthMm, dpi)}^LL${mmToDots(spec.heightMm, dpi)}^LH0,0`;
  const body = spec.elements.map((e) => elementCmd(e, dpi)).join("");
  return `${head}${body}^PQ${n},0,1,Y^XZ`;
}

/** Several labels as one job, in order. */
export function renderZplBatch(labels: readonly LabelSpec[], dpi: LabelDpi): string {
  return labels.map((l) => renderZpl(l, dpi)).join("\n");
}
