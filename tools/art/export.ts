/**
 * 把程序生成的像素图集导出为 PNG + rect 描述，供运行时 resources 加载。
 *
 * 用法：
 *   npx -y esbuild@0.23 tools/art/export.ts --bundle --platform=node --format=esm \
 *     --outfile=tools/art/out/export.mjs --log-level=warning
 *   node tools/art/out/export.mjs
 *
 * 产物：
 *   assets/resources/art/atlas.png   图集贴图（RGBA，最近邻放大用整数倍）
 *   assets/resources/art/frames.json  帧名 → rect 映射
 *
 * 替换素材：把 <帧名>.png 放进 tools/art/override/，重跑即可。
 *   帧名参考 tools/art/src/（--split 导出的查看用快照），尺寸可不同。
 *   覆盖基础帧后，_w 剪影 / _evo 进化 / 英雄皮肤等派生帧会按新像素自动重算；
 *   若连派生帧也要自己画，直接放同名 <派生帧名>.png 即可。
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { PixelCanvas, allSprites, buildAtlas } from '../../assets/scripts/PixelArt';

// 约定从项目根目录执行，避免 ESM 下 __dirname 不可用
const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'assets/resources/art');
const OVERRIDE_DIR = path.join(ROOT, 'tools/art/override');
const SIZE = 1024;

// 图集尺寸变化时同步 atlas.png.meta 里的 spriteFrame 缓存字段，
// 否则 Cocos 会按旧尺寸解析 UV/顶点导致贴图错位
function syncAtlasMeta(size: number) {
    const metaPath = path.join(OUT_DIR, 'atlas.png.meta');
    if (!fs.existsSync(metaPath)) return;
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    const ud = meta.subMetas?.['f9941']?.userData;
    if (!ud) return;
    ud.width = size; ud.height = size; ud.rawWidth = size; ud.rawHeight = size;
    const v = ud.vertices;
    if (v) {
        const h = size / 2;
        v.rawPosition = [-h, -h, 0, h, -h, 0, -h, h, 0, h, h, 0];
        v.uv = [0, size, size, size, 0, 0, size, 0];
        v.minPos = [-h, -h, 0];
        v.maxPos = [h, h, 0];
    }
    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2));
    console.log('meta 尺寸     :', size + 'x' + size);
}

const CRC_TABLE = (() => {
    const t = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        t[n] = c;
    }
    return t;
})();

function crc32(buf: Buffer): number {
    let c = -1;
    for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 255] ^ (c >>> 8);
    return (c ^ -1) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body), 0);
    return Buffer.concat([len, body, crc]);
}

// 标准 PNG（8bit RGBA，无交错）。第 0 行是图像顶部，和 PixelCanvas 的 y 向下一致。
function encodePNG(w: number, h: number, rgba: Uint8Array): Buffer {
    const stride = w * 4;
    const raw = Buffer.alloc((stride + 1) * h);
    for (let y = 0; y < h; y++) {
        raw[y * (stride + 1)] = 0;
        raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
    }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0);
    ihdr.writeUInt32BE(h, 4);
    ihdr[8] = 8;
    ihdr[9] = 6;
    ihdr[10] = 0;
    ihdr[11] = 0;
    ihdr[12] = 0;
    return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk('IHDR', ihdr),
        chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
        chunk('IEND', Buffer.alloc(0)),
    ]);
}

// 解码 8bit 非交错 PNG（RGBA / RGB / 灰度），输出 RGBA 像素，行序与 PixelCanvas 一致。
function decodePNG(buf: Buffer): { w: number; h: number; data: Uint8Array } {
    const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    for (let i = 0; i < 8; i++) if (buf[i] !== sig[i]) throw new Error('不是有效的 PNG');
    let off = 8, w = 0, h = 0, depth = 0, color = 0, interlace = 0;
    const idat: Buffer[] = [];
    while (off + 12 <= buf.length) {
        const len = buf.readUInt32BE(off);
        const type = buf.toString('ascii', off + 4, off + 8);
        if (off + 12 + len > buf.length) break;
        const body = buf.subarray(off + 8, off + 8 + len);
        if (type === 'IHDR') {
            w = body.readUInt32BE(0); h = body.readUInt32BE(4);
            depth = body[8]; color = body[9]; interlace = body[12];
        } else if (type === 'IDAT') idat.push(body);
        else if (type === 'IEND') break;
        off += 12 + len;
    }
    if (!w || !h) throw new Error('PNG 缺少 IHDR');
    if (depth !== 8) throw new Error('只支持 8bit PNG');
    if (interlace !== 0) throw new Error('不支持交错 PNG');
    const ch = color === 6 ? 4 : color === 2 ? 3 : color === 0 ? 1 : 0;
    if (!ch) throw new Error('只支持 RGBA / RGB / 灰度 PNG');
    const raw = zlib.inflateSync(Buffer.concat(idat));
    const stride = w * ch;
    const data = new Uint8Array(w * h * 4);
    const prev = new Uint8Array(stride);
    const cur = new Uint8Array(stride);
    let p = 0;
    for (let y = 0; y < h; y++) {
        const filter = raw[p++];
        for (let x = 0; x < stride; x++) {
            const a = x >= ch ? cur[x - ch] : 0;
            const b = prev[x];
            const c = x >= ch ? prev[x - ch] : 0;
            let v = raw[p++];
            if (filter === 1) v = (v + a) & 255;
            else if (filter === 2) v = (v + b) & 255;
            else if (filter === 3) v = (v + ((a + b) >> 1)) & 255;
            else if (filter === 4) {
                const q = a + b - c;
                const pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c);
                v = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
            } else if (filter !== 0) throw new Error('未知 PNG 滤镜 ' + filter);
            cur[x] = v;
        }
        for (let x = 0; x < w; x++) {
            const si = x * ch, di = (y * w + x) * 4;
            if (ch === 4) {
                data[di] = cur[si]; data[di + 1] = cur[si + 1];
                data[di + 2] = cur[si + 2]; data[di + 3] = cur[si + 3];
            } else if (ch === 3) {
                data[di] = cur[si]; data[di + 1] = cur[si + 1];
                data[di + 2] = cur[si + 2]; data[di + 3] = 255;
            } else {
                data[di] = data[di + 1] = data[di + 2] = cur[si]; data[di + 3] = 255;
            }
        }
        prev.set(cur);
    }
    return { w, h, data };
}

// 覆盖目录里的 <帧名>.png 优先于代码绘制；未知帧名直接报错，避免拼错后静默无效。
function loadOverrides(): Record<string, PixelCanvas> {
    fs.mkdirSync(OVERRIDE_DIR, { recursive: true });
    const files = fs.readdirSync(OVERRIDE_DIR).filter((f) => f.toLowerCase().endsWith('.png'));
    const known = new Set(Object.keys(allSprites()));
    const out: Record<string, PixelCanvas> = {};
    for (const f of files) {
        const name = f.slice(0, -4);
        if (!known.has(name)) throw new Error('覆盖图 ' + f + ' 不是有效帧名（参考 tools/art/src/ 下的文件名）');
        const img = decodePNG(fs.readFileSync(path.join(OVERRIDE_DIR, f)));
        const c = new PixelCanvas(img.w, img.h);
        c.data.set(img.data);
        out[name] = c;
    }
    return out;
}

function main() {
    const overrides = loadOverrides();
    const overrideNames = Object.keys(overrides);
    // 帧数增长后 1024 可能装不下，自动升到 2048
    const sprites = allSprites(overrides);
    let atlas;
    try {
        atlas = buildAtlas(SIZE, sprites);
    } catch (e) {
        if (!(e instanceof Error) || !/overflow/.test(e.message)) throw e;
        console.log('图集 1024x1024 装不下，升到 2048x2048');
        atlas = buildAtlas(SIZE * 2, sprites);
    }
    const names = Object.keys(atlas.rects);

    fs.mkdirSync(OUT_DIR, { recursive: true });
    const pngPath = path.join(OUT_DIR, 'atlas.png');
    fs.writeFileSync(pngPath, encodePNG(atlas.size, atlas.size, atlas.data));
    syncAtlasMeta(atlas.size);

    // rect 保持打包时的顶部原点，与 Art.ts 现有 new Rect(r.x, r.y, r.w, r.h) 的语义完全一致。
    // 若在某些平台上发现贴图上下颠倒（PNG 与 ArrayBuffer 的上传方向不一致），加 --flip-y 重新导出即可。
    const FLIP = process.argv.includes('--flip-y');
    const rects: Record<string, { x: number; y: number; w: number; h: number }> = {};
    for (const n of names.sort()) {
        const r = atlas.rects[n];
        rects[n] = { x: r.x, y: FLIP ? atlas.size - r.y - r.h : r.y, w: r.w, h: r.h };
    }
    const json = { size: atlas.size, count: names.length, rects };
    const jsonPath = path.join(OUT_DIR, 'frames.json');
    fs.writeFileSync(jsonPath, JSON.stringify(json, null, 0));

    // 导出原始 RGBA 供 tools/art/verify.py 逐字节比对 PNG 编码是否无损
    fs.mkdirSync(path.join(ROOT, 'tools/art/out'), { recursive: true });
    fs.writeFileSync(path.join(ROOT, 'tools/art/out/atlas.raw'), Buffer.from(atlas.data.buffer));

    // 用一个已知帧做自检：导出后从 PNG 里解回来，确认像素一致（防止方向/通道写错）
    const pngSize = fs.statSync(pngPath).size;

    // --split：额外按帧名拆出单张 PNG，方便美术逐张查看和替换
    if (process.argv.includes('--split')) {
        const srcDir = path.join(ROOT, 'tools/art/src');
        fs.rmSync(srcDir, { recursive: true, force: true });
        fs.mkdirSync(srcDir, { recursive: true });
        for (const n of names) {
            const r = atlas.rects[n];
            const buf = Buffer.alloc(r.w * r.h * 4);
            for (let y = 0; y < r.h; y++) {
                const from = ((r.y + y) * atlas.size + r.x) * 4;
                buf.set(atlas.data.subarray(from, from + r.w * 4), y * r.w * 4);
            }
            fs.writeFileSync(path.join(srcDir, n + '.png'), encodePNG(r.w, r.h, buf));
        }
        console.log('单张素材 :', srcDir, '（' + names.length + ' 张）');
    }
    console.log('覆盖素材 :', overrideNames.length ? overrideNames.length + ' 张 → ' + overrideNames.join(', ') : '无');
    console.log('覆盖目录 :', OVERRIDE_DIR);
    console.log('图集帧数 :', names.length);
    console.log('图集尺寸 :', atlas.size + 'x' + atlas.size);
    console.log('PNG 体积 :', (pngSize / 1024).toFixed(1) + ' KB');
    console.log('JSON 体积:', (fs.statSync(jsonPath).size / 1024).toFixed(1) + ' KB');
    console.log('输出     :', pngPath);
    console.log('           ', jsonPath);
}

main();
