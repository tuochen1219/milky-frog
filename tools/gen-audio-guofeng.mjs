// 国风芯片音合成器：五声音阶 + 编钟/竹笛/古筝/大鼓，保留原音效时长与节奏骨架
// 用法：node tools/gen-audio-guofeng.mjs [输出目录]
// 编码走 @ffmpeg-installer/ffmpeg 自带二进制（无需系统装 lame）
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import os from 'node:os';

const require = createRequire(import.meta.url);
const FFMPEG = require('@ffmpeg-installer/ffmpeg').path;

const SR = 44100;
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(process.argv[2] || path.join(ROOT, '../tools/audio-guofeng-preview'));
fs.mkdirSync(OUT_DIR, { recursive: true });
const TMP = os.tmpdir();

const mtof = n => 440 * 2 ** ((n - 69) / 12);
let seed = 67890;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;

// 五声音阶：宫商角徵羽（相对主音的半音数）
const PENTA = [0, 2, 4, 7, 9];
// 音级 -> MIDI，deg 可为任意整数（0=宫 1=商 2=角 3=徵 4=羽，5=高八度宫）
const P = (deg, oct = 4) => 12 * (oct + 1 + Math.floor(deg / 5)) + PENTA[((deg % 5) + 5) % 5];
// 把任意 MIDI 吸附到以 60 为主音的五声音阶
function pent(n) {
    const base = 60 + 12 * Math.round((n - 60) / 12);
    let best = base, bd = 1e9;
    for (const p of PENTA) for (const o of [-12, 0, 12]) {
        const c = base + p + o, d = Math.abs(n - c);
        if (d < bd) { bd = d; best = c; }
    }
    return mtof(best);
}

function wave(type, ph, duty = 0.5) {
    const p = ph - Math.floor(ph);
    switch (type) {
        case 'square': return p < duty ? 0.6 : -0.6;
        case 'tri': return p < 0.5 ? 4 * p - 1 : 3 - 4 * p;
        case 'saw': return 2 * p - 1;
        case 'sine': return Math.sin(p * Math.PI * 2);
    }
    return 0;
}

function note(buf, t0, dur, freq, o = {}) {
    const { type = 'square', vol = 0.3, duty = 0.5, a = 0.004, d = 0, s = 1, r = 0.03, vib = 0, wrap = false } = o;
    const n = Math.floor((dur + r) * SR), i0 = Math.floor(t0 * SR);
    let ph = 0;
    for (let i = 0; i < n; i++) {
        const t = i / SR;
        let env;
        if (t < a) env = t / a;
        else if (t < a + d) env = 1 - (1 - s) * ((t - a) / d);
        else if (t < dur) env = s;
        else env = s * (1 - (t - dur) / r);
        const f = (typeof freq === 'function' ? freq(t) : freq) * (vib ? 1 + Math.sin(t * 2 * Math.PI * 5.5) * vib * Math.min(1, t * 4) : 1);
        ph += f / SR;
        let idx = i0 + i;
        if (wrap) idx %= buf.length;
        else if (idx >= buf.length) break;
        buf[idx] += wave(type, ph, duty) * env * vol;
    }
}

function noise(buf, t0, dur, o = {}) {
    const { vol = 0.3, rate = 8000, rateEnd = rate, decay = 8, a = 0.001, wrap = false } = o;
    const n = Math.floor(dur * SR), i0 = Math.floor(t0 * SR);
    let v = 0, acc = 1;
    for (let i = 0; i < n; i++) {
        const t = i / SR;
        const rt = rate + (rateEnd - rate) * (t / dur);
        acc += rt / SR;
        if (acc >= 1) { acc -= 1; v = rnd(); }
        const env = Math.min(1, t / a) * Math.exp(-t * decay);
        let idx = i0 + i;
        if (wrap) idx %= buf.length;
        else if (idx >= buf.length) break;
        buf[idx] += v * env * vol;
    }
}

const sweep = (f0, f1, dur) => t => f0 * (f1 / f0) ** Math.min(1, t / dur);
const B = sec => new Float32Array(Math.ceil(sec * SR));

// ---------------- 国风音色 ----------------
// 古筝/琵琶拨弦：快起音、指数衰减、带二次泛音
function pluck(buf, t0, dur, freq, o = {}) {
    const { vol = 0.3, bright = 1 } = o;
    const n = Math.floor(Math.min(dur, buf.length / SR - t0) * SR), i0 = Math.floor(t0 * SR);
    let p1 = 0, p2 = 0;
    for (let i = 0; i < n; i++) {
        const t = i / SR;
        const env = Math.min(1, t / 0.002) * Math.exp(-t * 4.5 / dur);
        p1 += freq / SR; p2 += freq * 2.01 / SR;
        const v = wave('tri', p1) * 0.6 + Math.sin(p2 * 2 * Math.PI) * 0.22 * bright + wave('saw', p1) * 0.12 * bright;
        buf[i0 + i] += v * env * vol;
    }
}
// 编钟/铃：基频 + 非谐波泛音，长衰减
function bell(buf, t0, dur, freq, o = {}) {
    const { vol = 0.25 } = o;
    const n = Math.floor(Math.min(dur, buf.length / SR - t0) * SR), i0 = Math.floor(t0 * SR);
    let p1 = 0, p2 = 0, p3 = 0;
    for (let i = 0; i < n; i++) {
        const t = i / SR;
        const env = Math.min(1, t / 0.003) * Math.exp(-t * 3 / dur);
        p1 += freq / SR; p2 += freq * 2.76 / SR; p3 += freq * 5.4 / SR;
        const v = Math.sin(p1 * 2 * Math.PI) * 0.5 + Math.sin(p2 * 2 * Math.PI) * 0.3 + Math.sin(p3 * 2 * Math.PI) * 0.14;
        buf[i0 + i] += v * env * vol;
    }
}
// 竹笛：正弦为主 + 轻颤音 + 柔和起落
function flute(buf, t0, dur, freq, o = {}) {
    const { vol = 0.3, vib = 0.006 } = o;
    const n = Math.floor(Math.min(dur, buf.length / SR - t0) * SR), i0 = Math.floor(t0 * SR);
    let ph = 0;
    for (let i = 0; i < n; i++) {
        const t = i / SR;
        const env = Math.max(0, Math.min(1, t / 0.02) * Math.min(1, (dur - t) / 0.06));
        ph += freq * (1 + Math.sin(t * 2 * Math.PI * 5) * vib) / SR;
        const v = Math.sin(ph * 2 * Math.PI) * 0.82 + Math.sin(ph * 4 * Math.PI) * 0.1;
        buf[i0 + i] += v * env * vol;
    }
}
// 大鼓
function drum(buf, t0, o = {}) {
    const { vol = 0.6, lo = 40, hi = 160, dur = 0.18 } = o;
    note(buf, t0, dur, sweep(hi, lo, dur), { type: 'sine', vol, r: 0.02 });
    noise(buf, t0, 0.05, { vol: vol * 0.22, rate: 2000, decay: 60 });
}
// 木鱼/梆子
function wood(buf, t0, o = {}) {
    const { vol = 0.35 } = o;
    note(buf, t0, 0.035, 900, { type: 'tri', vol: vol * 0.5, r: 0.008 });
    noise(buf, t0, 0.022, { vol: vol * 0.4, rate: 6000, decay: 120 });
}
// 镲
function cymbal(buf, t0, o = {}) {
    const { vol = 0.2, dur = 0.25 } = o;
    noise(buf, t0, dur, { vol, rate: 9000, decay: 12 });
}

function save(name, buf, kbps = 96) {
    let peak = 0;
    for (const v of buf) peak = Math.max(peak, Math.abs(v));
    const g = peak > 0.95 ? 0.95 / peak : 1;
    const pcm = Buffer.alloc(buf.length * 2);
    for (let i = 0; i < buf.length; i++) pcm.writeInt16LE(Math.round(Math.tanh(buf[i] * g) * 32000), i * 2);
    const hdr = Buffer.alloc(44);
    hdr.write('RIFF', 0); hdr.writeUInt32LE(36 + pcm.length, 4); hdr.write('WAVE', 8);
    hdr.write('fmt ', 12); hdr.writeUInt32LE(16, 16); hdr.writeUInt16LE(1, 20); hdr.writeUInt16LE(1, 22);
    hdr.writeUInt32LE(SR, 24); hdr.writeUInt32LE(SR * 2, 28); hdr.writeUInt16LE(2, 32); hdr.writeUInt16LE(16, 34);
    hdr.write('data', 36); hdr.writeUInt32LE(pcm.length, 40);
    const wav = path.join(TMP, `gf_${name}.wav`);
    fs.writeFileSync(wav, Buffer.concat([hdr, pcm]));
    execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-i', wav, '-codec:a', 'libmp3lame', '-b:a', kbps + 'k', path.join(OUT_DIR, name + '.mp3')]);
    fs.unlinkSync(wav);
    console.log('  ' + name + '.mp3', (buf.length / SR).toFixed(2) + 's');
}

// ------------------------------------------------------------------ 音效（时长与原版一致）
const SFX = {
    hit() { const b = B(0.09); wood(b, 0, { vol: 0.5 }); note(b, 0, 0.05, sweep(260, 80, 0.05), { type: 'tri', vol: 0.3, r: 0.01 }); return b; },
    kill() { const b = B(0.16); bell(b, 0, 0.15, pent(76), { vol: 0.38 }); drum(b, 0, { vol: 0.4, dur: 0.12 }); return b; },
    crit() { const b = B(0.22); cymbal(b, 0, { vol: 0.26, dur: 0.18 }); bell(b, 0, 0.2, pent(84), { vol: 0.3 }); drum(b, 0, { vol: 0.5, dur: 0.15 }); return b; },
    combo() { const b = B(0.7); [0, 1, 2, 3, 4].forEach((d, i) => pluck(b, i * 0.06, 0.12, mtof(P(d, 5)), { vol: 0.25 })); bell(b, 0.3, 0.4, mtof(P(4, 5)), { vol: 0.22 }); cymbal(b, 0, { vol: 0.1, dur: 0.3 }); return b; },
    fire() { const b = B(0.3); noise(b, 0, 0.28, { vol: 0.35, rate: 2000, rateEnd: 600, decay: 7, a: 0.02 }); note(b, 0, 0.2, sweep(300, 120, 0.2), { type: 'saw', vol: 0.12, r: 0.05 }); return b; },
    throw() { const b = B(0.16); noise(b, 0, 0.14, { vol: 0.25, rate: 4000, rateEnd: 9000, decay: 15, a: 0.02 }); return b; },
    splash() { const b = B(0.4); noise(b, 0, 0.35, { vol: 0.32, rate: 9000, rateEnd: 2500, decay: 9 }); flute(b, 0, 0.12, pent(79), { vol: 0.2 }); return b; },
    boom() { const b = B(0.6); drum(b, 0, { vol: 0.8, dur: 0.5, hi: 180, lo: 35 }); noise(b, 0, 0.5, { vol: 0.55, rate: 3500, rateEnd: 250, decay: 6 }); return b; },
    freeze() { const b = B(0.7); for (let i = 0; i < 6; i++) bell(b, i * 0.04, 0.22, pent(88 + (i % 3) * 4), { vol: 0.16 }); noise(b, 0, 0.5, { vol: 0.18, rate: 14000, rateEnd: 6000, decay: 5 }); return b; },
    zap() { const b = B(0.35); noise(b, 0, 0.3, { vol: 0.45, rate: 16000, rateEnd: 3000, decay: 8 }); note(b, 0, 0.25, t => 400 + Math.sin(t * 300) * 200, { type: 'square', duty: 0.25, vol: 0.12, r: 0.05 }); return b; },
    pew() { const b = B(0.08); pluck(b, 0, 0.06, pent(84), { vol: 0.28 }); return b; },
    power() { const b = B(0.7); [0, 1, 2, 3, 4, 5].forEach((d, i) => pluck(b, i * 0.07, 0.14, mtof(P(d, 4)), { vol: 0.2 })); bell(b, 0.35, 0.35, mtof(P(3, 5)), { vol: 0.25 }); return b; },
    card() { const b = B(0.9); [0, 2, 3, 4].forEach((d, i) => bell(b, i * 0.08, 0.5, mtof(P(d, 5)), { vol: 0.22 })); noise(b, 0, 0.4, { vol: 0.06, rate: 12000, decay: 4 }); return b; },
    achieve() { const b = B(1.3); [0, 1, 2, 4].forEach((d, i) => pluck(b, i * 0.1, 0.14, mtof(P(d, 5)), { vol: 0.25 })); [4, 5, 6].forEach(d => bell(b, 0.45, 0.8, mtof(P(d, 5)), { vol: 0.16 })); return b; },
    croak() { // 奶蛙"呱"：核心辨识度，保留原声
        const b = B(0.45);
        for (const [t0, f0] of [[0, 230], [0.17, 190]]) {
            note(b, t0, 0.12, t => f0 * (1 - t * 1.6) + Math.sin(t * 2 * Math.PI * 38) * 18, { type: 'saw', vol: 0.32, a: 0.008, r: 0.04 });
            note(b, t0, 0.12, t => f0 * 2.02 * (1 - t * 1.6), { type: 'square', duty: 0.3, vol: 0.08, a: 0.008, r: 0.04 });
            noise(b, t0, 0.05, { vol: 0.12, rate: 3000, decay: 40 });
        }
        return b;
    },
    roar() { const b = B(1.6); note(b, 0, 1.3, t => 70 + Math.sin(t * 30) * 8 - t * 20, { type: 'saw', vol: 0.45, a: 0.08, r: 0.3 }); note(b, 0, 1.3, t => 105 + Math.sin(t * 23) * 10 - t * 30, { type: 'square', vol: 0.18, a: 0.08, r: 0.3 }); noise(b, 0, 1.4, { vol: 0.35, rate: 1500, rateEnd: 400, decay: 1.5, a: 0.1 }); drum(b, 0, { vol: 0.4, dur: 0.4 }); return b; },
    slam() { const b = B(0.7); drum(b, 0, { vol: 0.95, dur: 0.6, hi: 130, lo: 30 }); noise(b, 0, 0.6, { vol: 0.45, rate: 2500, rateEnd: 300, decay: 5 }); return b; },
    eshot() { const b = B(0.14); pluck(b, 0, 0.1, pent(72), { vol: 0.3 }); noise(b, 0, 0.05, { vol: 0.1, rate: 8000, decay: 40 }); return b; },
    dash() { const b = B(0.35); noise(b, 0, 0.3, { vol: 0.5, rate: 1200, rateEnd: 9000, decay: 6, a: 0.04 }); note(b, 0, 0.2, sweep(200, 600, 0.2), { type: 'saw', vol: 0.12, r: 0.05 }); return b; },
    laser() { const b = B(2.8); note(b, 0, 1.0, sweep(200, 900, 1.0), { type: 'square', duty: 0.25, vol: 0.12, r: 0.02 }); note(b, 1.0, 1.6, t => 140 + Math.sin(t * 60) * 20, { type: 'saw', vol: 0.3, r: 0.2 }); noise(b, 1.0, 1.7, { vol: 0.3, rate: 6000, decay: 0.8 }); return b; },
    teleport() { const b = B(0.5); [4, 3, 2, 1].forEach((d, i) => bell(b, i * 0.05, 0.3, mtof(P(d, 5)), { vol: 0.2 })); noise(b, 0, 0.3, { vol: 0.12, rate: 12000, rateEnd: 2000, decay: 8 }); return b; },
    bigkill() { const b = B(1.4); drum(b, 0, { vol: 0.85, dur: 1.0, hi: 160, lo: 30 }); bell(b, 0.1, 1.0, mtof(P(0, 5)), { vol: 0.3 }); noise(b, 0, 1.2, { vol: 0.6, rate: 4000, rateEnd: 300, decay: 3.5 }); return b; },
    whip() { const b = B(0.2); noise(b, 0, 0.18, { vol: 0.4, rate: 2000, rateEnd: 12000, decay: 14, a: 0.05 }); return b; },
    shoot() { const b = B(0.12); pluck(b, 0, 0.09, pent(86), { vol: 0.3 }); return b; },
    knife() { const b = B(0.1); noise(b, 0, 0.08, { vol: 0.3, rate: 14000, decay: 30 }); pluck(b, 0, 0.04, pent(91), { vol: 0.15 }); return b; },
    axe() { const b = B(0.2); note(b, 0, 0.15, sweep(320, 140, 0.15), { type: 'tri', vol: 0.5, r: 0.03 }); wood(b, 0, { vol: 0.2 }); noise(b, 0, 0.15, { vol: 0.12, rate: 3000, decay: 15 }); return b; },
    lightning() { const b = B(0.5); noise(b, 0, 0.45, { vol: 0.55, rate: 9000, rateEnd: 600, decay: 7 }); note(b, 0, 0.3, sweep(90, 40, 0.3), { type: 'sine', vol: 0.35, r: 0.1 }); return b; },
    gem() { const b = B(0.09); bell(b, 0, 0.05, mtof(P(3, 5)), { vol: 0.28 }); bell(b, 0.03, 0.06, mtof(P(4, 5)), { vol: 0.28 }); return b; },
    coin() { const b = B(0.4); bell(b, 0, 0.18, mtof(P(3, 5)), { vol: 0.3 }); bell(b, 0.06, 0.2, mtof(P(4, 5)), { vol: 0.3 }); return b; },
    levelup() { const b = B(0.8); [0, 1, 2, 3, 4].forEach((d, i) => pluck(b, i * 0.07, 0.12, mtof(P(d, 5)), { vol: 0.25 })); bell(b, 0.35, 0.45, mtof(P(4, 5)), { vol: 0.25 }); pluck(b, 0.35, 0.45, mtof(P(2, 4)), { vol: 0.3 }); return b; },
    hurt() { const b = B(0.22); [2, 1, 0].forEach((d, i) => pluck(b, i * 0.05, 0.1, mtof(P(d, 4)), { vol: 0.25 })); noise(b, 0, 0.12, { vol: 0.22, rate: 3000, decay: 20 }); return b; },
    chest() { const b = B(1.3); [0, 1, 2, 3].forEach((d, i) => pluck(b, i * 0.1, 0.12, mtof(P(d, 5)), { vol: 0.25 })); [0, 2, 3, 4].forEach(d => bell(b, 0.42, 0.6, mtof(P(d, 5)), { vol: 0.14 })); pluck(b, 0.42, 0.6, mtof(P(0, 3)), { vol: 0.35 }); return b; },
    evolve() { const b = B(1.6); for (let i = 0; i < 10; i++) pluck(b, 0.1 + i * 0.09, 0.08, mtof(P(i % 5, 5)), { vol: 0.18 }); [0, 1, 2, 4].forEach((d, i) => bell(b, 0.95 + i * 0.05, 0.6, mtof(P(d, 5)), { vol: 0.15 })); note(b, 0, 0.9, sweep(300, 1600, 0.9), { type: 'square', duty: 0.25, vol: 0.1, r: 0.05 }); return b; },
    click() { const b = B(0.05); wood(b, 0, { vol: 0.35 }); return b; },
    boss() { const b = B(1.7); for (let i = 0; i < 6; i++) { drum(b, i * 0.25, { vol: 0.4, dur: 0.2 }); bell(b, i * 0.25, 0.2, mtof(P(i % 2 ? 1 : 0, 3)), { vol: 0.18 }); } bell(b, 0, 1.5, mtof(P(0, 2)), { vol: 0.35 }); return b; },
    heal() { const b = B(0.4); [0, 1, 2, 4].forEach((d, i) => bell(b, i * 0.06, 0.3, mtof(P(d, 5)), { vol: 0.28 })); return b; },
    gameover() { const b = B(2.2); [4, 3, 2, 0].forEach((d, i) => flute(b, i * 0.4, 0.38, mtof(P(d, 4)), { vol: 0.35 })); bell(b, 1.6, 0.6, mtof(P(0, 2)), { vol: 0.35 }); return b; },
    win() { const b = B(2.4); const mel = [[0, 0.15], [0, 0.15], [0, 0.15], [0, 0.45], [4, 0.45], [3, 0.45], [0, 0.3], [3, 0.15], [4, 0.9]]; let t = 0; for (const [d, dur] of mel) { pluck(b, t, dur * 0.9, mtof(P(d, 5)), { vol: 0.28 }); t += dur; } bell(b, 0, 2.0, mtof(P(0, 3)), { vol: 0.25 }); return b; },
    revive() { const b = B(1.2); [0, 1, 2, 3, 4].forEach((d, i) => bell(b, i * 0.1, 0.5, mtof(P(d, 5)), { vol: 0.22 })); note(b, 0, 0.8, sweep(200, 1200, 0.8), { type: 'sine', vol: 0.2, r: 0.1 }); return b; },
    start() { const b = B(0.7); drum(b, 0, { vol: 0.5, dur: 0.3 }); [0, 2, 4].forEach((d, i) => pluck(b, 0.25 + i * 0.08, 0.4, mtof(P(d, 4)), { vol: 0.25 })); noise(b, 0, 0.25, { vol: 0.2, rate: 1500, rateEnd: 9000, decay: 6, a: 0.1 }); return b; },
    beam() { // 棱镜激光：短促啾声，与光束动画同步，保留原声
        const b = B(0.2);
        note(b, 0, 0.12, sweep(1800, 900, 0.12), { type: 'sine', vol: 0.22, a: 0.002, r: 0.05 });
        note(b, 0, 0.1, sweep(3600, 1800, 0.1), { type: 'square', duty: 0.125, vol: 0.04, r: 0.03 });
        noise(b, 0, 0.12, { vol: 0.06, rate: 18000, rateEnd: 9000, decay: 30 });
        return b;
    },
    faint() { const b = B(1.0); [4, 2, 0].forEach((d, i) => pluck(b, i * 0.16, 0.14, mtof(P(d, 5)), { vol: 0.2 })); note(b, 0.5, 0.35, sweep(300, 90, 0.35), { type: 'tri', vol: 0.35, r: 0.1 }); noise(b, 0.5, 0.3, { vol: 0.12, rate: 3000, rateEnd: 800, decay: 6 }); return b; },
};

// ------------------------------------------------------------------ 背景音乐（五声音级编曲）
function bgmBattle() {
    const bpm = 150, st = 60 / bpm / 4, bars = 16, len = bars * 16 * st;
    const b = new Float32Array(Math.round(len * SR));
    const roots = [0, 4, 2, 3, 0, 4, 2, 3, 1, 0, 3, 2, 4, 3, 2, 0];
    const H = 'h', R = '-';
    const lead = [
        [3, R, 4, R, 5, R, 4, 3], [3, H, H, H, 1, H, 3, 4], [2, R, 4, R, 5, R, 6, 5], [4, H, H, H, 3, H, 2, 3],
        [3, R, 4, R, 5, R, 4, 3], [3, H, H, H, 1, H, 3, 4], [2, R, 4, R, 5, R, 6, 5], [4, H, 4, H, 3, H, 2, H],
        [4, R, 5, R, 7, H, 6, 5], [5, H, H, H, 3, H, 1, 3], [3, R, 5, R, 7, H, 6, 5], [7, H, H, H, H, H, 4, H],
        [6, 5, 4, 3, 1, H, 3, H], [3, 4, 5, H, 6, H, 5, H], [5, H, 7, H, 9, H, 7, H], [5, H, H, H, H, H, R, R],
    ];
    for (let bar = 0; bar < bars; bar++) {
        const t0 = bar * 16 * st, r = roots[bar];
        for (let i = 0; i < 8; i++) pluck(b, t0 + i * 2 * st, st * 1.6, mtof(P(r + (i % 2 ? 5 : 0), 2)), { vol: 0.4 });
        for (let i = 0; i < 16; i++) {
            const t = t0 + i * st;
            if (i === 0 || i === 8 || (i === 10 && bar % 2)) drum(b, t, { vol: 0.5, dur: 0.1, hi: 150, lo: 40 });
            if (i === 4 || i === 12) cymbal(b, t, { vol: 0.2, dur: 0.14 });
            if (i % 2 === 0) wood(b, t, { vol: 0.1 });
        }
        const ph = lead[bar];
        for (let i = 0; i < 8; i++) {
            const d = ph[i];
            if (d === H || d === R) continue;
            let n = 1; while (i + n < 8 && ph[i + n] === H) n++;
            pluck(b, t0 + i * 2 * st, n * 2 * st * 0.92, mtof(P(d, 5)), { vol: 0.3 });
        }
    }
    return b;
}

function bgmMenu() {
    const bpm = 84, e8 = 60 / bpm / 2, bars = 8, len = bars * 8 * e8;
    const b = new Float32Array(Math.round(len * SR));
    const chords = [[4, 1, 3], [2, 4, 1], [3, 0, 2], [1, 3, 0], [0, 2, 4], [2, 4, 1], [3, 0, 2], [3, 0, 2]];
    const mel = [[4, '-', 3, '-', 2, 4, 3, 2], [1, '-', 2, '-', 3, 1, 2, 3], [3, '-', 4, '-', 5, 4, 3, 2], [2, 3, 4, '-', 3, 2, 1, '-'], [0, '-', 2, '-', 4, 3, 2, 1], [2, '-', 3, '-', 4, 2, 1, 2], [3, '-', 5, '-', 4, 3, 2, 1], [4, 3, 2, 1, 0, '-', '-', '-']];
    for (let bar = 0; bar < bars; bar++) {
        const t0 = bar * 8 * e8, ch = chords[bar];
        pluck(b, t0, 8 * e8 * 0.95, mtof(P(ch[0] - 5, 3)), { vol: 0.25 });
        for (const d of ch) pluck(b, t0, 8 * e8 * 0.9, mtof(P(d, 4)), { vol: 0.1, bright: 0.5 });
        const ph = mel[bar];
        for (let i = 0; i < 8; i++) if (ph[i] !== '-') flute(b, t0 + i * e8, e8 * 0.9, mtof(P(ph[i], 5)), { vol: 0.28 });
        if (bar % 2 === 0) bell(b, t0 + 4 * e8, 2 * e8, mtof(P(ch[2] + 5, 5)), { vol: 0.12 });
    }
    return b;
}

function bgmBoss() {
    const bpm = 168, st = 60 / bpm / 4, bars = 8, len = bars * 16 * st;
    const b = new Float32Array(Math.round(len * SR));
    const roots = [4, 4, 0, 0, 2, 2, 3, 1];
    for (let bar = 0; bar < bars; bar++) {
        const t0 = bar * 16 * st, r = roots[bar];
        for (let i = 0; i < 16; i++) {
            const t = t0 + i * st;
            pluck(b, t, st * 0.7, mtof(P(r + (i % 4 === 3 ? 5 : 0), 2)), { vol: 0.42 });
            if (i % 4 === 0) drum(b, t, { vol: 0.55, dur: 0.09, hi: 160, lo: 40 });
            if (i % 8 === 4) cymbal(b, t, { vol: 0.24, dur: 0.14 });
            if (i % 2 === 0) wood(b, t, { vol: 0.08 });
        }
        const riff = [0, 1, 0, 3, 0, 4, 3, 1];
        for (let i = 0; i < 8; i++) {
            const d = riff[(i + bar) % 8];
            bell(b, t0 + i * 2 * st, st * 1.7, mtof(P(r + d + 5, 5)), { vol: 0.14 });
            pluck(b, t0 + i * 2 * st, st * 1.7, mtof(P(r + d + 10, 5)), { vol: 0.08 });
        }
    }
    return b;
}

console.log('国风音效生成 →', OUT_DIR);
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null;
for (const k in SFX) if (!ONLY || ONLY.includes(k)) save(k, SFX[k](), 96);
if (ONLY) process.exit(0);
console.log('国风背景音乐');
save('bgm_battle', bgmBattle(), 64);
save('bgm_menu', bgmMenu(), 64);
save('bgm_boss', bgmBoss(), 64);
console.log('完成，共', Object.keys(SFX).length + 3, '个音频');
