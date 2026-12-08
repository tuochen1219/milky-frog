import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const GM = require('./gm-parser.js');

const scripts = 'D:/Game/dev/milky-frog/assets/scripts/';
const SOURCES = Object.fromEntries(
  ['Defs.ts','AdConfig.ts','SocialConfig.ts','GameRoot.ts','Legal.ts'].map(f=>[f,fs.readFileSync(scripts+f,'utf8')])
);
const decls = {};
for(const f in SOURCES) decls[f]=GM.parseDeclarations(SOURCES[f]);
const getDecl=(f,c)=>decls[f]&&decls[f][c];
function getPath(root,path){
  if(path===''||path==null)return root;
  let node=root;
  for(const seg of String(path).split('.')){
    if(!node)return null;
    if(node.t==='obj'){const e=node.entries.find(x=>x.key===seg);if(!e)return null;node=e.value;}
    else if(node.t==='arr'){const i=Number(seg);if(!isFinite(i)||!node.items[i])return null;node=node.items[i];}
    else return null;
  }
  return node;
}

// 从 template.html 提取 schema（用与 app 相同的定义）
// 这里手动复刻关键表的列路径做验证
const CHECKS = [
  ['Defs.ts','ENEMIES',['name','hp','speed','dmg','xp','color','frames','split','boss','mimic']],
  ['Defs.ts','WAVES',['t','types','interval','batch']],
  ['Defs.ts','BOSS_SCHEDULE',['t','id']],
  ['Defs.ts','WEAPONS',['name','desc','base.damage','base.cooldown','levels']],
  ['Defs.ts','PASSIVES',['name','stat','per','max','mul']],
  ['Defs.ts','EVOLUTIONS',['passive','name','mod']],
  ['Defs.ts','CHARACTERS',['name','cost','bonus','trait','charge']],
  ['Defs.ts','STAGES',['name','hpMul','goldMul','decor','hazard','bossSwap']],
  ['Defs.ts','EVENTS',['name','start','end','badge']],
  ['Defs.ts','POWERUPS',['name','stat','per','cost']],
  ['Defs.ts','BLESSINGS',['name','desc']],
  ['Defs.ts','ACHIEVEMENTS',['name','desc','gold']],
  ['Defs.ts','PICKUP_INFO',['name','desc']],
  ['Defs.ts','BRAZIER_DROPS',['0','1']],
  ['Defs.ts','EPICS',['name','color','desc']],
  ['Defs.ts','DAILY_MODS',['name','desc']],
  ['Defs.ts','QUEST_POOL',['name','stat','n','gold']],
  ['Defs.ts','MONSTER_INFO',['name','desc']],
  ['Defs.ts','CHARGE_DESC',[]],
  ['Defs.ts','BASE_STATS',[]],
  // 扁平对象：字段直接在根节点上，用 '__ROOT__' 标记
  ['AdConfig.ts','AD_CONFIG',['rewarded','interstitial','interstitialEvery','rerollPerRun','debugFake','rewardedByPlace'],'__ROOT__'],
  ['SocialConfig.ts','SOCIAL_CONFIG',['cloudEnv','cloudCollection','gameClub','friendRank'],'__ROOT__'],
];
let fail=0;
for(const [f,c,paths,rootMode] of CHECKS){
  const d=getDecl(f,c);
  if(!d){console.log('缺少常量',f,c);fail++;continue;}
  const root=d.node;
  // 收集所有行，字段在任意行存在即算有效（可选字段并非每行都有）
  let rows=[];
  if(rootMode==='__ROOT__') rows=[root];
  else
  if(root.t==='obj')rows=root.entries.map(e=>e.value);
  else if(root.t==='arr')rows=root.items;
  else rows=[root];
  const bad=[];
  for(const p of paths){
    const ok=rows.some(r=>getPath(r,p)!==null);
    if(!ok) bad.push(p);
  }
  if(paths.length===0 && !rows.length) bad.push('(row)');
  console.log(`${f}:${c}`.padEnd(34), bad.length?('路径缺失: '+bad.join(',')):'OK ('+rows.length+' 行)');
  if(bad.length)fail++;
}

// kv 表验证
const KV=[['Defs.ts',['WIN_TIME','BLOOD_MOON','MAX_ENEMIES','ENDLESS_BOSS_INTERVAL','PX','HERO_SCALE','MAX_WEAPONS','MAX_PASSIVES','WEAPON_MAX_LEVEL','EVENT','EPIC_TIME','DAILY_GOAL','DAILY_REWARD','QUEST_BONUS']],['GameRoot.ts',['GAME_NAME','GAME_SUBTITLE','AGE_RATING','GAME_VERSION','DESIGN_W','DESIGN_H','HEALTH_TIP']],['Legal.ts',['PRIVACY_VER','UPDATED']]];
for(const [f,keys] of KV){
  const missing=keys.filter(k=>!getDecl(f,k.split('.')[0]));
  console.log(`${f} KV 常量`.padEnd(34), missing.length?('缺失: '+missing.join(',')):'OK ('+keys.length+')');
  if(missing.length)fail++;
}

// scalars 表
for(const [f,c] of [['Defs.ts','SWARM_TIMES'],['Defs.ts','BUFF_DROPS'],['Defs.ts','SIGNIN_REWARDS'],['GameRoot.ts','FROG_LINES'],['GameRoot.ts','AGE_TIP']]){
  const d=getDecl(f,c);const n=d&&d.node;
  const ok=n&&(n.t==='arr')&&n.items.length>0;
  console.log(`${f}:${c} scalars`.padEnd(34), ok?`OK (${n.items.length})`:'FAIL');
  if(!ok)fail++;
}

// 端到端：模拟编辑 WEAPONS[0].base.damage 与 AD_CONFIG.debugFake，写回
const w0=decls['Defs.ts'].WEAPONS.node.items[0];
const dmg=getPath(w0,'base.damage');
const dbg=getDecl('AdConfig.ts','AD_CONFIG').node.entries.find(e=>e.key==='debugFake').value;
const e1={f:'Defs.ts',edits:[{start:dmg.start,end:dmg.end,text:GM.serializeValue(dmg,999)}]};
const e2={f:'AdConfig.ts',edits:[{start:dbg.start,end:dbg.end,text:GM.serializeValue(dbg,true)}]};
const out1=GM.applyEdits(SOURCES['Defs.ts'],e1.edits);
const out2=GM.applyEdits(SOURCES['AdConfig.ts'],e2.edits);
console.log('写回 WEAPONS 首武器伤害=999:', /id:\s*'whip'[\s\S]{0,120}damage:\s*999/.test(out1));
console.log('写回 debugFake=true:', /debugFake:\s*true/.test(out2));
console.log('写回未破坏其余结构(长度差):',out1.length-SOURCES['Defs.ts'].length);

console.log('\n结论:',fail===0?'全部通过':(fail+' 项失败'));
