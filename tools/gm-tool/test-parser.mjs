import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const GMParse = require('./gm-parser.js');

const defs = fs.readFileSync('D:/Game/dev/milky-frog/assets/scripts/Defs.ts', 'utf8');
const decls = GMParse.parseDeclarations(defs);

console.log('解析到的顶层 const 数量:', Object.keys(decls).length);
const expected = ['PX','HERO_SCALE','ENEMIES','WAVES','MONSTER_INFO','BOSS_SCHEDULE','SWARM_TIMES','WIN_TIME','STAGES','EVENTS','EVENT','BLOOD_MOON','MAX_ENEMIES','WEAPONS','BASE_STATS','PASSIVES','MAX_WEAPONS','MAX_PASSIVES','WEAPON_MAX_LEVEL','EVOLUTIONS','CHARGE_DESC','CHARACTERS','POWERUPS','BLESSINGS','ACHIEVEMENTS','ENDLESS_BOSS_INTERVAL','DAILY_MODS','DAILY_GOAL','DAILY_REWARD','PICKUP_INFO','BRAZIER_DROPS','BUFF_DROPS','EPIC_TIME','EPICS','SIGNIN_REWARDS','QUEST_POOL','QUEST_BONUS'];
const missing = expected.filter(k => !decls[k]);
console.log('缺失的常量:', missing.length ? missing.join(', ') : '无');

// 逐常量打印根类型与标量数
for (const k of expected) {
  if (!decls[k]) continue;
  const d = decls[k];
  const flat = GMParse.flatten(d.node);
  const editable = flat.filter(f => f.editable).length;
  console.log(`  ${k.padEnd(22)} root=${d.node.t.padEnd(5)} leaf=${String(flat.length).padStart(4)} editable=${String(editable).padStart(4)}  [${d.valueStart},${d.valueEnd}]`);
}

// --- 验证偏移正确性：每个可编辑标量在原文切片应与 raw 对应 ---
let bad = 0;
for (const k of expected) {
  if (!decls[k]) continue;
  for (const f of GMParse.flatten(decls[k].node)) {
    if (!f.editable) continue;
    const slice = defs.slice(f.node.start, f.node.end);
    const expect = f.node.t === 'str'
      ? GMParse.encodeString(f.node.value, f.node.quote)
      : f.node.raw;
    if (slice !== expect) {
      if (bad < 8) console.log('  偏移不符:', k, f.path, JSON.stringify(slice), '!=', JSON.stringify(expect));
      bad++;
    }
  }
}
console.log('偏移校验失败数:', bad);

// --- 验证写回：只改 rat.hp 与 WIN_TIME，其余字节不变 ---
const ratHp = decls.ENEMIES.node.entries.find(e => e.key === 'rat').value.entries.find(e => e.key === 'hp').value;
const edits = [
  { start: ratHp.start, end: ratHp.end, text: GMParse.serializeValue(ratHp, 999) },
  { start: decls.WIN_TIME.node.start, end: decls.WIN_TIME.node.end, text: GMParse.serializeValue(decls.WIN_TIME.node, 500) },
];
const out = GMParse.applyEdits(defs, edits);
console.log('写回后长度变化:', out.length - defs.length);
console.log('写回含 rat hp:999:', /rat:\s*\{[^}]*hp:\s*999/.test(out));
console.log('写回含 WIN_TIME = 500:', /WIN_TIME\s*=\s*500/.test(out));

// 还原后应与原文完全一致（用同样的 raw 写回）
const edits2 = [
  { start: ratHp.start, end: ratHp.end, text: ratHp.raw },
  { start: decls.WIN_TIME.node.start, end: decls.WIN_TIME.node.end, text: decls.WIN_TIME.node.raw },
];
const out2 = GMParse.applyEdits(defs, edits2);
console.log('原样写回与原文一致:', out2 === defs);

// --- 验证字符串转义：MONSTER_INFO.mimic.desc 含中文和标点 ---
const mimicDesc = decls.MONSTER_INFO.node.entries.find(e => e.key === 'mimic').value.entries.find(e => e.key === 'desc').value;
console.log('mimic.desc 解码:', mimicDesc.value);
const re = GMParse.encodeString(mimicDesc.value, mimicDesc.quote);
console.log('mimic.desc 重编码与原文一致:', re === defs.slice(mimicDesc.start, mimicDesc.end));

// --- 验证数组 of tuple：BRAZIER_DROPS ---
const bd = decls.BRAZIER_DROPS.node;
console.log('BRAZIER_DROPS 项数:', bd.items.length, '首项类型:', bd.items[0].t, '首项值:', bd.items[0].items[0].value, bd.items[0].items[1].value);

// --- 验证其它配置文件 ---
for (const f of ['AdConfig.ts','SocialConfig.ts','GameRoot.ts','Legal.ts']) {
  const txt = fs.readFileSync('D:/Game/dev/milky-frog/assets/scripts/' + f, 'utf8');
  const dd = GMParse.parseDeclarations(txt);
  console.log(`${f}: 解析 ${Object.keys(dd).length} 个 const -> ${Object.keys(dd).join(', ')}`);
}

console.log('\n结论:', (missing.length === 0 && bad === 0 && out2 === defs && re === defs.slice(mimicDesc.start, mimicDesc.end)) ? '全部通过' : '存在问题');
