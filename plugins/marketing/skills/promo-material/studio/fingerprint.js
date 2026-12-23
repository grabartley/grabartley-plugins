const TILE = 32, CHANNELS = 4;
// Drawing any new letter can shift the edge of other letters by one brightness step, in a pixel or two.
const HARMLESS = 8;

// Adding the pixels of a tile with mixed signs keeps a tiny shift tiny, while a real change,
// even one that leaves the tile's average alone, lands far away.
const SIGNS = Int8Array.from({ length: TILE * TILE * CHANNELS }, (_, i) => {
  const mixed = Math.imul(i + 1 ^ i >>> 5, 0x5bd1e995);
  return Math.imul(mixed ^ mixed >>> 15, 0x27d4eb2d) >>> 31 ? 1 : -1;
});

/** One number for each tile of an RGBA picture. */
export function fingerprint(pixels, width, height) {
  const columns = Math.ceil(width / TILE), sums = new Int32Array(columns * Math.ceil(height / TILE));
  for (let y = 0, i = 0; y < height; y++) {
    const row = Math.floor(y / TILE) * columns, line = y % TILE * TILE * CHANNELS;
    for (let column = 0; column < columns; column++) {
      const values = Math.min(TILE, width - column * TILE) * CHANNELS;
      let sum = 0;
      for (let k = 0; k < values; k++) sum += pixels[i++] * SIGNS[line + k];
      sums[row + column] += sum;
    }
  }
  return sums;
}

/** Whether two lists of fingerprints show the same pictures. */
export const looksSame = (a, b) => a.length === b.length && a.every((sum, i) => Math.abs(sum - b[i]) <= HARMLESS);
