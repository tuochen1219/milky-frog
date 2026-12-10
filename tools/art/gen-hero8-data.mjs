// 把外部 8方向素材批量像素化并编码成 HeroArt 风格 pal/px 数据
// 用法: node gen-hero8-data.mjs <res目录> <输出ts>
// 输出: export const HERO8_ART = { hunter: {...}, mage: {...}, ... }
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const BASE = process.argv[2];
const OUT = process.argv[3] || 'assets/scripts/HeroArt8Dir.ts';
const GROUP = '【8方向】城内主角奔跑_8个';
const DIRS = ['up', 'leftup', 'rightup', 'down', 'leftdown', 'rightdown', 'left', 'right'];
const FRAMES = 4;
const TARGET_H = 68;
const MAX_COLORS = 48;
const OUTLINE = [46, 36, 58];   // 内描边色：比草地和角色都暗，勾出清晰轮廓
const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz!#$%&()*+,-/:;<=>?@[]^_{|}~';

// 素材角色目录 → 游戏角色 key，与 HERO_KINDS 顺序对位
const ROLE_MAP = [
  { src: '0', key: 'hunter' },
  { src: '00', key: 'mage' },
  { src: '01', key: 'rogue' },
  { src: '1', key: 'knight' },
  { src: '11', key: 'nun' },
  { src: '12', key: 'pyro' },
  { src: '13', key: 'bomber' },
  { src: '2', key: 'sage' },
];

function decodePNG(buf) {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) if (buf[i] !== sig[i]) throw new Error('不是PNG');
  let off = 8, w = 0, h = 0, d = 0, c = 0, int = 0;
  const idat = [];
  while (off + 12 <= buf.length) {
    const l = buf.readUInt32BE(off), t = buf.toString('ascii', off + 4, off + 8), blk = buf.subarray(off + 8, off + 8 + l);
    if (t === 'IHDR') { w = blk.readUInt32BE(0); h = blk.readUInt32BE(4); d = blk[8]; c = blk[9]; int = blk[12]; }
    else if (t === 'IDAT') idat.push(blk);
    else if (t === 'IEND') break;
    off += 12 + l;
  }
  if (d !== 8 || int !== 0) throw new Error(`仅支持 8bit 非交错 PNG（当前 depth=${d} interlace=${int}）`);
  const ch = c === 6 ? 4 : c === 2 ? 3 : c === 0 ? 1 : 0;
  if (!ch) throw new Error('不支持的 PNG 颜色类型 ' + c);
  const raw = zlib.inflateSync(Buffer.concat(idat)), st = w * ch;
  const data = new Uint8Array(w * h * 4), pv = new Uint8Array(st), cu = new Uint8Array(st);
  let p = 0;
  for (let y = 0; y < h; y++) {
    const f = raw[p++];
    for (let x = 0; x < st; x++) {
      const a = x >= ch ? cu[x - ch] : 0, b = pv[x], cc = x >= ch ? pv[x - ch] : 0;
      let v = raw[p++];
      if (f === 1) v = (v + a) & 255;
      else if (f === 2) v = (v + b) & 255;
      else if (f === 3) v = (v + ((a + b) >> 1)) & 255;
      else if (f === 4) { const q = a + b - cc, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - cc); v = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : cc)) & 255; }
      cu[x] = v;
    }
    for (let x = 0; x < w; x++) {
      const si = x * ch, di = (y * w + x) * 4;
      if (ch === 4) { data[di] = cu[si]; data[di + 1] = cu[si + 1]; data[di + 2] = cu[si + 2]; data[di + 3] = cu[si + 3]; }
      else { data[di] = data[di + 1] = data[di + 2] = cu[si]; data[di + 3] = 255; }
    }
    pv.set(cu);
  }
  return { w, h, data };
}

// 透明 PNG 的边缘常是「白色 RGB + 半透明 alpha」，直接采样会残留浅色边
function unwhite(img) {
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3] / 255;
    if (a <= 0.02) { d[i] = d[i + 1] = d[i + 2] = 0; d[i + 3] = 0; continue; }
    if (a < 0.6) continue;
    if (a >= 0.999) continue;
    const inv = 255 * (1 - a);
    d[i] = Math.max(0, Math.min(255, Math.round((d[i] - inv) / a)));
    d[i + 1] = Math.max(0, Math.min(255, Math.round((d[i + 1] - inv) / a)));
    d[i + 2] = Math.max(0, Math.min(255, Math.round((d[i + 2] - inv) / a)));
  }
  return img;
}

function bboxOf(img, th = 24) {
  let x0 = img.w, y0 = img.h, x1 = -1, y1 = -1;
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) {
    if (img.data[(y * img.w + x) * 4 + 3] > th) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  return { x0, y0, x1, y1 };
}

// 用统一的裁剪框缩放，保证同角色 32 帧尺寸一致、角色位置不抖
function cropScale(img, box, targetH) {
  const bw = box.x1 - box.x0 + 1, bh = box.y1 - box.y0 + 1;
  const scale = targetH / bh, tw = Math.max(1, Math.round(bw * scale)), th = targetH;
  const out = new Uint8Array(tw * th * 4), sx = bw / tw, sy = bh / th;
  for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) {
    let r = 0, g = 0, b = 0, cnt = 0;
    const ax0 = box.x0 + Math.floor(x * sx), ax1 = Math.min(box.x1 + 1, box.x0 + Math.ceil((x + 1) * sx));
    const ay0 = box.y0 + Math.floor(y * sy), ay1 = Math.min(box.y1 + 1, box.y0 + Math.ceil((y + 1) * sy));
    // 只采信足够不透明的源像素：抗锯齿边缘颜色不可靠
    for (let yy = ay0; yy < ay1; yy++) for (let xx = ax0; xx < ax1; xx++) {
      const i = (yy * img.w + xx) * 4;
      if (img.data[i + 3] < 128) continue;
      r += img.data[i]; g += img.data[i + 1]; b += img.data[i + 2]; cnt++;
    }
    const di = (y * tw + x) * 4;
    if (cnt > 0) { out[di] = r / cnt; out[di + 1] = g / cnt; out[di + 2] = b / cnt; out[di + 3] = 255; }
  }
  return { w: tw, h: th, data: out };
}

// 1px 内描边：把最外圈不透明像素压暗，轮廓在草地/深色背景上都清楚
function innerOutline(img) {
  const { w: W, h: H, data: d } = img;
  const src = Uint8Array.from(d);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    if (src[i + 3] < 128) continue;
    let edge = false;
    for (let dy = -1; dy <= 1 && !edge; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) { edge = true; break; }
      if (src[(ny * W + nx) * 4 + 3] < 128) { edge = true; break; }
    }
    if (edge) { d[i] = OUTLINE[0]; d[i + 1] = OUTLINE[1]; d[i + 2] = OUTLINE[2]; d[i + 3] = 255; }
  }
  return img;
}

// 所有帧共用一套调色板：统一量化，避免同色在不同帧间跳变
function encodeAll(frames) {
  const W = Math.max(...frames.map(f => f.w)), H = Math.max(...frames.map(f => f.h));
  const flat = [];
  for (const f of frames) {
    const arr = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (x < f.w && y < f.h) { const i = (y * f.w + x) * 4; arr.push([f.data[i], f.data[i + 1], f.data[i + 2], f.data[i + 3]]); }
      else arr.push([0, 0, 0, 0]);
    }
    flat.push(arr);
  }
  const colors = [];
  for (const arr of flat) for (const p of arr) if (p[3] > 40) colors.push([p[0], p[1], p[2]]);
  let buckets = [colors];
  while (buckets.length < MAX_COLORS) {
    let best = -1, br = -1;
    for (let bi = 0; bi < buckets.length; bi++) {
      const bk = buckets[bi];
      if (bk.length < 2) continue;
      for (let ch = 0; ch < 3; ch++) {
        let mn = 255, mx = 0;
        for (const c of bk) { if (c[ch] < mn) mn = c[ch]; if (c[ch] > mx) mx = c[ch]; }
        if (mx - mn > br) { br = mx - mn; best = bi; }
      }
    }
    if (best < 0 || br < 8) break;
    const bk = buckets[best];
    let ch = 0, bR = -1;
    for (let c = 0; c < 3; c++) {
      let mn = 255, mx = 0;
      for (const p of bk) { if (p[c] < mn) mn = p[c]; if (p[c] > mx) mx = p[c]; }
      if (mx - mn > bR) { bR = mx - mn; ch = c; }
    }
    bk.sort((a, b) => a[ch] - b[ch]);
    const mid = bk.length >> 1;
    buckets.splice(best, 1, bk.slice(0, mid), bk.slice(mid));
  }
  const pal = buckets.filter(b => b.length).map(b => [0, 1, 2].map(ch => Math.round(b.reduce((s, p) => s + p[ch], 0) / b.length)));
  const palHex = pal.map(p => p.map(v => v.toString(16).padStart(2, '0')).join('')).join(',');
  const encoded = flat.map(arr => {
    let s = '';
    for (const p of arr) {
      if (p[3] <= 40) { s += '.'; continue; }
      let bi = 0, bd = 1e9;
      for (let k = 0; k < pal.length; k++) { const q = pal[k]; const d = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2; if (d < bd) { bd = d; bi = k; } }
      s += ALPHA[bi];
    }
    let out = '', i = 0;
    while (i < s.length) {
      const ch = s[i];
      let j = i + 1;
      while (j < s.length && s[j] === ch) j++;
      const n = j - i;
      out += n >= 3 ? ch + n : ch.repeat(n);
      i = j;
    }
    return out;
  });
  return { W, H, palHex, encoded };
}

function buildRole(srcRole) {
  const raws = [];
  for (const d of DIRS) {
    for (let f = 1; f <= FRAMES; f++) {
      const file = path.join(BASE, GROUP, srcRole, d, `${d}_${f}.png`);
      if (!fs.existsSync(file)) throw new Error('缺帧 ' + file);
      raws.push({ name: `${d}_${f - 1}`, img: unwhite(decodePNG(fs.readFileSync(file))) });
    }
  }
  // 全局裁剪框（该角色 32 帧并集），避免逐帧裁边导致角色忽大忽小、位置抖动
  let box = { x0: 1e9, y0: 1e9, x1: -1, y1: -1 };
  for (const { img } of raws) {
    const b = bboxOf(img);
    box.x0 = Math.min(box.x0, b.x0); box.y0 = Math.min(box.y0, b.y0);
    box.x1 = Math.max(box.x1, b.x1); box.y1 = Math.max(box.y1, b.y1);
  }
  const frames = raws.map(r => ({ name: r.name, img: innerOutline(cropScale(r.img, box, TARGET_H)) }));
  const { W, H, palHex, encoded } = encodeAll(frames.map(f => f.img));
  return { W, H, palHex, encoded, frames };
}

const lines = [];
lines.push('// 由 tools/art/gen-hero8-data.mjs 从外部 8方向素材自动生成，请勿手改');
lines.push(`// 每个角色 8方向×${FRAMES}帧，统一 ${TARGET_H}px 高画布，最多 ${MAX_COLORS} 色`);
lines.push('export const HERO8_ART: Record<string, { w: number; h: number; pal: string; dirs: string[]; frames: number; px: string[] }> = {');

for (const { src, key } of ROLE_MAP) {
  const r = buildRole(src);
  console.log(`角色 ${src} → ${key}: ${r.W}x${r.H}, ${r.palHex.split(',').length} 色, ${r.frames.length} 帧`);
  lines.push(`  ${key}: { w: ${r.W}, h: ${r.H}, pal: '${r.palHex}', dirs: ['${DIRS.join("','")}'], frames: ${FRAMES}, px: [`);
  r.frames.forEach((f, i) => lines.push(`    '${r.encoded[i]}', // ${f.name}`));
  lines.push('  ] },');
}
lines.push('};');

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, lines.join('\n') + '\n', { encoding: 'utf8' });
console.log('写出', OUT, (fs.statSync(OUT).size / 1024).toFixed(0) + 'KB');
