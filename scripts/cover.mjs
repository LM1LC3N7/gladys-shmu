// -----------------------------------------------------------------------------
// Generates cover.png (800×534, the store size): snowy peaks under a winter
// sky, a weather mast with its cups and vane, a cloud with snow and rain. No
// logo: SHMU publishes no rule allowing its use (TODO.md "Decisions"). Plain
// Node (zlib), no dependency. Run: npm run cover
// -----------------------------------------------------------------------------

import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const WIDTH = 800;
const HEIGHT = 534;

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return c >>> 0;
});

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) {
    c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * Math.min(1, Math.max(0, t))));

const SKY_TOP = [58, 110, 170];
const SKY_LOW = [206, 226, 242];
const ROCK_FAR = [132, 152, 184];
const ROCK = [72, 88, 116];
const SNOW = [248, 251, 255];
const FOREST = [30, 74, 66];
const CLOUD = [236, 240, 246];
const MAST = [40, 46, 58];
const CUP = [214, 70, 54];
const RAIN = [70, 130, 210];

/** A triangular wave of peaks: the height of the ridge at x. */
const ridge = (x, period, height, phase) =>
  height * Math.abs((((x + phase) / period) % 1) * 2 - 1) + 9 * Math.sin(x / 17 + phase);

const inDisc = (x, y, cx, cy, r) => Math.hypot(x - cx, y - cy) < r;

/** Distance from (x, y) to the segment a-b. */
function toSegment(x, y, [ax, ay], [bx, by]) {
  const t = ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2);
  const k = Math.min(1, Math.max(0, t));
  return Math.hypot(x - ax - k * (bx - ax), y - ay - k * (by - ay));
}

function pixel(x, y) {
  let color = mix(SKY_TOP, SKY_LOW, y / 380);
  const far = 330 - ridge(x, 230, 120, 40);
  if (y > far) color = y < far + 34 + 8 * Math.sin(x / 6) ? SNOW : ROCK_FAR;
  const near = 420 - ridge(x, 330, 210, 190);
  if (y > near) color = y < near + 62 + 14 * Math.sin(x / 9) ? SNOW : ROCK;
  const trees = 440 - 16 * Math.abs(((x / 26) % 1) * 2 - 1) + 10 * Math.sin(x / 70);
  if (y > trees) color = FOREST;
  // Rain on the left of the cloud, snow on the right.
  if (y > 190 && y < 330 && x > 470 && x < 585) {
    if ((x + Math.floor(y / 3)) % 28 < 3 && y % 40 < 22) color = RAIN;
  }
  if (y > 190 && y < 330 && x >= 590 && x < 720) {
    const row = Math.floor(y / 30);
    if (inDisc((x + row * 13) % 30, y % 30, 15, 15, 4.5)) color = SNOW;
  }
  for (const [cx, cy, r] of [
    [520, 150, 46],
    [585, 115, 62],
    [655, 140, 52],
    [700, 162, 34],
  ]) {
    if (inDisc(x, y, cx, cy, r) && y < 196) color = CLOUD;
  }
  // The mast: a pole, a cross arm, three cups on the left, a vane on the right.
  if (Math.abs(x - 200) < 5 && y > 120 && y < 500) color = MAST;
  if (Math.abs(y - 150) < 4 && x > 120 && x < 280) color = MAST;
  if (Math.abs(x - 125) < 3 && y > 110 && y < 150) color = MAST;
  if (Math.abs(x - 275) < 3 && y > 110 && y < 150) color = MAST;
  for (const [cx, cy] of [
    [95, 108],
    [155, 108],
    [125, 92],
  ]) {
    if (toSegment(x, y, [125, 108], [cx, cy]) < 2.5) color = MAST;
    if (inDisc(x, y, cx, cy, 13)) color = CUP;
  }
  if (toSegment(x, y, [240, 108], [315, 108]) < 3) color = MAST;
  if (x > 290 && x < 322 && Math.abs(y - 108) < (x - 285) / 2) color = CUP;
  return color;
}

const raw = Buffer.alloc((WIDTH * 3 + 1) * HEIGHT);
for (let y = 0; y < HEIGHT; y += 1) {
  const row = y * (WIDTH * 3 + 1);
  raw[row] = 0;
  for (let x = 0; x < WIDTH; x += 1) {
    const [r, g, b] = pixel(x, y);
    raw.set([r, g, b], row + 1 + x * 3);
  }
}

const header = Buffer.alloc(13);
header.writeUInt32BE(WIDTH, 0);
header.writeUInt32BE(HEIGHT, 4);
header[8] = 8; // bit depth
header[9] = 2; // RGB
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', header),
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);
writeFileSync(new URL('../cover.png', import.meta.url), png);
console.log(`cover.png: ${WIDTH}×${HEIGHT}, ${png.length} bytes`);
