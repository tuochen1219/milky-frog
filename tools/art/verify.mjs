/**
 * 校验导出的图集：PNG 解码后与原始 RGBA 逐字节一致，按 rect 能裁出非空帧。
 *
 * 用法：node tools/art/verify.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const ROOT = process.cwd();
const ART = path.join(ROOT, 'assets/resources/art');
const OUT = path.join(ROOT, 'tools/art/out');

function decodePNG(buf) {
    let pos = 8;
    let W = 0, H = 0;
    const idat = [];
    while (pos < buf.length) {
        const len = buf.readUInt32BE(pos); pos += 4;
        const type = buf.toString('ascii', pos, pos + 4); pos += 4;
        const data = buf.subarray(pos, pos + len); pos += len + 4;
        if (type === 'IHDR') { W = data.readUInt32BE(0); H = data.readUInt32BE(4); }
        else if (type === 'IDAT') idat.push(data);
    }
    const raw = zlib.inflateSync(Buffer.concat(idat));
    const stride = W * 4;
    const out = Buffer.alloc(stride * H);
    for (let y = 0; y < H; y++) {
        const f = raw[y * (stride + 1)];
        if (f !== 0) throw new Error('非预期 filter 类型: ' + f);
        raw.copy(out, y * stride, y * (stride + 1) + 1, y * (stride + 1) + 1 + stride);
    }
    return { W, H, data: out };
}

const CRC_TABLE = (() => {
    const t = new Int32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; }
    return t;
})();
const crc32 = (b) => { let c = -1; for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function chunk(type, data) {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body), 0);
    return Buffer.concat([len, body, crc]);
}
function encodePNG(w, h, rgba) {
    const stride = w * 4;
    const raw = Buffer.alloc((stride + 1) * h);
    for (let y = 0; y < h; y++) { raw[y * (stride + 1)] = 0; rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride); }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
    return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
    ]);
}

let fail = 0;
const meta = JSON.parse(fs.readFileSync(path.join(ART, 'frames.json'), 'utf8'));
const png = decodePNG(fs.readFileSync(path.join(ART, 'atlas.png')));
const raw = fs.readFileSync(path.join(OUT, 'atlas.raw'));

console.log('PNG 尺寸     :', png.W + 'x' + png.H);
console.log('描述尺寸     :', meta.size + 'x' + meta.size);
if (png.W !== meta.size || png.H !== meta.size) { console.log('  ✗ 尺寸不符'); fail++; }

let diff = 0;
for (let i = 0; i < raw.length; i += 4) {
    if (raw[i] !== png.data[i] || raw[i + 1] !== png.data[i + 1] || raw[i + 2] !== png.data[i + 2] || raw[i + 3] !== png.data[i + 3]) diff++;
}
console.log('像素差异     :', diff, '/', raw.length / 4);
if (diff) { console.log('  ✗ 编码有损或方向错位'); fail++; }

const names = Object.keys(meta.rects);
console.log('帧数         :', names.length, '/ count 字段', meta.count);
// 一致性校验：rects 数量必须与 count 一致（新增素材帧后无需手改期望值）
if (names.length !== meta.count) { console.log('  ✗ 帧数与 count 不一致'); fail++; }

const samples = ['hero_hunter_0', 'rat_0', 'icon_whip', 'ground', 'chest'];

// 全量 rect 越界检查：任何一个超出图集边界，运行时取帧就会花屏
let oob = 0;
for (const n of names) {
    const r = meta.rects[n];
    if (r.x < 0 || r.y < 0 || r.w <= 0 || r.h <= 0 || r.x + r.w > meta.size || r.y + r.h > meta.size) {
        if (oob < 5) console.log('  ✗ rect 越界', n, JSON.stringify(r));
        oob++;
    }
}
console.log('rect 越界    :', oob, '/', names.length);
if (oob) fail++;

let ok = 0;
for (const n of samples) {
    const r = meta.rects[n];
    if (!r) { console.log('  ✗ 缺少帧', n); fail++; continue; }
    if (r.x < 0 || r.y < 0 || r.x + r.w > meta.size || r.y + r.h > meta.size) { console.log('  ✗ rect 越界', n); fail++; continue; }
    let opaque = 0;
    for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) {
        if (png.data[((r.y + y) * png.W + r.x + x) * 4 + 3] > 0) opaque++;
    }
    if (opaque === 0) { console.log('  ✗ 裁出为空', n); fail++; } else ok++;
}

// 抽样拼图（4 倍最近邻放大，方便肉眼核对方向）
const scale = 4, gap = 12, pad = 12;
const items = samples.filter((n) => meta.rects[n]).map((n) => ({ n, r: meta.rects[n] }));
const sheetW = items.reduce((s, it) => s + it.r.w * scale + gap, pad);
const sheetH = Math.max(...items.map((it) => it.r.h * scale)) + pad * 2;
const sheet = Buffer.alloc(sheetW * sheetH * 4);
for (let i = 0; i < sheet.length; i += 4) { sheet[i] = 44; sheet[i + 1] = 48; sheet[i + 2] = 60; sheet[i + 3] = 255; }
let cx = pad;
for (const it of items) {
    for (let y = 0; y < it.r.h * scale; y++) {
        for (let x = 0; x < it.r.w * scale; x++) {
            const si = ((it.r.y + Math.floor(y / scale)) * png.W + it.r.x + Math.floor(x / scale)) * 4;
            if (png.data[si + 3] === 0) continue;
            const di = ((pad + y) * sheetW + cx + x) * 4;
            sheet[di] = png.data[si]; sheet[di + 1] = png.data[si + 1]; sheet[di + 2] = png.data[si + 2]; sheet[di + 3] = 255;
        }
    }
    cx += it.r.w * scale + gap;
}
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'samples.png'), encodePNG(sheetW, sheetH, sheet));
console.log('抽样非空帧   :', ok, '/', samples.length);
console.log('抽样拼图     :', path.join(OUT, 'samples.png'));
console.log('');
console.log('结论         :', fail ? fail + ' 项失败' : '全部通过');
process.exit(fail ? 1 : 0);
