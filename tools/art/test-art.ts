/**
 * 验证 Art.init 的三条分支：
 *   有图集 → 用图集；无图集 → 回落代码绘制；图集在但描述缺失 → 回落代码绘制。
 * 用法：node tools/art/out/test-art.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { Art } from '../../assets/scripts/Art';
import { __mock, ImageAsset, JsonAsset } from './cc-mock';

const ROOT = process.cwd();
const meta = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/resources/art/frames.json'), 'utf8'));
const names: string[] = Object.keys(meta.rects);

let fail = 0;
const warns: string[] = [];
const origWarn = console.warn;
console.warn = (...a: any[]) => { warns.push(String(a[1] ?? a[0])); };

async function run(label: string, files: Record<string, any>) {
    // 清空上一轮的帧缓存，让 init 重新走一遍加载分支
    const A: any = Art;
    A.frames.clear();
    __mock.files = files;
    warns.length = 0;

    await A.init();
    const missing = names.filter((n) => !A.f(n));
    const extra = warns.filter((w) => w.includes('missing sprite'));

    const ok = missing.length === 0 && extra.length === 0;
    if (!ok) fail++;
    console.log(`[${label}]`.padEnd(22), '缺帧', missing.length, '| 告警', extra.length, '|', ok ? '通过' : '失败');
    if (missing.length) console.log('   缺少:', missing.slice(0, 5).join(', '));
}

const atlasOk = { 'art/atlas': new ImageAsset({ width: 1024, height: 1024 }) };
const jsonOk = { 'art/frames': Object.assign(new JsonAsset(), { json: meta }) };

console.log('帧名总数:', names.length);
console.log('');
await run('有图集+描述', { ...atlasOk, ...jsonOk });
await run('有图集空描述', { ...atlasOk, 'art/frames': Object.assign(new JsonAsset(), { json: { rects: {} } }) });
await run('无图集', {});
await run('有图集缺描述', { ...atlasOk });

console.warn = origWarn;
console.log('');
console.log('结论:', fail ? fail + ' 项失败' : '全部通过');
process.exit(fail ? 1 : 0);
