/**
 * ZXing-C++ (WebAssembly) decode entry point — the ONE place the app reads a
 * barcode out of pixels.
 *
 * ## Why WASM on both platforms, not the platform API
 *
 * The obvious design is "native `BarcodeDetector` where it exists, WASM as an
 * iOS fallback". We deliberately do not do that:
 *
 * - WebKit has never shipped `BarcodeDetector`, so every browser on iOS (all of
 *   which are WKWebView) needs the WASM path regardless. That is not a fallback,
 *   it is half the fleet.
 * - `MicroQRCode` / `RMQRCode` are not in the Shape Detection API spec at all,
 *   so Chrome on Android cannot decode them either. The platform API cannot
 *   satisfy the requirement on EITHER platform.
 *
 * Shipping both engines would therefore mean two decoders with different format
 * coverage, different rotation/inversion behaviour and different failure modes,
 * reachable from the same button — i.e. exactly the "works on my phone" class of
 * bug that sank the first scanner. One engine, one behaviour, everywhere.
 *
 * ## Self-hosted binary
 *
 * `zxing-wasm` fetches its `.wasm` from jsDelivr by default. We point it at our
 * own origin (`/wasm/zxing_reader.wasm`, kept in sync by
 * `scripts/sync-zxing-wasm.mjs`) so the scanner does not depend on a third-party
 * CDN being reachable from a warehouse — see that script's header.
 */

import {
  prepareZXingModule,
  readBarcodes,
  type ReaderOptions,
  type ReadResult,
  type ZXingModuleOverrides,
} from "zxing-wasm/reader";
import { SCANNER_FORMATS } from "./formats";
import { invertedCopy, levelledCopy, strongestChannelCopy } from "./frame-passes";

/** Where `sync-zxing-wasm.mjs` puts the binary, served from `public/`. */
const ZXING_WASM_PATH = "/wasm/zxing_reader.wasm";

const DEFAULT_OVERRIDES: ZXingModuleOverrides = {
  locateFile: (path: string, prefix: string) =>
    path.endsWith(".wasm") ? ZXING_WASM_PATH : prefix + path,
};

let overrides: ZXingModuleOverrides = DEFAULT_OVERRIDES;
let modulePromise: Promise<unknown> | null = null;

/**
 * Change how the decoder obtains its `.wasm`.
 *
 * `zxing-wasm`'s ES build targets the web and instantiates by `fetch`, so the
 * default `locateFile` above only works where there is an origin to fetch from.
 * Two callers need something else:
 *
 * - The round-trip tests in `decoder.test.ts` run under Node, where an absolute
 *   URL path resolves to nothing; they pass `wasmBinary` (the bytes) directly.
 * - A deployment serving `public/` behind a path prefix or an asset host would
 *   pass its own `locateFile`.
 *
 * Must be called before the first decode — it clears the memoised module so a
 * late call cannot leave two instantiations racing.
 */
export function configureDecoderModule(next: ZXingModuleOverrides): void {
  overrides = next;
  modulePromise = null;
}

/**
 * Fetch + instantiate the decoder. Idempotent and cached: `prepareZXingModule`
 * memoises on the overrides object, but we also hold the promise so concurrent
 * callers (the warm-up on dialog open and the first frame) share one download.
 *
 * Separated from `decodeImageData` so the UI can show "Starting camera…" and
 * "Loading decoder…" as distinct states — a ~930 KiB download on warehouse wifi
 * is long enough that a silent wait reads as a hang.
 */
export function loadDecoder(): Promise<unknown> {
  modulePromise ??= prepareZXingModule({ overrides, fireImmediately: true });
  return modulePromise;
}

/**
 * Decode every barcode in one frame.
 *
 * The option set is tuned for a hand-held phone pointed at a label, which is the
 * opposite of the library's "scan this clean PNG" default case:
 *
 * - `tryHarder` — the accuracy/speed trade-off is worth it here. A dropped frame
 *   costs nothing (the next one is 125 ms away); a missed code costs a re-aim.
 * - `tryRotate` — operators scan sideways constantly (gear in a rack, a label on
 *   a case lid). Linear codes especially.
 * - `tryInvert` — white-on-black labels are common on flight cases.
 * - `tryDownscale` — lets ZXing find a large, close-up code without us having to
 *   guess the right capture resolution.
 * - `maxNumberOfSymbols: 1` — we act on a single tag. Capping it lets the
 *   locator stop at the first hit instead of sweeping the rest of the frame.
 * - `returnErrors: false` — a checksum-failed read must never reach the caller
 *   as if it were a tag.
 */
export async function decodeImageData(image: ImageData, fallbackTurn?: number): Promise<ReadResult[]> {
  await loadDecoder();
  const direct = await readBarcodes(image, READER_OPTIONS);
  if (direct.length > 0) return confirmed(direct, image, false);
  // A frame with nothing in it costs a second pass; a white-on-black linear
  // label (flight-case tags) would otherwise never read at all.
  const inverted = await readBarcodes(invertedCopy(image), READER_OPTIONS);
  if (inverted.length > 0) return confirmed(inverted, image, true);
  // The camera tries ONE fallback per frame, in turn, so an empty frame costs three reads at most; a one-off
  // caller (no turn) tries them all.
  const fallbacks = fallbackTurn === undefined ? FALLBACKS : [FALLBACKS[fallbackTurn % FALLBACKS.length]!];
  for (const fallback of fallbacks) {
    const results = await fallback(image);
    if (results.length > 0) return results;
  }
  return [];
}

const READER_OPTIONS: ReaderOptions = {
  formats: [...SCANNER_FORMATS],
  tryHarder: true,
  tryRotate: true,
  // Covers inverted 2D symbols only — see `invertedCopy` for linear codes.
  tryInvert: true,
  tryDownscale: true,
  maxNumberOfSymbols: 1,
  returnErrors: false,
};

/** Retail codes: a short check digit, and the only ones seen to misread (a valid, WRONG number) in uneven light. */
const RETAIL_FORMATS: ReadonlySet<string> = new Set(["EAN13", "EAN8", "UPCA", "UPCE"]);

/**
 * A retail read is checked against the levelled read of the same frame; if that reads a DIFFERENT number, neither
 * is trusted and the frame is dropped (a no-read costs a re-aim, a wrong number scans the wrong thing). Agreement,
 * or no levelled read at all, keeps it. Every other format is returned as read.
 */
async function confirmed(results: ReadResult[], image: ImageData, inverted: boolean): Promise<ReadResult[]> {
  const first = results[0];
  if (!first || !RETAIL_FORMATS.has(first.format)) return results;
  const check = await readBarcodes(levelledCopy(image, inverted), LEVELLED_OPTIONS);
  return check[0] && check[0].text !== first.text ? [] : results;
}

/** A levelled frame is already split round 128, so a fixed threshold is the right one for it. */
const LEVELLED_OPTIONS: ReaderOptions = { ...READER_OPTIONS, binarizer: "FixedThreshold" };

/**
 * The reads a frame falls back to (see `frame-passes.ts` for why each exists): uneven light on a soft label,
 * the same on a white-on-black label, and ink the same brightness as its background (red on green).
 */
const FALLBACKS: ReadonlyArray<(image: ImageData) => Promise<ReadResult[]>> = [
  (image) => readBarcodes(levelledCopy(image), LEVELLED_OPTIONS),
  (image) => readBarcodes(levelledCopy(image, true), LEVELLED_OPTIONS),
  async (image) => {
    const channel = strongestChannelCopy(image);
    if (!channel) return [];
    const direct = await readBarcodes(channel, READER_OPTIONS);
    return direct.length > 0 ? direct : readBarcodes(invertedCopy(channel), READER_OPTIONS);
  },
];
