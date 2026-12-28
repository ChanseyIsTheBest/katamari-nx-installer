// tabletennis-nx-installer (2026-12-12, the user: "have you rencoded the video and audio of the game yet ... make sure to
// do that"): Rockstar Games Presents Table Tennis's sounds, read for lib/xmop.js as game.json's audio container "rpf_xwb".
// The game keeps them in 99 XACT wave banks (*.xwb, big-endian "DNBW", version 34) stored, not deflated, inside the
// RPF0 archive assets/audio/X360Banks/X360Banks.rpf. The .xmop format does not care what holds the sounds, so the whole
// archive is the package (X360Banks.rpf.xmop): only this reader knows it holds wave banks. tabletennis-nx's
// tools/media/tabletennis_xmop.mjs makes the same file on a PC (with ffmpeg's libopus).
//
// RPF0 (little-endian): 'RPF0', u32 the table of contents' size, u32 the entry count; the table at 0x800: 16-byte
// entries { name offset (bit 31: a folder), data offset or first child, size or child count, stored size }, then the
// names. A bank whose stored size differs from its size is deflated: left out (its sounds stay XMA).
//
// XACT version 34: the header as version 23's (five regions of { offset, length } from byte 8: bank data, entries, two
// empty, wave data); the bank data: u32 flags, u32 entry count, the bank's name (64 bytes), ...; an entry of 40 bytes:
// u32 flags (low 4 bits) and duration in samples, u32 the format word, u32 play offset (in the wave data), u32 play
// length, u32 loop start, u32 loop length, then 16 zero bytes. The format word is the older MINIWAVEFORMAT (version
// 23's): tag 1 bit, channels 3 bits from bit 1, rate 18 bits from bit 4, block align 9 bits from bit 22. Read so, all
// 13,802 XMA sounds' duration words match their decoded frames (tabletennis-nx, 2026-12-11).
//
// The sounds' rates (22,050 to 48,000 Hz, also 28,500, 30,000, 32,000 and 40,000) are mapped by game.json's audio
// "declare" (lib/xmop.js ratesOf): each is made at the Opus rate it is declared as, from its own samples, so frame k
// keeps its 512 samples (Kameo's trick for 22,050 Hz, extended).

const PACKET_BYTES = 2048;
const le32 = (d, o) => (d[o] | (d[o + 1] << 8) | (d[o + 2] << 16) | (d[o + 3] << 24)) >>> 0;
const be32 = (d, o) => ((d[o] << 24) | (d[o + 1] << 16) | (d[o + 2] << 8) | d[o + 3]) >>> 0;

// The archive's files: [{ path, offset, size, stored }] (paths from the root, '/'-separated).
export function rpfFiles(d) {
  if (d.length < 0x810 || d[0] !== 0x52 || d[1] !== 0x50 || d[2] !== 0x46 || d[3] !== 0x30) throw new Error('not an RPF0 archive');
  const count = le32(d, 8), toc = 0x800, names = toc + 16 * count;
  if (names > d.length) throw new Error('the RPF0 table runs past the file');
  const ent = (i) => [le32(d, toc + 16 * i), le32(d, toc + 16 * i + 4), le32(d, toc + 16 * i + 8), le32(d, toc + 16 * i + 12)];
  const name = (e) => {
    const o = names + (e[0] & 0x7fffffff);
    let z = o;
    while (z < d.length && d[z]) ++z;
    return String.fromCharCode(...d.subarray(o, z));
  };
  const out = [];
  const stack = [[0, '']];
  while (stack.length) {
    const [i, path] = stack.pop();
    if (i >= count) throw new Error('an RPF0 entry past the table');
    const e = ent(i);
    if (e[0] & 0x80000000) {
      for (let k = e[1] + e[2] - 1; k >= e[1]; --k) stack.push([k, `${path}/${name(ent(k))}`]);
    } else {
      out.push({ path, offset: e[1], size: e[2], stored: e[3] });
    }
  }
  return out;
}

// One bank's XMA sounds (offsets in the archive), mono or stereo, in whole 2048-byte packets.
function bankSounds(d, f, bank) {
  const b = f.offset;
  if (b + 48 > d.length || be32(d, b) !== 0x444e4257 || be32(d, b + 4) !== 34) return [];
  const region = (i) => ({ offset: be32(d, b + 8 + 8 * i), length: be32(d, b + 12 + 8 * i) });
  const bd = region(0), meta = region(1), wave = region(4);
  const count = be32(d, b + bd.offset + 4);
  if (!count || meta.length / count !== 40) return [];
  const out = [];
  for (let n = 0; n < count; ++n) {
    const e = b + meta.offset + 40 * n;
    const fmt = be32(d, e + 4), playOffset = be32(d, e + 8), playLength = be32(d, e + 12);
    const tag = fmt & 1, channels = (fmt >>> 1) & 7, rate = (fmt >>> 4) & 0x3ffff;
    if (tag !== 1 || channels < 1 || channels > 2) continue;
    if (!playLength || playLength % PACKET_BYTES || playOffset % PACKET_BYTES || playOffset + playLength > wave.length) continue;
    const dataOffset = b + wave.offset + playOffset;
    if (dataOffset + playLength > d.length) continue;
    out.push({ n: (bank << 12) | n, offset: dataOffset, size: playLength,
               info: { format: 'XMA', kind: 'XACT34', streams: 1, channels, rate, dataOffset, dataSize: playLength } });
  }
  return out;
}

// lib/xmop.js's sound list (game.json audio "container": "rpf_xwb"): every XMA sound of every stored XACT version 34 bank
// in the archive, banks in path order; [] for a file that is not an RPF0 archive.
export function rpfXwbSounds(d) {
  let files;
  try {
    files = rpfFiles(d);
  } catch {
    return [];
  }
  const banks = files.filter((f) => /\.xwb$/i.test(f.path) && f.size === f.stored && f.offset + f.size <= d.length)
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return banks.flatMap((f, bank) => bankSounds(d, f, bank));
}
