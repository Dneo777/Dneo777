const sharp = require("sharp");
const W = 1080, MX = 84;
const MAXW = W - MX * 2 - 20;
const SIGNATURE = process.env.IG_SIGNATURE || "Dieison Souza";
const BLACK = "'Fira Sans Black','Fira Sans',Arial,sans-serif";
const MED = "'Fira Sans Medium','Fira Sans',Arial,sans-serif";

const PALETTES = [
  { bg: "#0B0B0F", ink: "#FFFFFF", hi: "#FFE600", shape: "#FFE600", sub: "#B9B9C6" },   // preto + amarelo
  { bg: "#2A2AFF", ink: "#FFFFFF", hi: "#C6FF3D", shape: "#C6FF3D", sub: "#CFCFFF" },   // azul elétrico + lima
  { bg: "#FF4B2B", ink: "#FFF7EC", hi: "#0B0B0F", shape: "#0B0B0F", sub: "#FFE3D6" },   // laranja + preto
  { bg: "#F6F1E7", ink: "#0B0B0F", hi: "#FF4B2B", shape: "#FFD400", sub: "#4A4A55" },   // creme + laranja/amarelo
];

const esc = (s) => s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
function em(ch){ if(ch===" ")return .26; if("iljtf.,:;!'|()".includes(ch))return .32; if("mwMW".includes(ch))return .92;
  if(/[A-ZÁÀÂÃÉÊÍÓÔÕÚÇ]/.test(ch))return .66; return .6; }
const wpx=(s,z)=>{let w=0;for(const c of s)w+=em(c)*z;return w;};

function tokenize(text){
  const out=[];let e=false,prev="";
  for(const part of text.split("*")){
    part.split(/\s+/).filter(Boolean).forEach((w,i)=>{
      const glue=i===0&&out.length>0&&!/^\s/.test(part)&&prev.length>0&&!/\s$/.test(prev);
      out.push({text:w,emph:e,glue});
    });
    prev=part;e=!e;
  }
  return out;
}
function wrap(tokens,size){
  const lines=[];let cur=[],cw=0;const sp=.26*size;
  for(const t of tokens){
    const w=wpx(t.text,size), add=cur.length?(t.glue?0:sp)+w:w;
    if(cw+add>MAXW&&cur.length&&!t.glue){lines.push(cur);cur=[t];cw=w;}else{cur.push(t);cw+=add;}
  }
  if(cur.length)lines.push(cur);return lines;
}
function fit(tokens,avail){
  for(let z=124;z>=56;z-=2){const l=wrap(tokens,z);if(l.length*z*1.02<=avail)return{size:z,lines:l};}
  return{size:60,lines:wrap(tokens,60)};
}
function plain(text,size,maxW){
  const lines=[];let cur="";
  for(const w of text.split(/\s+/)){const t=cur?cur+" "+w:w;if(wpx(t,size*.9)>maxW&&cur){lines.push(cur);cur=w;}else cur=t;}
  if(cur)lines.push(cur);return lines;
}

async function generateImage(post, index=0, opts={}){
  const story=!!opts.story;
  const H=story?1920:1350;
  const TOP=story?170:0, BOT=story?170:0; // zonas de interface do Instagram nos stories
  const p=PALETTES[index%PALETTES.length];
  const tokens=tokenize(post.headline.toUpperCase().replace(/\*/g,"*"));
  const sSize=36, sLines=post.support?plain(post.support,sSize,MAXW).slice(0,3):[];
  const sH=sLines.length*sSize*1.4;
  const avail=(H-190-BOT)-(300+TOP)-(sLines.length?64+sH+30:0);
  const {size,lines}=fit(tokens,avail);
  const lh=size*1.02;
  const blockH=lines.length*lh+(sLines.length?64+sH:0);
  let y=300+TOP+Math.max(0,(H-190-BOT-300-TOP-blockH)*0.35);

  const head=lines.map(line=>{
    y+=lh;
    const ts=line.map((t,i)=>`<tspan fill="${t.emph?p.hi:p.ink}">${i&&!t.glue?" ":""}${esc(t.text)}</tspan>`).join("");
    return `<text x="${MX}" y="${y-size*.1}" xml:space="preserve" font-family="${BLACK}" font-size="${size}" letter-spacing="-1">${ts}</text>`;
  }).join("\n");
  y+=40;
  const bar=sLines.length?`<rect x="${MX}" y="${y}" width="96" height="10" fill="${p.hi}"/>`:"";
  y+=24;
  const sup=sLines.map(l=>{y+=sSize*1.4;return `<text x="${MX}" y="${y-8}" font-family="${MED}" font-size="${sSize}" fill="${p.sub}">${esc(l)}</text>`;}).join("\n");

  const tag=post.tag.toUpperCase();
  const tw=tag.length*19+64;
  const shapes=[
    `<circle cx="${W-70}" cy="70" r="230" fill="${p.shape}"/>`,
    `<rect x="${W-300}" y="-40" width="420" height="190" fill="${p.shape}" transform="rotate(0)"/><rect x="${W-190}" y="150" width="310" height="60" fill="${p.shape}"/>`,
    `<path d="M ${W} 0 L ${W} 330 L ${W-330} 0 Z" fill="${p.shape}"/>`,
    `<circle cx="${W-70}" cy="70" r="230" fill="${p.shape}"/><circle cx="${W-70}" cy="70" r="120" fill="${p.bg}"/>`,
  ][index%4];

  const svg=`<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${W}" height="${H}" fill="${p.bg}"/>
  ${shapes}
  <rect x="${MX}" y="${96+TOP}" width="${tw}" height="60" rx="30" fill="${p.ink}"/>
  <text x="${MX+32}" y="${136+TOP}" font-family="${BLACK}" font-size="26" letter-spacing="3" fill="${p.bg}">${esc(tag)}</text>
  ${head}
  ${bar}
  ${sup}
  <text x="${MX}" y="${H-80-BOT}" font-family="${BLACK}" font-size="34" fill="${p.ink}">${esc(SIGNATURE.toUpperCase())}</text>
  <text x="${W-MX-60}" y="${H-80-BOT}" font-family="${BLACK}" font-size="52" fill="${p.hi}">→</text>
  </svg>`;
  return sharp(Buffer.from(svg)).jpeg({quality:93,mozjpeg:true}).toBuffer();
}

// Story 9:16 a partir de uma imagem pronta (ex.: 4:5 gerada por IA): centrada sobre fundo escuro com desfoque.
async function storyFromImage(buf){
  const SW=1080, SH=1920;
  const bg=await sharp(buf).resize(SW,SH,{fit:"cover"}).blur(40).modulate({brightness:0.45}).toBuffer();
  const fg=await sharp(buf).resize(SW,null,{fit:"inside"}).toBuffer();
  const meta=await sharp(fg).metadata();
  return sharp(bg).composite([{input:fg,top:Math.round((SH-meta.height)/2),left:0}]).jpeg({quality:92,mozjpeg:true}).toBuffer();
}
module.exports={generateImage,storyFromImage};
