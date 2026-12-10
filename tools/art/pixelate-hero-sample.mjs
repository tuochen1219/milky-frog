// 样板：把新素材 8方向主角降采样+限色成像素风，对齐到统一画布
// 用法: node pixelate-hero-sample.mjs <res目录> <角色编号> [输出PNG]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const BASE = process.argv[2];
const ROLE = process.argv[3] || '0';
const OUT = process.argv[4] || 'tools/art/out/hero-sample-pixel.png';
const GROUP = '【8方向】城内主角奔跑_8个';
const DIRS = ['up', 'leftup', 'rightup', 'down', 'leftdown', 'rightdown', 'left', 'right'];
const TARGET_H = 68;      // 目标像素高度，对齐当前 hero 帧
const MAX_COLORS = 24;    // 限色数，模拟像素风
const CELL = 96;          // 预览每格

function decodePNG(buf) {
  const sig = [137,80,78,71,13,10,26,10];
  for (let i=0;i<8;i++) if (buf[i]!==sig[i]) throw new Error('不是 PNG');
  let off=8,w=0,h=0,depth=0,color=0,inter=0; const idat=[];
  while (off+12<=buf.length){
    const len=buf.readUInt32BE(off); const t=buf.toString('ascii',off+4,off+8);
    const b=buf.subarray(off+8,off+8+len);
    if(t==='IHDR'){w=b.readUInt32BE(0);h=b.readUInt32BE(4);depth=b[8];color=b[9];inter=b[12];}
    else if(t==='IDAT') idat.push(b); else if(t==='IEND') break;
    off+=12+len;
  }
  if(depth!==8||inter!==0) throw new Error('需 8bit 非交错');
  const ch=color===6?4:color===2?3:color===0?1:0; if(!ch) throw new Error('色彩类型 '+color);
  const raw=zlib.inflateSync(Buffer.concat(idat)), stride=w*ch;
  const data=new Uint8Array(w*h*4), prev=new Uint8Array(stride), cur=new Uint8Array(stride); let p=0;
  for(let y=0;y<h;y++){
    const f=raw[p++];
    for(let x=0;x<stride;x++){
      const a=x>=ch?cur[x-ch]:0,b=prev[x],c=x>=ch?prev[x-ch]:0; let v=raw[p++];
      if(f===1)v=(v+a)&255;else if(f===2)v=(v+b)&255;else if(f===3)v=(v+((a+b)>>1))&255;
      else if(f===4){const q=a+b-c,pa=Math.abs(q-a),pb=Math.abs(q-b),pc=Math.abs(q-c);v=(v+(pa<=pb&&pa<=pc?a:pb<=pc?b:c))&255;}
      cur[x]=v;
    }
    for(let x=0;x<w;x++){const si=x*ch,di=(y*w+x)*4;
      if(ch===4){data[di]=cur[si];data[di+1]=cur[si+1];data[di+2]=cur[si+2];data[di+3]=cur[si+3];}
      else {data[di]=data[di+1]=data[di+2]=cur[si];data[di+3]=255;}
    }
    prev.set(cur);
  }
  return {w,h,data};
}

function crc32(buf){let c=-1;for(let i=0;i<buf.length;i++)c=CRC[(c^buf[i])&255]^(c>>>8);return (c^-1)>>>0;}
const CRC=(()=>{const t=new Int32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;t[n]=c;}return t;})();
function chunk(t,d){const l=Buffer.alloc(4);l.writeUInt32BE(d.length,0);const b=Buffer.concat([Buffer.from(t,'ascii'),d]);const c=Buffer.alloc(4);c.writeUInt32BE(crc32(b),0);return Buffer.concat([l,b,c]);}
function encodePNG(w,h,rgba){const stride=w*4,raw=Buffer.alloc((stride+1)*h);
  for(let y=0;y<h;y++){raw[y*(stride+1)]=0;raw.set(rgba.subarray(y*stride,(y+1)*stride),y*(stride+1)+1);}
  const ih=Buffer.alloc(13);ih.writeUInt32BE(w,0);ih.writeUInt32BE(h,4);ih[8]=8;ih[9]=6;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ih),chunk('IDAT',zlib.deflateSync(raw,{level:6})),chunk('IEND',Buffer.alloc(0))]);
}

// 裁透明边 + 降采样(区域取平均) + 中位切分限色
function pixelate(img){
  let x0=img.w,y0=img.h,x1=-1,y1=-1;
  for(let y=0;y<img.h;y++)for(let x=0;x<img.w;x++){if(img.data[(y*img.w+x)*4+3]>16){if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y;}}
  if(x1<0) return {w:0,h:0,data:new Uint8Array(0)};
  const bw=x1-x0+1, bh=y1-y0+1;
  const scale=TARGET_H/bh, tw=Math.max(1,Math.round(bw*scale)), th=TARGET_H;
  const out=new Uint8Array(tw*th*4);
  const sx=bw/tw, sy=bh/th;
  for(let y=0;y<th;y++)for(let x=0;x<tw;x++){
    let r=0,g=0,b=0,asum=0;
    const ax0=x0+Math.floor(x*sx), ax1=Math.min(x1+1,x0+Math.ceil((x+1)*sx));
    const ay0=y0+Math.floor(y*sy), ay1=Math.min(y1+1,y0+Math.ceil((y+1)*sy));
    for(let yy=ay0;yy<ay1;yy++)for(let xx=ax0;xx<ax1;xx++){
      const i=(yy*img.w+xx)*4, al=img.data[i+3]/255;
      r+=img.data[i]*al;g+=img.data[i+1]*al;b+=img.data[i+2]*al;asum+=al;
    }
    const di=(y*tw+x)*4;
    if(asum>0.15){out[di]=r/asum;out[di+1]=g/asum;out[di+2]=b/asum;out[di+3]=Math.min(255,asum/((ax1-ax0)*(ay1-ay0))*255*1.6);}
    else out[di+3]=0;
  }
  return quantize({w:tw,h:th,data:out});
}

function quantize(img){
  const colors=[];
  for(let i=0;i<img.data.length;i+=4){if(img.data[i+3]>40) colors.push([img.data[i],img.data[i+1],img.data[i+2]]);}
  if(!colors.length) return img;
  // 简单中位切分
  let buckets=[colors];
  while(buckets.length<MAX_COLORS){
    let best=-1,bestRange=-1;
    for(let bi=0;bi<buckets.length;bi++){
      const bk=buckets[bi]; if(bk.length<2) continue;
      for(let ch=0;ch<3;ch++){
        let mn=255,mx=0;for(const c of bk){if(c[ch]<mn)mn=c[ch];if(c[ch]>mx)mx=c[ch];}
        if(mx-mn>bestRange){bestRange=mx-mn;best=bi;}
      }
    }
    if(best<0||bestRange<8) break;
    const bk=buckets[best];
    let ch=0,bestR=-1;
    for(let c=0;c<3;c++){let mn=255,mx=0;for(const p of bk){if(p[c]<mn)mn=p[c];if(p[c]>mx)mx=p[c];}if(mx-mn>bestR){bestR=mx-mn;ch=c;}}
    bk.sort((a,b)=>a[ch]-b[ch]);
    const mid=bk.length>>1;
    buckets.splice(best,1,bk.slice(0,mid),bk.slice(mid));
  }
  const pal=buckets.filter(b=>b.length).map(b=>[0,1,2].map(ch=>Math.round(b.reduce((s,p)=>s+p[ch],0)/b.length)));
  const out=new Uint8Array(img.data);
  for(let i=0;i<out.length;i+=4){if(out[i+3]>40){
    const r=img.data[i],g=img.data[i+1],b=img.data[i+2];
    let bi=0,bd=1e9;
    for(let k=0;k<pal.length;k++){const p=pal[k];const d=(r-p[0])**2+(g-p[1])**2+(b-p[2])**2;if(d<bd){bd=d;bi=k;}}
    out[i]=pal[bi][0];out[i+1]=pal[bi][1];out[i+2]=pal[bi][2];
  }}
  return {w:img.w,h:img.h,data:out,palSize:pal.length};
}

const frames=[];
for(const d of DIRS){
  const f=path.join(BASE,GROUP,ROLE,d,d+'_1.png');
  const img=pixelate(decodePNG(fs.readFileSync(f)));
  frames.push({dir:d,img});
  console.log(d, img.w+'x'+img.h, '色数',img.palSize);
}

// 拼预览：上排4方向，下排4方向，白底
const W=DIRS.length*CELL, H=2*CELL;
const canvas=new Uint8Array(W*H*4);
for(let i=0;i<W*H;i++){canvas[i*4]=248;canvas[i*4+1]=248;canvas[i*4+2]=248;canvas[i*4+3]=255;}
frames.forEach((fr,idx)=>{
  const col=idx%4,row=Math.floor(idx/4);
  const img=fr.img;
  const ox=col*CELL+Math.floor((CELL-img.w)/2), oy=row*CELL+Math.floor((CELL-img.h)/2);
  for(let y=0;y<img.h;y++)for(let x=0;x<img.w;x++){
    const a=img.data[(y*img.w+x)*4+3]/255; if(a<0.05)continue;
    const s=(y*img.w+x)*4,d=((oy+y)*W+ox+x)*4;
    canvas[d]=img.data[s]*a+canvas[d]*(1-a);canvas[d+1]=img.data[s+1]*a+canvas[d+1]*(1-a);canvas[d+2]=img.data[s+2]*a+canvas[d+2]*(1-a);canvas[d+3]=255;
  }
});
fs.mkdirSync(path.dirname(OUT),{recursive:true});
fs.writeFileSync(OUT,encodePNG(W,H,canvas));
console.log('写出',OUT);
