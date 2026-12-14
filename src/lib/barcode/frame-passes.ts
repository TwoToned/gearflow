/**
 * Pixel passes the decoder falls back to when a frame does not read as it came off the camera. Each returns a new
 * frame; none touches the input. Pure (no DOM, no WASM) so the round-trip tests and the camera share them.
 *
 * Why each exists (every one is pinned by a failing case in `decoder.test.ts`):
 * - `invertedCopy`: ZXing's `tryInvert` does not reach linear symbologies, so a white-on-black Code 128 / EAN
 *   (flight-case tags) never reads without it.
 * - `levelledCopy`: ZXing thresholds a linear code once per scan line from that line's histogram. Light falling
 *   off across a slightly soft label skews that one threshold, and bars come out too wide or too narrow: EAN /
 *   UPC / Codabar stopped reading. Subtracting the local average (a box of `LEVEL_RADIUS` pixels) evens the light,
 *   so a fixed mid threshold is in effect a local one.
 * - `strongestChannelCopy`: the decoder sees brightness only. Red on green, blue on red: two colours of about the
 *   same brightness are one grey, and nothing reads. One colour channel still tells them apart.
 */

/** Half-width of the local average, in pixels: wider than a bar, narrower than uneven light. */
const LEVEL_RADIUS = 48;
/** A channel is used only when its spread beats plain brightness by this much (otherwise brightness is better). */
const CHANNEL_ADVANTAGE = 2;
/** Every Nth pixel is enough to measure spread. */
const SAMPLE_STEP = 7;

function frame(data: Uint8ClampedArray, image: ImageData): ImageData {
  // Node (tests) has no ImageData constructor; the decoder reads only these fields.
  return { data, width: image.width, height: image.height, colorSpace: image.colorSpace } as ImageData;
}

function grey(values: Float32Array, image: ImageData): ImageData {
  const data = new Uint8ClampedArray(values.length * 4);
  for (let p = 0; p < values.length; p++) {
    data[p * 4] = data[p * 4 + 1] = data[p * 4 + 2] = values[p]!;
    data[p * 4 + 3] = 255;
  }
  return frame(data, image);
}

function luma(image: ImageData): Float32Array {
  const d = image.data;
  const out = new Float32Array(image.width * image.height);
  for (let p = 0; p < out.length; p++) out[p] = 0.299 * d[p * 4]! + 0.587 * d[p * 4 + 1]! + 0.114 * d[p * 4 + 2]!;
  return out;
}

/** Luminance-inverted copy (alpha kept). */
export function invertedCopy(image: ImageData): ImageData {
  const data = new Uint8ClampedArray(image.data);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 255 - data[i]!;
    data[i + 1] = 255 - data[i + 1]!;
    data[i + 2] = 255 - data[i + 2]!;
  }
  return frame(data, image);
}

/** Summed-area table of `values` (one extra row and column of zeros). */
function integral(values: Float32Array, w: number, h: number): Float64Array {
  const sums = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += values[y * w + x]!;
      sums[(y + 1) * (w + 1) + x + 1] = sums[y * (w + 1) + x + 1]! + row;
    }
  }
  return sums;
}

/** Grey frame with the local average subtracted: 128 is "as bright as round here"; read it with a fixed threshold. */
export function levelledCopy(image: ImageData, invert = false): ImageData {
  const { width: w, height: h } = image;
  const g = luma(image);
  const sums = integral(g, w, h);
  const out = new Float32Array(g.length);
  const r = LEVEL_RADIUS;
  const sign = invert ? -2 : 2;
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      const total = sums[y1 * (w + 1) + x1]! - sums[y0 * (w + 1) + x1]! - sums[y1 * (w + 1) + x0]! + sums[y0 * (w + 1) + x0]!;
      out[y * w + x] = 128 + (g[y * w + x]! - total / ((x1 - x0) * (y1 - y0))) * sign;
    }
  }
  return grey(out, image);
}

function spread(image: ImageData, pick: (i: number) => number): number {
  let n = 0, sum = 0, sq = 0;
  for (let p = 0; p < image.width * image.height; p += SAMPLE_STEP) {
    const v = pick(p * 4);
    n++; sum += v; sq += v * v;
  }
  return n ? Math.sqrt(Math.max(0, sq / n - (sum / n) ** 2)) : 0;
}

/** The one colour channel that separates ink from background when brightness cannot, or null when none does. */
export function strongestChannelCopy(image: ImageData): ImageData | null {
  const d = image.data;
  const lumaSpread = spread(image, (i) => 0.299 * d[i]! + 0.587 * d[i + 1]! + 0.114 * d[i + 2]!);
  let best = -1, bestSpread = 0;
  for (let c = 0; c < 3; c++) {
    const s = spread(image, (i) => d[i + c]!);
    if (s > bestSpread) { best = c; bestSpread = s; }
  }
  if (best < 0 || bestSpread < lumaSpread * CHANNEL_ADVANTAGE) return null;
  const out = new Float32Array(image.width * image.height);
  for (let p = 0; p < out.length; p++) out[p] = d[p * 4 + best]!;
  return grey(out, image);
}
