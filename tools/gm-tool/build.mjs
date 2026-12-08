// 构建 GM 配置台：把解析器 + 源码快照 + 图集引擎 + 图集快照内联进 template.html，
// 产出单文件 GM配置台.html（双击即用、离线、可发给策划）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const scripts = path.join(root, 'assets/scripts');
const files = ['Defs.ts', 'AdConfig.ts', 'SocialConfig.ts', 'GameRoot.ts', 'Legal.ts'];

const sources = {};
for (const f of files) sources[f] = fs.readFileSync(path.join(scripts, f), 'utf8');

const parser = fs.readFileSync(path.join(here, 'gm-parser.js'), 'utf8');

// 图集引擎：把 PixelArt.ts 打成浏览器 IIFE，暴露 window.ArtEngine
// （allSprites / buildAtlas / PixelCanvas 都在这里，派生帧重算逻辑随之一并内联）
const engineOut = path.join(here, '_engine.tmp.js');
execFileSync('npx', ['-y', 'esbuild@0.23', path.join(scripts, 'PixelArt.ts'),
  '--bundle', '--platform=browser', '--format=iife', '--global-name=ArtEngine',
  '--outfile=' + engineOut, '--log-level=warning'], { cwd: root, stdio: 'inherit', shell: true });
const engine = fs.readFileSync(engineOut, 'utf8');
fs.unlinkSync(engineOut);

// 图集快照：atlas.png（base64）+ frames.json，供素材页展示缩略图并作为打包底图
const artDir = path.join(root, 'assets/resources/art');
const atlasB64 = fs.readFileSync(path.join(artDir, 'atlas.png')).toString('base64');
const framesJson = fs.readFileSync(path.join(artDir, 'frames.json'), 'utf8');

let tpl = fs.readFileSync(path.join(here, 'template.html'), 'utf8');

// 源码里的 </script> 需要转义，避免提前闭合内联脚本
const srcJson = JSON.stringify(sources).replace(/<\/script/gi, '<\\/script');
tpl = tpl.replace('__SOURCES__', () => srcJson);
tpl = tpl.replace('__PARSER__', () => parser.replace(/<\/script/gi, '<\\/script'));
tpl = tpl.replace('__ART_ENGINE__', () => engine.replace(/<\/script/gi, '<\\/script'));
tpl = tpl.replace('__ATLAS_B64__', () => atlasB64);
tpl = tpl.replace('__FRAMES_JSON__', () => framesJson.replace(/<\/script/gi, '<\\/script'));

const out = path.join(here, 'GM配置台.html');
fs.writeFileSync(out, tpl, 'utf8');
console.log('已生成:', out);
console.log('大小:', (Buffer.byteLength(tpl, 'utf8') / 1024).toFixed(1), 'KB');
console.log('内联源码:', files.join(', '));
console.log('图集引擎:', (engine.length / 1024).toFixed(1), 'KB');
console.log('图集快照:', (atlasB64.length / 1024).toFixed(1), 'KB (base64)');
