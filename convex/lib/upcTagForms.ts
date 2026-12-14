/**
 * The other spellings of ONE retail product code, so a scan matches a tag stored in either form.
 *
 * The camera decoder (ZXing-C++) hands UPC-A back as its 13-digit GTIN (`036000291452` →
 * `0036000291452`) and UPC-E expanded to that GTIN too (`01234565` → `0012345000065`); a hand
 * scanner usually sends the 12-digit UPC-A, and an operator may have typed any of the three.
 * They name the same symbol, so a scan lookup tries the exact value first and then these.
 *
 * Pure (no Convex imports): `src/` uses it for client-side tag matching too. An alternate form is
 * produced only for a value whose GS1 check digit is valid, so an arbitrary numeric asset tag
 * never grows lookalikes.
 */

const DIGITS = /^\d+$/;

/** GS1 mod-10 check: weights 3,1,3,… from the digit left of the check digit. */
function checkDigitOk(code: string): boolean {
  let sum = 0;
  for (let i = code.length - 2, w = 3; i >= 0; i--, w = w === 3 ? 1 : 3) sum += Number(code[i]) * w;
  return (10 - (sum % 10)) % 10 === Number(code[code.length - 1]);
}

/** UPC-E (8 digits, number system 0/1) → UPC-A (12 digits), or null. */
function expandUpcE(e: string): string | null {
  if (e.length !== 8 || (e[0] !== "0" && e[0] !== "1")) return null;
  const [d1, d2, d3, d4, d5, d6] = e.slice(1, 7);
  let body: string;
  if (d6 <= "2") body = `${d1}${d2}${d6}0000${d3}${d4}${d5}`;
  else if (d6 === "3") body = `${d1}${d2}${d3}00000${d4}${d5}`;
  else if (d6 === "4") body = `${d1}${d2}${d3}${d4}00000${d5}`;
  else body = `${d1}${d2}${d3}${d4}${d5}0000${d6}`;
  return `${e[0]}${body}${e[7]}`;
}

/** UPC-A (12 digits) → its UPC-E (8 digits) when it is zero-suppressible, else null. */
function compressUpcA(a: string): string | null {
  if (a[0] !== "0" && a[0] !== "1") return null;
  const m = a.slice(1, 6);
  const p = a.slice(6, 11);
  const candidates = [
    `${m[0]}${m[1]}${p[2]}${p[3]}${p[4]}${m[2]}`,
    `${m[0]}${m[1]}${m[2]}${p[3]}${p[4]}3`,
    `${m[0]}${m[1]}${m[2]}${m[3]}${p[4]}4`,
    `${m[0]}${m[1]}${m[2]}${m[3]}${m[4]}${p[4]}`,
  ];
  for (const c of candidates) {
    const e = `${a[0]}${c}${a[11]}`;
    if (expandUpcE(e) === a) return e;
  }
  return null;
}

/** The UPC-A a value names (from its 8-, 12- or 13-digit form), or null if it is not a UPC. */
function upcAOf(tag: string): string | null {
  if (!DIGITS.test(tag)) return null;
  if (tag.length === 12) return checkDigitOk(tag) ? tag : null;
  if (tag.length === 13) return tag[0] === "0" && checkDigitOk(tag) ? tag.slice(1) : null;
  if (tag.length === 8) {
    // A UPC-E carries the check digit of the UPC-A it expands to, not one of its own.
    const a = expandUpcE(tag);
    return a && checkDigitOk(a) ? a : null;
  }
  return null;
}

/** Every form to try for a scanned value: the value itself FIRST, then its other UPC spellings. */
export function scanTagForms(tag: string): string[] {
  const a = upcAOf(tag);
  if (!a) return [tag];
  const forms = [tag, a, `0${a}`];
  const e = compressUpcA(a);
  if (e) forms.push(e);
  return [...new Set(forms)];
}

/** Whether a scanned value and a stored tag name the same thing (exact, or the same UPC). */
export function sameScanTag(scanned: string, stored: string): boolean {
  if (scanned.toLowerCase() === stored.toLowerCase()) return true;
  return scanTagForms(scanned).includes(stored);
}
