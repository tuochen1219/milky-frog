// 临时脚本：把新素材目录里 8 角色 × 8 方向首帧拼成一张预览图
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const BASE = process.argv[2];
const OUT = process.argv[3] || 'tools/art/out/asset-preview.png';
const ROLE = '【8方向】城内主角奔跑_8个';
const DIRS = ['up', 'leftup', 'rightup', 'down', 'leftdown', 'rightdown', 'left', 'right'];
const CELL = 110;

function decodePNG(buf) {
  const sig = [0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a];
  for (let i=0;i<8;i++) if (buf[i]!==sig[i]) throw new Error('不是 PNG');
  let off=8,w=0,h=0,depth=0,color=0,inter=0; const idat=[];
  while (off+12<=buf.length){
    const len=buf.readUInt32BE(off); const type=buf.toString('ascii',off+4,off+8);
    const body=buf.subarray(off+8,off+8+len);
    if(type==='IHDR'){w=body.readUInt32BE(0);h=body.readUInt32BE(4);depth=body[8];color=body[9];inter=body[12];}
    else if(type==='IDAT') idat.push(body); else if(type==='IEND') break;
    off+=12+len;
  }
  if(depth!==8||inter!==0) throw new Error('需 8bit 非交错');
  const ch=color===6?4:color===2?3:color===0?1:0; if(!ch) throw new Error('色彩类型不支持 '+color);
  const raw=zlib.inflateSync(Buffer.concat(idat)); const stride=w*ch;
  const data=new Uint8Array(w*h*4); const prev=new Uint8Array(stride); const cur=new Uint8Array(stride); let p=0;
  for(let y=0;y<h;y++){
    const f=raw[p++];
    for(let x=0;x<stride;x++){
      const a=x>=ch?cur[x-ch]:0,b=prev[x],c=x>=ch?prev[x-ch]:0; let v=raw[p++];
      if(f===1)v=(v+a)&255; else if(f===2)v=(v+b)&255; else if(f===3)v=(v+((a+b)>>1))&255;
      else if(f===4){const q=a+b-c,pa=Math.abs(q-a),pb=Math.abs(q-b),pc=Math.abs(q-c);v=(v+(pa<=pb&&pa<=pc?a:pb<=pc?b:c))&255;}
      else if(f!==0) throw new Error('滤镜 '+f);
      cur[x]=v;
    }
    for(let x=0;x<w;x++){const si=x*ch,di=(y*w+x)*4;
      if(ch===4){data[di]=cur[si];data[di+1]=cur[si+1];data[di+2]=cur[si+2];data[di+3]=cur[si+3];}
      else if(ch===3){data[di]=cur[si];data[di+1]=cur[si+1];data[di+2]=cur[si+2];data[di+3]=255;}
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

const roles=fs.readdirSync(path.join(BASE,ROLE)).filter(x=>fs.statSync(path.join(BASE,ROLE,x)).isDirectory()).sort();
const W=DIRS.length*CELL, H=roles.length*CELL;
const canvas=new Uint8Array(W*H*4);
for(let i=0;i<W*H;i++){canvas[i*4]=245;canvas[i*4+1]=245;canvas[i*4+2]=245;canvas[i*4+3]=255;}
for(let r=0;r<roles.length;r++){
  for(let c=0;c<DIRS.length;c++){
    const f=path.join(BASE,ROLE,roles[r],DIRS[c],DIRS[c]+'_1.png');
    if(!fs.existsSync(f)) continue;
    const img=decodePNG(fs.readFileSync(f));
    const ox=c*CELL+Math.floor((CELL-img.w)/2), oy=r*CELL+Math.floor((CELL-img.h)/2);
    for(let y=0;y<img.h;y++)for(let x=0;x<img.w;x++){
      const s=(y*img.w+x)*4,d=((oy+y)*W+ox+x)*4;
      const a=img.data[s+3]/255;
      canvas[d]=img.data[s]*a+canvas[d]*(1-a);
      canvas[d+1]=img.data[s+1]*a+canvas[d+1]*(1-a);
      canvas[d+2]=img.data[s+2]*a+canvas[d+2]*(1-a);
      canvas[d+3]=255;
    }
  }
}
fs.mkdirSync(path.dirname(OUT),{recursive:true});
fs.writeFileSync(OUT,encodePNG(W,H,canvas));
console.log('写出',OUT,W+'x'+H,'角色:',roles.join(','),'方向:',DIRS.join(','));
