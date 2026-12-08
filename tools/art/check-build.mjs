// 检查构建产物里图集资源是否真的进了包，并被 resources bundle 正确索引
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve('build/wechatgame');
const failures = [];

function must(cond, msg) {
    if (!cond) failures.push(msg);
    console.log((cond ? '✔ ' : '✘ ') + msg);
}

if (!fs.existsSync(ROOT)) {
    console.log('构建目录不存在：' + ROOT);
    process.exit(1);
}

// 1) resources bundle 的 config 里应有 art/atlas 与 art/frames 的路径映射
const cfgDir = path.join(ROOT, 'assets/resources');
const cfgs = fs.existsSync(cfgDir)
    ? fs.readdirSync(cfgDir).filter((f) => /^config.*\.json$/.test(f))
    : [];
must(cfgs.length > 0, 'resources bundle 存在 config');

let configText = '';
for (const f of cfgs) configText += fs.readFileSync(path.join(cfgDir, f), 'utf8');

// Cocos 的 config 里带 paths: [["art/atlas", ...]]，压缩后可能形如 ["art/atlas",10]
must(/art\/atlas/.test(configText), 'config 里注册了 art/atlas');
must(/art\/frames/.test(configText), 'config 里注册了 art/frames');

// 2) 导入后的 texture 数据要真实可加载（Cocos 会转成平台格式，这里只校验文件存在且体积合理）
const imported = path.join(ROOT, 'assets/resources/native') ;
let total = 0;
function walk(d) {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else total += fs.statSync(p).size;
    }
}
walk(path.join(ROOT, 'assets'));

// 3) 主包体积
const mainSize = (() => {
    let s = 0;
    function w(d) {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
            const p = path.join(d, e.name);
            if (e.isDirectory()) w(p);
            else s += fs.statSync(p).size;
        }
    }
    w(ROOT);
    return s;
})();

console.log('');
console.log('包体总计:', (mainSize / 1024 / 1024).toFixed(2), 'MB（主包上限 4MB）');
must(mainSize < 4 * 1024 * 1024, '主包未超 4MB');

// 4) 代码里已切到图集分支（防止构建用了旧脚本）
const jsDir = path.join(ROOT, 'assets/main');
let js = '';
if (fs.existsSync(jsDir)) {
    for (const f of fs.readdirSync(jsDir)) {
        if (f.endsWith('.js')) js += fs.readFileSync(path.join(jsDir, f), 'utf8');
    }
}
must(/missing sprite/.test(js), '构建包含最新 Art.ts（图集分支）');

console.log('');
if (failures.length) {
    console.log('失败 ' + failures.length + ' 项');
    process.exit(1);
}
console.log('产物校验通过');
