{
const $=id=>document.getElementById(id);
const out=$('out'),stage=$('stage'),vid=$('vid'),cmp=$('cmp');
const FONT='"JetBrains Mono",monospace',CELL_AR=0.6;
const PAGE=window.GLYPH_PAGE||{},HOOK=PAGE.hooks||{},STORE=PAGE.storageKey||'glyph-studio-v2';
const MODES=PAGE.modes||[["ascii","ASCII"],["word","Word"],["vword","Vivid word"],["braille","Braille"]];
const QUAD=[' ','▘','▝','▀','▖','▌','▞','▛','▗','▚','▐','▜','▄','▙','▟','█'];
const LOOKS={
  natural:{autoLv:true,autoExp:true,exposure:0,shadows:15,highlights:20,local:25,sharpen:20,contrast:10,sat:115,lift:45,edge:20,glow:18},
  punchy:{autoLv:true,autoExp:true,exposure:0,shadows:20,highlights:30,local:45,sharpen:35,contrast:30,sat:150,lift:60,edge:35,glow:24},
  night:{autoLv:true,autoExp:true,exposure:15,shadows:45,highlights:60,local:55,sharpen:15,contrast:5,sat:125,lift:65,edge:20,glow:28},
  soft:{autoLv:true,autoExp:true,exposure:0,shadows:10,highlights:15,local:10,sharpen:5,contrast:-10,sat:100,lift:40,edge:5,glow:32}};
const LOOK_HINT={natural:'Balanced, true to the photo.',punchy:'More contrast, colour and crisper outlines.',night:'Lifts dark scenes and tames bright lights.',soft:'Gentle and painterly.',custom:'Custom settings.'};
const TONE=Object.keys(LOOKS.natural);
const DEF={mode:"vword",chars:"shape",custom:" .oO@",word:"HELLO",colorMode:"full",tint:"#ff4f9a",bg:"dark",look:"natural",...LOOKS.natural,
  auto:true,cols:200,dither:"auto",stabilise:true,expRes:"1920",expDetail:"scale",sound:true,
  trip:false,tFlow:60,tMelt:35,tTrail:45,tPulse:60,tGlow:60,tFocus:60,tMood:50,tZoom:30,tReveal:true,zx:.5,zy:.4,expQ:"balanced"};
let S={...DEF};
try{Object.assign(S,JSON.parse(localStorage.getItem(STORE)||'{}'))}catch(e){}
if(!MODES.some(([k])=>k===S.mode))S.mode='vword';
let src=null,isVideo=false,grid=null,dirty=true,newFrame=false,recording=false,lastRec=null,fit=true,comparing=false;
let recW=0,recH=0,recCols=0,exporting=false,cancelExp=false,curFile=null;
let still=null;               // photo + song: the photo is the picture, the <video> element only plays the song
let env=null,envFor=null;     // music envelope (bass and loudness, 30 per second) for the Trip effects
const PV={},XV={};            // trail memory for the preview and for exports
const E=createEngine();

/* ---------- UI wiring ---------- */
$('modes').innerHTML=MODES.map(([k,l])=>`<button class="chip" data-m="${k}">${l}</button>`).join('');
$('bgs').innerHTML=[["dark","Dark"],["light","Light"]].map(([k,l])=>`<button class="chip" data-b="${k}">${l}</button>`).join('');
$('looks').innerHTML=[["natural","Natural"],["punchy","Punchy"],["night","Night"],["soft","Soft"]].map(([k,l])=>`<button class="chip" data-l="${k}">${l}</button>`).join('');
const ranges=['cols','exposure','shadows','highlights','local','sharpen','contrast','sat','lift','edge','glow','tFlow','tMelt','tTrail','tPulse','tGlow','tFocus','tMood','tZoom'];
const texts=['chars','custom','word','colorMode','tint','expRes','expDetail','expQ','dither'];
const checks=['auto','autoLv','autoExp','stabilise','sound','trip','tReveal'];
function syncUI(){
  document.querySelectorAll('#modes .chip').forEach(b=>b.setAttribute('aria-pressed',b.dataset.m===S.mode));
  document.querySelectorAll('#bgs .chip').forEach(b=>b.setAttribute('aria-pressed',b.dataset.b===S.bg));
  document.querySelectorAll('#looks .chip').forEach(b=>b.setAttribute('aria-pressed',b.dataset.l===S.look));
  $('lookHint').textContent=LOOK_HINT[S.look]||'';
  texts.forEach(k=>$(k).value=S[k]);checks.forEach(k=>$(k).checked=S[k]);
  ranges.forEach(k=>{$(k).value=S[k];if(k!=='cols')$(k).nextElementSibling.textContent=S[k]});
  const m=S.mode,pix=m==='half'||m==='quad';
  $('charsRow').classList.toggle('hide',m!=='ascii');
  $('customRow').classList.toggle('hide',!(m==='ascii'&&S.chars==='custom'));
  $('wordRow').classList.toggle('hide',m!=='word'&&m!=='vword');
  $('ditherRow').classList.toggle('hide',m!=='braille');
  $('colorRow').classList.toggle('hide',pix);$('bgRow').classList.toggle('hide',pix);
  $('tintRow').classList.toggle('hide',pix||S.colorMode!=='custom');
  $('cols').disabled=S.auto||recording||exporting;
  $('stabRow').classList.toggle('hide',!isVideo||!!still);
  $('tripBody').classList.toggle('hide',!S.trip);$('tGlowRow').classList.toggle('hide',!HOOK.frameText);
  $('songLbl').classList.toggle('hide',isVideo&&!still);
  stage.classList.toggle('light',S.bg==='light'&&!pix);
  $('fitBtn').setAttribute('aria-pressed',fit);$('fitBtn').textContent=fit?'Fit to screen':'Full width';
  $('cmpBtn').setAttribute('aria-pressed',comparing);$('split').classList.toggle('hide',!comparing);
  $('cmp').classList.toggle('hide',!comparing);$('cmpLine').classList.toggle('hide',!comparing);
}
function save(){try{localStorage.setItem(STORE,JSON.stringify(S))}catch(e){}}
function changed(){syncUI();save();dirty=true;needEnv();needMask()}
$('modes').onclick=e=>{const b=e.target.closest('[data-m]');if(b){S.mode=b.dataset.m;changed()}};
$('bgs').onclick=e=>{const b=e.target.closest('[data-b]');if(b){S.bg=b.dataset.b;changed()}};
$('looks').onclick=e=>{const b=e.target.closest('[data-l]');if(b){S.look=b.dataset.l;Object.assign(S,LOOKS[S.look]);changed()}};
ranges.forEach(k=>$(k).addEventListener('input',()=>{S[k]=+$(k).value;if(TONE.includes(k))S.look='custom';changed()}));
texts.forEach(k=>$(k).addEventListener('input',()=>{S[k]=$(k).value;changed()}));
checks.forEach(k=>$(k).addEventListener('change',()=>{S[k]=$(k).checked;if(TONE.includes(k))S.look='custom';changed()}));
$('resetBtn').onclick=()=>{S={...DEF};changed()};
$('fitBtn').onclick=()=>{fit=!fit;changed()};
$('cmpBtn').onclick=()=>{comparing=!comparing;changed()};
$('split').oninput=()=>{dirty=true};
const status=t=>{$('status').textContent=t||''};

/* ---------- glyph atlas: the real font, with measured ink coverage ---------- */
const AT={CW:64,CH:108,PAD:8,PER:32,chars:[],cv:document.createElement('canvas'),key:'',ver:0,data:null};
const ASCII=[];for(let c=32;c<127;c++)ASCII.push(String.fromCharCode(c));
const SHADES={'░':.25,'▒':.5,'▓':.75,'█':1};
let fontTag=0;
function ensureAtlas(){
  const set=new Set([...ASCII,...Object.keys(SHADES)]);
  for(const c of (S.word||'')+(S.custom||'')+(HOOK.extraChars?HOOK.extraChars():''))if(c.trim())set.add(c);
  const chars=[...set],key=chars.join('')+'|'+fontTag;
  if(key===AT.key)return false;
  AT.key=key;AT.chars=chars;
  const {CW,CH,PAD,PER}=AT,SW=CW+PAD*2,SH=CH+PAD*2,cv=AT.cv;
  cv.width=PER*SW;cv.height=Math.ceil(chars.length/PER)*SH;
  const x=cv.getContext('2d',{willReadFrequently:true});
  x.fillStyle='#000';x.fillRect(0,0,cv.width,cv.height);x.fillStyle='#fff';
  x.font=`700 ${CW/0.6}px ${FONT}`;x.textAlign='center';x.textBaseline='middle';
  const org=i=>[(i%PER)*SW+PAD,((i/PER)|0)*SH+PAD];
  chars.forEach((c,i)=>{const [ox,oy]=org(i);
    if(SHADES[c]){x.globalAlpha=SHADES[c];x.fillRect(ox,oy,CW,CH);x.globalAlpha=1;return}
    x.save();x.beginPath();x.rect(ox,oy,CW,CH);x.clip();x.fillText(c,ox+CW/2,oy+CH/2);x.restore()});
  const d=x.getImageData(0,0,cv.width,cv.height).data,W=cv.width;
  const cov=new Float32Array(chars.length),vec=new Float32Array(chars.length*6);
  chars.forEach((c,i)=>{const [ox,oy]=org(i),s=[0,0,0,0,0,0],n=[0,0,0,0,0,0];
    for(let y=0;y<CH;y++){const ry=Math.min(2,(y*3/CH)|0);for(let xx=0;xx<CW;xx++){const k=ry*2+(xx*2<CW?0:1);s[k]+=d[((oy+y)*W+ox+xx)*4];n[k]++}}
    let t=0;for(let k=0;k<6;k++){const v=s[k]/n[k]/255;vec[i*6+k]=v;t+=v}cov[i]=t/6});
  AT.ver++;AT.data={ver:AT.ver,chars,cov,vec};E.setAtlas(AT.data);
  return true;
}

/* ---------- GPU renderer: one pass over atlas + per-cell textures ---------- */
const FS=`#version 300 es
precision highp float;precision highp usampler2D;
uniform sampler2D uAtlas,uFg,uBg,uBack;uniform usampler2D uIdx;
uniform vec2 uGrid,uRes,uCell,uSlot,uAtlasSz;uniform float uPad,uPer,uGlow,uDot,uGs;uniform int uKind;uniform vec3 uBase;
out vec4 o;
void main(){
  vec2 p=vec2(gl_FragCoord.x,uRes.y-gl_FragCoord.y),g=p/uRes*uGrid;
  ivec2 c=clamp(ivec2(floor(g)),ivec2(0),ivec2(uGrid)-1);vec2 f=g-vec2(c);
  uint id=texelFetch(uIdx,c,0).r;vec3 fg=texelFetch(uFg,c,0).rgb;
  if(uKind>=2){vec3 bg=texelFetch(uBg,c,0).rgb;bool on;
    if(uKind==2)on=f.y<.5;else{uint b=uint(f.x>=.5)+2u*uint(f.y>=.5);on=((id>>b)&1u)==1u;}
    o=vec4(on?fg:bg,1.);return;}
  vec3 base=mix(uBase,texture(uBack,g/uGrid).rgb,uGlow);float a=0.;
  if(uKind==0){
    uint per=uint(uPer);vec2 s=vec2(float(id%per),float(id/per));
    vec2 uv=(s*uSlot+uPad+((f-.5)/uGs+.5)*uCell)/uAtlasSz;
    a=textureGrad(uAtlas,uv,dFdx(g)*uCell/uAtlasSz,dFdy(g)*uCell/uAtlasSz).r;
  }else{
    int dx=f.x<.5?0:1,dy=min(3,int(f.y*4.));
    uint bit=dy<3?(1u<<uint(dx*3+dy)):(dx==0?64u:128u);
    if((id&bit)!=0u){vec2 cp=uRes/uGrid,ctr=vec2((float(dx)+.5)/2.,(float(dy)+.5)/4.);
      float d=length((f-ctr)*cp),r=min(cp.x*.5,cp.y*.25)*uDot;a=clamp(r-d+.5,0.,1.);}
  }
  o=vec4(mix(base,fg,a),1.);
}`;
function makeGL(cv){
  const gl=cv.getContext('webgl2',{antialias:false,preserveDrawingBuffer:true,alpha:false});if(!gl)return null;
  const sh=(t,s)=>{const x=gl.createShader(t);gl.shaderSource(x,s);gl.compileShader(x);if(!gl.getShaderParameter(x,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(x));return x};
  const pr=gl.createProgram();
  try{gl.attachShader(pr,sh(gl.VERTEX_SHADER,`#version 300 es
in vec2 p;void main(){gl_Position=vec4(p,0.,1.);}`));gl.attachShader(pr,sh(gl.FRAGMENT_SHADER,FS))}catch(e){console.error(e);return null}
  gl.bindAttribLocation(pr,0,'p');gl.linkProgram(pr);if(!gl.getProgramParameter(pr,gl.LINK_STATUS))return null;
  gl.useProgram(pr);gl.bindVertexArray(gl.createVertexArray());
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);
  const U=n=>gl.getUniformLocation(pr,n);
  const tex=(unit,name,filter)=>{gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,filter);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,filter===gl.LINEAR_MIPMAP_LINEAR?gl.LINEAR:filter);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);gl.uniform1i(U(name),unit)};
  tex(0,'uAtlas',gl.LINEAR_MIPMAP_LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAX_LEVEL,4);
  tex(1,'uIdx',gl.NEAREST);tex(2,'uFg',gl.NEAREST);tex(3,'uBg',gl.NEAREST);tex(4,'uBack',gl.LINEAR);
  let atlasVer=-1;
  const up=(unit,w,h,data)=>{gl.activeTexture(gl.TEXTURE0+unit);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,data)};
  return {draw(G,W,H){
    if(gl.isContextLost())return false;
    if(cv.width!==W||cv.height!==H){cv.width=W;cv.height=H}gl.viewport(0,0,W,H);
    if(atlasVer!==AT.ver){gl.activeTexture(gl.TEXTURE0);gl.texImage2D(gl.TEXTURE_2D,0,gl.R8,gl.RED,gl.UNSIGNED_BYTE,AT.cv);gl.generateMipmap(gl.TEXTURE_2D);atlasVer=AT.ver}
    gl.activeTexture(gl.TEXTURE1);gl.texImage2D(gl.TEXTURE_2D,0,gl.R16UI,G.cols,G.rows,0,gl.RED_INTEGER,gl.UNSIGNED_SHORT,G.idx);
    up(2,G.cols,G.rows,G.fg);up(3,G.cols,G.rows,G.bg||G.fg);up(4,G.cols,G.rows,G.back);
    const light=S.bg==='light'&&G.kind<2;
    gl.uniform2f(U('uGrid'),G.cols,G.rows);gl.uniform2f(U('uRes'),W,H);gl.uniform2f(U('uCell'),AT.CW,AT.CH);gl.uniform2f(U('uSlot'),AT.CW+AT.PAD*2,AT.CH+AT.PAD*2);
    gl.uniform2f(U('uAtlasSz'),AT.cv.width,AT.cv.height);gl.uniform1f(U('uPad'),AT.PAD);gl.uniform1f(U('uPer'),AT.PER);
    const vw=S.mode==='vword',bf=vw?gl.NEAREST:gl.LINEAR;gl.activeTexture(gl.TEXTURE4);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,bf);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,bf);
    gl.uniform1f(U('uGlow'),vw?S.glow/100*(light?.6:1):S.glow/100*(light?.35:.45));gl.uniform1f(U('uDot'),.82);gl.uniform1f(U('uGs'),G.gs||1);gl.uniform1i(U('uKind'),G.kind);
    gl.uniform3f(U('uBase'),...(light?[1,1,1]:[11/255,10/255,14/255]));
    gl.drawArrays(gl.TRIANGLES,0,3);return true;
  }};
}
/* fallback when WebGL2 is missing */
function make2D(cv){
  const x=cv.getContext('2d');
  return {draw(G,W,H){
    cv.width=W;cv.height=H;const cw=W/G.cols,chh=H/G.rows,light=S.bg==='light'&&G.kind<2;
    x.fillStyle=light?'#fff':'#0b0a0e';x.fillRect(0,0,W,H);const {cols,rows,fg,bg}=G,rgb=(a,i)=>`rgb(${a[i*4]},${a[i*4+1]},${a[i*4+2]})`;
    if(G.kind>=2){for(let i=0;i<cols*rows;i++){const X=(i%cols)*cw,Y=((i/cols)|0)*chh,m=G.idx[i];
      x.fillStyle=rgb(bg,i);x.fillRect(X,Y,cw+.5,chh+.5);x.fillStyle=rgb(fg,i);
      if(G.kind===2)x.fillRect(X,Y,cw+.5,chh/2+.5);else for(let k=0;k<4;k++)if(m>>k&1)x.fillRect(X+(k&1)*cw/2,Y+(k>>1)*chh/2,cw/2+.5,chh/2+.5)}return true}
    x.font=`700 ${chh*.98}px ${FONT}`;x.textAlign='center';x.textBaseline='middle';
    for(let i=0;i<cols*rows;i++){const c=cellChar(G,i);if(c===' '||c==='⠀')continue;x.fillStyle=rgb(fg,i);x.fillText(c,(i%cols)*cw+cw/2,((i/cols)|0)*chh+chh/2)}
    return true}};
}
const R=makeGL(out)||make2D(out);
const ovl=$('ovl'),octx=ovl&&ovl.getContext('2d');
let expCv=null,RX=null;

/* ---------- worker: keeps pixel crunching off the page so video and sliders stay smooth ---------- */
let worker=null,pool=[],rr=0,TS=null,inflight=0,jobId=0,shownId=0,workerAtlas=-1;const jobs=new Map();
try{
  const code=createEngine.toString()+`
const E=createEngine();let oc=null,ox=null,mc=null,mx=null;
onmessage=e=>{const m=e.data;
  if(m.atlas)E.setAtlas(m.atlas);
  if(m.reset)E.reset();
  if(m.job){const j=m.job;E.setSettings(j.S);const [w,h]=E.dims(j.S.mode,j.cols,j.rows);
    if(!oc||oc.width!==w||oc.height!==h){oc=new OffscreenCanvas(w,h);ox=oc.getContext('2d',{willReadFrequently:true})}
    ox.drawImage(j.bmp,0,0,w,h);j.bmp.close();let mask=null;
    if(j.mbmp){if(!mc||mc.width!==w||mc.height!==h){mc=new OffscreenCanvas(w,h);mx=mc.getContext('2d',{willReadFrequently:true})}mx.drawImage(j.mbmp,0,0,w,h);j.mbmp.close();mask=mx.getImageData(0,0,w,h).data}
    const G=E.build(j.cols,j.rows,ox.getImageData(0,0,w,h).data,{video:j.video,tone:j.tone,noTemporal:j.noTemporal,mask});
    postMessage({id:j.id,G},[G.idx.buffer,G.fg.buffer,G.back.buffer].concat(G.bg?[G.bg.buffer]:[],G.lum?[G.lum.buffer]:[],G.subj?[G.subj.buffer]:[]))}};`;
  const url=URL.createObjectURL(new Blob([code],{type:'text/javascript'})),N=Math.max(1,Math.min(3,(navigator.hardwareConcurrency||2)-1));
  pool=[];for(let k=0;k<N;k++){const w=new Worker(url);
    w.onerror=e=>{console.warn('worker failed, using page thread',e);pool=[];worker=null;inflight=0};
    w.onmessage=e=>{inflight--;const {id,G}=e.data,job=jobs.get(id);jobs.delete(id);if(id<shownId||!job)return;shownId=id;show(G,job)};pool.push(w)}
  worker=pool[0];
}catch(e){worker=null}
let shownCount=0;window.__glyph={get worker(){return !!worker},get shown(){return shownCount}};
window.GlyphApp={get S(){return S},get video(){return vid},get isVideo(){return isVideo},get exporting(){return exporting},redraw(){dirty=true},status:t=>status(t),saveFile:(n,d)=>saveFile(n,d)};
const resetTemporal=()=>{E.reset();TS=null;PV.prev=null;pool.forEach(w=>w.postMessage({reset:true}))};

/* ---------- sizing ---------- */
function cellPx(mode,dpr){return mode==='vword'?Math.max(8,4.2*dpr):mode==='braille'?Math.max(4.5,2.5*dpr):mode==='half'||mode==='quad'?Math.max(3,1.6*dpr):Math.max(6,3.6*dpr)}
function layout(ar){
  const dpr=Math.min(window.devicePixelRatio||1,4),stW=stage.clientWidth||600;
  let w=stW;if(fit){const maxH=Math.max(260,innerHeight*.82);if(w*ar>maxH)w=maxH/ar}
  w=Math.floor(w);out.style.width=w+'px';out.style.height=Math.round(w*ar)+'px';
  return {dpr,cssW:w,pxW:Math.round(w*dpr)};
}
const rowsFor=(cols,ar)=>Math.max(1,Math.round(cols*ar*CELL_AR));
function srcSize(){return isVideo&&!still?[vid.videoWidth,vid.videoHeight]:[src.naturalWidth||src.width,src.naturalHeight||src.height]}
function expSize(ar,pxW){
  const L=S.expRes==='screen'?Math.max(pxW,Math.round(pxW*ar)):+S.expRes;
  return ar>1?[Math.round(L/ar),L]:[L,Math.round(L*ar)];
}
function expCols(cols,W,pxW){
  if(S.expDetail==='same'||S.mode==='vword')return cols;
  return Math.max(cols,Math.min(900,Math.round(cols*W/pxW),Math.floor(W/(S.mode==='braille'?4:S.mode==='half'||S.mode==='quad'?2:6))));
}
/* page-thread pixel grab (fallback and exports) */
const samp=document.createElement('canvas'),sctx=samp.getContext('2d',{willReadFrequently:true});
const dimsOf=o=>[o.videoWidth||o.naturalWidth||o.width,o.videoHeight||o.naturalHeight||o.height];
const cropPx=(o,c)=>{const [w,h]=dimsOf(o);return [c[0]*w,c[1]*h,Math.max(1,c[2]*w),Math.max(1,c[3]*h)].map(Math.round)};
function grab(w,h,c){samp.width=w;samp.height=h;sctx.imageSmoothingEnabled=true;sctx.imageSmoothingQuality='high';
  if(c)sctx.drawImage(src,...cropPx(src,c),0,0,w,h);else sctx.drawImage(src,0,0,w,h);return sctx.getImageData(0,0,w,h).data}
/* slow push-in towards the zoom point (click the picture to move it): over the whole song, or a slow back-and-forth on a photo */
function cropN(t){
  if(!S.trip||!(S.tZoom>0))return null;const d=isVideo&&vid.duration?vid.duration:0;
  let p=d?Math.min(1,Math.max(0,t/d)):.5-.5*Math.cos(t*Math.PI*2/16);p=p*p*(3-2*p);
  const z=1+S.tZoom/100*1.5*p;if(z<1.002)return null;const w=1/z;
  return [Math.min(1-w,Math.max(0,S.zx-w/2)),Math.min(1-w,Math.max(0,S.zy-w/2)),w,w];
}
const clock=()=>isVideo?vid.currentTime:performance.now()/1000;
function frameS(t){const o=isVideo&&HOOK.frameText?HOOK.frameText(t):null,s=o?{...S,...o}:{...S};
  if(S.trip){s.time=t;
    if(env&&isVideo){const k=Math.min(env.bass.length-1,Math.max(0,Math.floor(t*env.fps)));s.bass=env.bass[k];s.level=env.level[k];s.kick=env.kick[k];s.mood=env.mood[k]}
    else{s.bass=.35+.35*Math.sin(t*2.4);s.level=.5;s.kick=Math.pow(Math.max(0,Math.sin(t*Math.PI*1.8)),12);s.mood=.5+.5*Math.sin(t*.25)}   // no music: a slow breath
    s.crop=cropN(t)}
  return s}
function buildNow(cols,rows,video,snap){ensureAtlas();const s=snap||frameS(clock());E.setSettings(s);const [w,h]=E.dims(S.mode,cols,rows);return E.build(cols,rows,grab(w,h,s.crop),{video,mask:grabMask(w,h,s)})}
/* ---------- person cutout for Subject focus: MediaPipe selfie segmentation, run once per photo ---------- */
let maskCv=null,maskFor=null;
const useMask=s=>s.trip&&s.tFocus>0&&maskCv&&maskFor===(still||src)?maskCv:null;
const mcan=document.createElement('canvas'),mctx=mcan.getContext('2d',{willReadFrequently:true});
function grabMask(w,h,s){const m=useMask(s);if(!m)return null;mcan.width=w;mcan.height=h;
  if(s.crop)mctx.drawImage(m,...cropPx(m,s.crop),0,0,w,h);else mctx.drawImage(m,0,0,w,h);return mctx.getImageData(0,0,w,h).data}
let segP=null;
async function needMask(){
  const img=still||(!isVideo&&src);if(!S.trip||!(S.tFocus>0)||!img||!(img instanceof HTMLImageElement)||maskFor===img)return;
  maskFor=img;maskCv=null;
  try{
    if(!segP)segP=(async()=>{const V='https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';const {FilesetResolver,ImageSegmenter}=await import(V+'/+esm');
      const fs=await FilesetResolver.forVisionTasks(V+'/wasm'),o=d=>({baseOptions:{modelAssetPath:'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite',delegate:d},runningMode:'IMAGE',outputConfidenceMasks:true,outputCategoryMask:false});
      try{return await ImageSegmenter.createFromOptions(fs,o('GPU'))}catch(e){return await ImageSegmenter.createFromOptions(fs,o('CPU'))}})();
    const seg=await segP,inp=srcPrev||img;if(maskFor!==img)return;
    const r=seg.segment(inp),cm=r.confidenceMasks[0],a=cm.getAsFloat32Array(),w=cm.width,h=cm.height;
    const c=document.createElement('canvas');c.width=w;c.height=h;const x=c.getContext('2d'),id=x.createImageData(w,h);let sum=0;
    for(let i=0;i<a.length;i++){const v=a[i]*255;sum+=a[i];id.data[i*4]=id.data[i*4+1]=id.data[i*4+2]=v;id.data[i*4+3]=255}
    r.close&&r.close();
    if(sum/a.length<.02){status('No person found in the photo: Subject focus follows the bright parts instead.');return}   // nobody there: fall back to brightness
    x.putImageData(id,0,0);if(maskFor===img){maskCv=c;dirty=true}
  }catch(e){console.warn('person cutout unavailable',e)}
}

/* ---------- music analysis: bass and loudness envelopes, so effects react the same in preview and export ---------- */
function needEnv(){if(S.trip&&curFile&&isVideo&&envFor!==curFile)analyseAudio(curFile)}
async function analyseAudio(f){
  envFor=f;env=null;
  try{const sr=11025,ab=await new OfflineAudioContext(1,1,sr).decodeAudioData(await f.arrayBuffer());if(envFor!==f)return;
    const n=ab.length,ch=ab.numberOfChannels,fps=30,hop=Math.round(sr/fps),N=Math.ceil(n/hop),bass=new Float32Array(N),level=new Float32Array(N);
    const c0=ab.getChannelData(0),c1=ch>1?ab.getChannelData(1):c0,a=Math.exp(-2*Math.PI*140/sr);let lp=0;
    for(let k=0;k<N;k++){let sb=0,sl=0;const e=Math.min(n,(k+1)*hop);
      for(let j=k*hop;j<e;j++){const x=(c0[j]+c1[j])*.5;lp=x+(lp-x)*a;sb+=lp*lp;sl+=x*x}
      const m=Math.max(1,e-k*hop);bass[k]=Math.sqrt(sb/m);level[k]=Math.sqrt(sl/m)}
    const pct=(A,q)=>[...A].sort((x,y)=>x-y)[Math.floor((A.length-1)*q)]||0;
    /* drum hits: bass jumping above its recent average */
    const kick=new Float32Array(N);for(let k=0;k<N;k++){let a=0,c=0;for(let j=Math.max(0,k-8);j<k;j++){a+=bass[j];c++}kick[k]=Math.max(0,bass[k]-(c?a/c:0)*1.15)}
    /* mood: loudness smoothed over a few seconds, forwards and back so it lags nothing, spread between the quiet and loud parts */
    const mood=Float32Array.from(level),sm=Math.exp(-1/(fps*2.5));
    for(let k=1;k<N;k++)mood[k]=mood[k-1]*sm+mood[k]*(1-sm);for(let k=N-2;k>=0;k--)mood[k]=mood[k+1]*sm+mood[k]*(1-sm);
    {const lo=pct(mood,.1),hi=pct(mood,.9);for(let k=0;k<N;k++)mood[k]=Math.min(1,Math.max(0,(mood[k]-lo)/((hi-lo)||1)))}
    const norm=(A,rel)=>{const t=pct(A,.97)||1;let p=0;
      for(let k=0;k<A.length;k++){let v=Math.min(1,A[k]/t);v=Math.max(v,p*rel);A[k]=v;p=v}};  // fast attack, quick release
    norm(bass,.86);norm(level,.86);norm(kick,.72);env={fps,bass,level,kick,mood};dirty=true}
  catch(e){if(envFor===f)env=null}
}

/* ---------- render loop ---------- */
let screenCols=0,screenPx=0;
function render(){
  if(isVideo&&vid.readyState<2){dirty=true;return}
  const [sw,sh]=srcSize();if(!sw)return;
  const ar=sh/sw,{dpr,cssW,pxW}=layout(ar);
  const auto=Math.min(640,Math.max(24,Math.round(pxW/cellPx(S.mode,dpr))));
  const cols=recording?recCols:(S.auto?auto:S.cols);screenCols=S.auto?auto:S.cols;screenPx=pxW;
  const rows=rowsFor(cols,ar),job={cols,rows,ar,dpr,cssW,W:recording?recW:pxW,H:recording?recH:Math.round(pxW*ar),t0:performance.now()};
  ensureAtlas();
  if(worker){
    if(workerAtlas!==AT.ver){pool.forEach(w=>w.postMessage({atlas:AT.data}));workerAtlas=AT.ver}
    const [w,h]=E.dims(S.mode,cols,rows),id=++jobId,snap=frameS(clock()),video=isVideo;job.snap=snap;inflight++;jobs.set(id,job);
    const bsrc=isVideo&&!still?vid:(srcPrev||src),bo={resizeWidth:w,resizeHeight:h,resizeQuality:'high'};
    const bmpOf=o=>snap.crop?createImageBitmap(o,...cropPx(o,snap.crop),bo):createImageBitmap(o,bo),mk=useMask(snap);
    Promise.all([bmpOf(bsrc),mk?bmpOf(mk):null]).then(([bmp,mbmp])=>{
      const tone=video&&snap.stabilise&&TS?{...TS}:null;pool[rr++%pool.length].postMessage({job:{id,S:snap,cols,rows,bmp,mbmp,video,tone,noTemporal:pool.length>1}},mbmp?[bmp,mbmp]:[bmp])}).catch(()=>{inflight--;jobs.delete(id);
      try{show(buildNow(cols,rows,video,snap),job)}catch(e){setTimeout(()=>{dirty=true},50)}});
  }else{job.snap=frameS(clock());show(buildNow(cols,rows,isVideo,job.snap),job)}
}
function show(G,job){
  if(job.snap&&job.snap.trip){E.setSettings(job.snap);E.fx(G,PV)}else PV.prev=null;
  grid=G;shownCount++;drawOverlay(job);
  if(isVideo&&G.stats){const r=G.stats;TS=TS?{lo:TS.lo+(r.lo-TS.lo)*.12,hi:TS.hi+(r.hi-TS.hi)*.12,g:TS.g+(r.g-TS.g)*.12}:{...r}}R.draw(G,job.W,job.H);const ms=performance.now()-job.t0;
  if(comparing&&!recording){cmp.style.width=out.style.width;cmp.style.height=out.style.height;cmp.width=job.W;cmp.height=job.H;
    cmp.getContext('2d').drawImage(src,0,0,cmp.width,cmp.height);
    const s=+$('split').value;cmp.style.clipPath=`inset(0 ${100-s}% 0 0)`;$('cmpLine').style.left=`calc(${s}% - 1px)`}
  $('colsO').textContent=G.cols;if(S.auto&&!recording)$('cols').value=G.cols;
  $('autoHint').textContent=S.auto?`${G.cols} columns for a ${job.cssW} px wide view at ${job.dpr}× pixel density.`:'Drag right for more detail. Very high values suit large or high-density screens.';
  $('meta').innerHTML=`<span><b>${G.cols}×${G.rows}</b> cells</span><span><b>${job.W}×${job.H}</b> px</span><span><b>${+job.dpr.toFixed(2)}×</b> screen</span><span><b>${ms.toFixed(0)} ms</b> per frame</span>`;
}
/* the sung word, huge and glowing, over the picture (lyrics page). Drawn on a 2D layer over the preview and baked into exports */
function drawBig(x,W,H,s){
  const b=s.big;if(!b||!b.text)return;
  const hue=s.mood!=null&&S.tMood>0?((255+125*s.mood)%360):((s.time||0)*25)%360,pu=S.trip?S.tPulse/100*(s.kick||0):0;
  const one=(text,alpha,scale)=>{if(alpha<=.01)return;
    x.save();x.font='700 100px Sora,system-ui,sans-serif';const m=x.measureText(text).width||1;
    const fs=Math.min(H*.15,W*.82/m*100)*scale;x.font=`700 ${fs}px Sora,system-ui,sans-serif`;
    x.textAlign='center';x.textBaseline='middle';x.globalAlpha=alpha;
    const cx=W/2,cy=H*(b.pos==='lower'?.8:.5);
    x.shadowColor=`hsl(${hue} 100% 60%)`;x.shadowBlur=fs*.45;x.fillStyle=`hsl(${hue} 100% 70%)`;x.fillText(text,cx,cy);
    x.shadowBlur=fs*.15;x.fillStyle='#fff';x.fillText(text,cx,cy);x.restore()};
  if(b.prev!=null)one(b.prev,.7*Math.max(0,1-b.pa/.14),1+b.pa*3);          // the last word swells and fades as the next comes in
  one(b.text,Math.min(1,b.a/.08)*Math.max(0,1-(b.out||0)/.5),1+.22*Math.exp(-b.a*9)+.06*pu);
}
function drawOverlay(job){
  if(!octx)return;const b=job.snap&&job.snap.big;
  if(!b){if(ovl.width)ovl.width=0;return}
  ovl.style.width=out.style.width;ovl.style.height=out.style.height;
  if(ovl.width!==job.W||ovl.height!==job.H){ovl.width=job.W;ovl.height=job.H}else octx.clearRect(0,0,ovl.width,ovl.height);
  drawBig(octx,job.W,job.H,job.snap);
}
let comp=null;
function composite(cv,s){if(!s.big)return cv;if(!comp)comp=document.createElement('canvas');
  if(comp.width!==cv.width||comp.height!==cv.height){comp.width=cv.width;comp.height=cv.height}
  const x=comp.getContext('2d');x.drawImage(cv,0,0);drawBig(x,cv.width,cv.height,s);return comp}
function loop(){
  if(src&&!exporting&&((S.trip&&!isVideo)||(still&&!vid.paused)))dirty=true;     // effects and photo + song keep moving
  if(src&&!exporting&&(dirty||(isVideo&&newFrame))&&inflight<Math.max(2,pool.length+1)){dirty=false;newFrame=false;render();if(isVideo)updTime()}
  requestAnimationFrame(loop);
}
new ResizeObserver(()=>{dirty=true}).observe(stage);
addEventListener('resize',()=>{dirty=true});

/* ---------- sources ---------- */
function sampleScene(){
  const c=document.createElement('canvas');c.width=900;c.height=600;const x=c.getContext('2d');
  let g=x.createLinearGradient(0,0,0,600);g.addColorStop(0,'#2b1055');g.addColorStop(.45,'#d53369');g.addColorStop(.7,'#ffb347');x.fillStyle=g;x.fillRect(0,0,900,600);
  g=x.createRadialGradient(450,330,10,450,330,150);g.addColorStop(0,'#fff6c2');g.addColorStop(.5,'#ffd45c');g.addColorStop(1,'rgba(255,140,60,0)');x.fillStyle=g;x.beginPath();x.arc(450,330,150,0,7);x.fill();
  const hills=[['#6a1b5a',360,.006,60],['#3d1450',420,.009,45],['#1b0b2e',480,.004,70]];
  for(const [col,base,f,a] of hills){x.fillStyle=col;x.beginPath();x.moveTo(0,600);for(let i=0;i<=900;i+=10)x.lineTo(i,base-Math.sin(i*f+base)*a-Math.cos(i*f*2.3)*a*.4);x.lineTo(900,600);x.fill()}
  x.fillStyle='#ffe9a8';for(let i=0;i<60;i++){x.globalAlpha=Math.random()*.8;x.fillRect(Math.random()*900,Math.random()*220,2,2)}x.globalAlpha=1;
  return c;
}
let srcPrev=null;
/* previews read from a cached ≤2400 px copy; exports always use the full original */
function shrink(img,L){const w=img.naturalWidth||img.width,h=img.naturalHeight||img.height,k=Math.min(1,L/Math.max(w,h));if(k>=1)return img;
  const c=document.createElement('canvas');c.width=Math.round(w*k);c.height=Math.round(h*k);const x=c.getContext('2d');x.imageSmoothingQuality='high';x.drawImage(img,0,0,c.width,c.height);return c}
function frameHook(){if(vid.requestVideoFrameCallback){const cb=()=>{newFrame=true;vid.requestVideoFrameCallback(cb)};vid.requestVideoFrameCallback(cb)}}
setInterval(()=>{if(isVideo&&!vid.paused&&!vid.requestVideoFrameCallback)newFrame=true},33);
function useImage(img){isVideo=false;still=null;env=null;envFor=null;vid.pause();src=img;srcPrev=shrink(img,2400);resetTemporal();$('vbar').classList.remove('on');$('vidBtns').classList.add('hide');changed()}
/* photo + song: keep the photo as the picture and play the song through the <video> element */
function openSong(f){
  if(!f)return;
  if(isVideo&&!still){status('Songs go with photos. Open a photo first, then add a song.');return}
  if(!src){status('Open a photo first, then add a song.');return}
  status('');still=still||src;src=still;curFile=f;env=null;envFor=null;
  vid.src=URL.createObjectURL(f);vid.loop=true;vid.muted=false;
  vid.onloadeddata=()=>{isVideo=true;resetTemporal();vid.play().catch(()=>{});$('vbar').classList.add('on');$('vidBtns').classList.remove('hide');$('playBtn').textContent='Pause';changed();
    status(`Song added (${fmt(vid.duration)}). Export video makes a video as long as the song.`)};
  vid.onerror=()=>status('This audio file could not be played in your browser. Try an MP3 or M4A file.');
}
$('song').onchange=e=>{openSong(e.target.files[0]);e.target.value=''};
function openFile(f){
  if(!f)return;
  if(f.type.startsWith('audio/')||/\.(mp3|m4a|aac|wav|ogg|opus|flac)$/i.test(f.name)){openSong(f);return}
  status('');curFile=f;still=null;env=null;envFor=null;const url=URL.createObjectURL(f);
  if(f.type.startsWith('video/')||/\.(mp4|mov|webm|m4v)$/i.test(f.name)){
    vid.src=url;vid.loop=true;
    vid.onloadeddata=()=>{isVideo=true;src=vid;vid.muted=true;resetTemporal();vid.play().catch(()=>{});$('vbar').classList.add('on');$('vidBtns').classList.remove('hide');$('playBtn').textContent='Pause';frameHook();changed()};
    vid.onerror=()=>status('This video format could not be played in your browser. Try an MP4 (H.264) file.');
  }else if(f.type.startsWith('image/')||/\.(jpe?g|png|webp|gif|avif)$/i.test(f.name)){
    const im=new Image();im.onload=()=>useImage(im);im.onerror=()=>status(/hei[cf]/i.test(f.type+f.name)?'HEIC photos cannot be opened in this browser. Export the photo as JPG first.':'That image could not be opened. Try a JPG or PNG.');im.src=url;
  }else status('Please choose an image or a video file.');
}
$('file').onchange=e=>openFile(e.target.files[0]);
out.addEventListener('click',e=>{if(!S.trip||!(S.tZoom>0)||exporting)return;const r=out.getBoundingClientRect(),c=cropN(clock())||[0,0,1,1];
  S.zx=+(c[0]+(e.clientX-r.left)/r.width*c[2]).toFixed(3);S.zy=+(c[1]+(e.clientY-r.top)/r.height*c[3]).toFixed(3);changed();status('The slow zoom now heads for the point you clicked.')});
['dragenter','dragover'].forEach(t=>stage.addEventListener(t,e=>{e.preventDefault();stage.classList.add('drag')}));
['dragleave','drop'].forEach(t=>stage.addEventListener(t,e=>{e.preventDefault();stage.classList.remove('drag')}));
stage.addEventListener('drop',e=>openFile(e.dataTransfer.files[0]));
const fmt=s=>`${Math.floor(s/60)}:${String(Math.floor(s%60)).padStart(2,'0')}`;
function updTime(){if(!vid.duration)return;$('seek').value=vid.currentTime/vid.duration*1000;$('vtime').textContent=`${fmt(vid.currentTime)} / ${fmt(vid.duration)}`}
$('playBtn').onclick=()=>{if(vid.paused){vid.play();$('playBtn').textContent='Pause'}else{vid.pause();$('playBtn').textContent='Play'}};
$('seek').oninput=()=>{if(vid.duration){resetTemporal();vid.currentTime=$('seek').value/1000*vid.duration;vid.onseeked=()=>{dirty=true}}};

/* ---------- export ---------- */
async function saveFile(name,data){
  const blob=data instanceof Blob?data:new Blob([data],{type:'text/plain'});
  try{const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),4000);status('')}
  catch(e){status('Could not save the file here. Open the page in a browser to save.')}
}
function cellChar(G,i){const v=G.idx[i];return G.kind===0?AT.chars[v]:G.kind===1?String.fromCharCode(0x2800+v):G.kind===2?'▀':QUAD[v]}
const asText=()=>{const {cols,rows}=grid;let s='';for(let y=0;y<rows;y++){for(let x=0;x<cols;x++)s+=cellChar(grid,y*cols+x);s+='\n'}return s};
const esc=c=>c==='&'?'&amp;':c==='<'?'&lt;':c==='>'?'&gt;':c;
$('pngBtn').onclick=()=>{
  if(!src)return;const [sw,sh]=srcSize(),ar=sh/sw,[W,H]=expSize(ar,screenPx),cols=expCols(screenCols,W,screenPx);
  status(`Rendering ${W}×${H} PNG with ${cols} columns…`);
  setTimeout(()=>{
    if(!expCv){expCv=document.createElement('canvas');RX=makeGL(expCv)||make2D(expCv)}
    const snap=frameS(clock()),G=buildNow(cols,rowsFor(cols,ar),false,snap);if(snap.trip)E.fx(G,null);RX.draw(G,W,H);
    composite(expCv,snap).toBlob(b=>b&&saveFile('glyph-art.png',b),'image/png')},30);
};
$('txtBtn').onclick=()=>{if(grid)saveFile('glyph-art.txt',asText())};
$('copyBtn').onclick=async()=>{if(!grid)return;try{await navigator.clipboard.writeText(asText());status('Text copied. Paste it with a monospace font.')}catch(e){status('Copy was blocked here. Use Save .txt instead.')}};
$('htmlBtn').onclick=()=>{
  if(!grid)return;const {cols,rows,fg,bg,kind}=grid,light=S.bg==='light'&&kind<2,c=(a,i)=>`#${[0,1,2].map(k=>a[i*4+k].toString(16).padStart(2,'0')).join('')}`;
  let h=`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Glyph art</title></head><body><pre>`;
  for(let y=0;y<rows;y++){let run='',key='';
    for(let x=0;x<cols;x++){const i=y*cols+x,k=c(fg,i)+(kind>=2?';background:'+c(bg,i):'');
      if(k!==key){if(run)h+=`<span style="color:${key}">${run}</span>`;run='';key=k}run+=esc(cellChar(grid,i))}
    if(run)h+=`<span style="color:${key}">${run}</span>`;h+='\n'}
  saveFile('glyph-art.html',new Blob([h+'</pre></body></html>'],{type:'text/html'}));
};
$('jsonBtn').onclick=()=>{const {sound,auto,...rest}=S;saveFile('glyph-settings.json',new Blob([JSON.stringify({...rest,cols:screenCols},null,1)],{type:'application/json'}))};

let rec=null,actx=null,aDest=null;
function audioTrack(){
  if(!S.sound)return null;
  try{if(!actx){actx=new AudioContext();const n=actx.createMediaElementSource(vid);aDest=actx.createMediaStreamDestination();n.connect(aDest)}
    vid.muted=false;actx.resume();return aDest.stream.getAudioTracks()[0]||null}catch(e){return null}
}
function pickMime(a){for(const m of[a?'video/mp4;codecs=avc1,mp4a.40.2':'video/mp4;codecs=avc1','video/mp4',a?'video/webm;codecs=vp9,opus':'video/webm;codecs=vp9','video/webm'])if(window.MediaRecorder&&MediaRecorder.isTypeSupported(m))return m;return ''}
$('recBtn').onclick=()=>{
  if(exporting){cancelExp=true;return}
  if(recording){rec&&rec.state!=='inactive'&&rec.stop();return}
  if(!isVideo)return;
  if(window.VideoEncoder&&window.VideoFrame)exportVideo().catch(e=>{console.error(e);status('This browser could not render the video frame by frame ('+(e&&e.message||e)+'). Using real-time recording instead.');realtimeRecord()});
  else realtimeRecord();
};
/* frame-by-frame export: seek, render and encode every frame, then write a regular (not fragmented) MP4 */
function seekTo(t){return new Promise(res=>{vid.addEventListener('seeked',()=>res(),{once:true});vid.currentTime=t})}
/* play forward to the next decoded frame and hold it there: no seeking, so long keyframe gaps cost nothing */
function stepFrame(){return new Promise(res=>{let done=false;const fin=v=>{if(!done){done=true;vid.removeEventListener('ended',onEnd);clearTimeout(to);res(v)}};
  const onEnd=()=>fin(null),to=setTimeout(()=>{vid.pause();fin(vid.duration-vid.currentTime<.15?null:-1)},1500);vid.addEventListener('ended',onEnd);
  vid.requestVideoFrameCallback((now,md)=>{vid.pause();fin(md.mediaTime)});vid.play().catch(()=>fin(null))})}
async function exportVideo(){
  const [sw,sh]=srcSize(),ar=sh/sw;let [W,H]=expSize(ar,screenPx);W&=~1;H&=~1;
  /* bits per pixel per frame: dense moving text compresses badly, so the quality setting decides most of the file size */
  const Q={high:[.16,30],balanced:[.09,30],small:[.05,24]}[S.expQ]||[.09,30];
  const cols=expCols(screenCols,W,screenPx),rows=rowsFor(cols,ar),fps=still?Q[1]:30,N=Math.max(1,Math.floor(vid.duration*fps)),br=Math.round(Math.min(40e6,Math.max(1.5e6,W*H*fps*Q[0])));
  let codec=null;
  for(const c of['avc1.640033','avc1.4d0033','avc1.42e033','avc1.640028','avc1.42e028']){try{if((await VideoEncoder.isConfigSupported({codec:c,width:W,height:H,bitrate:br,framerate:fps})).supported){codec=c;break}}catch(e){}}
  if(!codec)throw new Error('no H.264 encoder');
  status('Preparing video export…');
  const {Muxer,StreamTarget}=await import('https://cdn.jsdelivr.net/npm/mp4-muxer@5.1.3/+esm');
  let ab=null,acfg=null;
  if(S.sound&&curFile&&window.AudioEncoder){try{
    ab=await new OfflineAudioContext(2,1,48000).decodeAudioData(await curFile.arrayBuffer());
    acfg={codec:'mp4a.40.2',sampleRate:ab.sampleRate,numberOfChannels:Math.min(2,ab.numberOfChannels),bitrate:160000};
    if(!(await AudioEncoder.isConfigSupported(acfg)).supported){ab=null;acfg=null}}catch(e){ab=null;acfg=null}}
  /* stream the MP4 out in pieces (blobs) instead of one growing buffer, so long videos fit in memory.
     Only the first bytes are kept raw: at the end the muxer goes back and fills in the size of the media box there */
  const head=[],blobs=[];let pend=[],pendN=0,end=0;
  const flushPend=()=>{if(pendN){blobs.push(new Blob(pend));pend=[];pendN=0}};
  const target=new StreamTarget({onData:(data,pos)=>{
    if(pos===end){if(pos<1048576)head.push({pos,data:data.slice()});else{pend.push(data.slice());pendN+=data.byteLength;if(pendN>16777216)flushPend()}end+=data.byteLength;return}
    for(const h of head){const a=Math.max(pos,h.pos),b=Math.min(pos+data.byteLength,h.pos+h.data.byteLength);if(a<b)h.data.set(data.subarray(a-pos,b-pos),a-h.pos)}
    if(pos+data.byteLength>end){const extra=data.subarray(Math.max(0,end-pos));pend.push(extra.slice());pendN+=extra.byteLength;end+=extra.byteLength}}});
  const muxer=new Muxer({target,video:{codec:'avc',width:W,height:H,frameRate:fps},audio:acfg?{codec:'aac',numberOfChannels:acfg.numberOfChannels,sampleRate:acfg.sampleRate}:undefined,fastStart:false,firstTimestampBehavior:'offset'});
  let encErr=null;
  /* the soundtrack goes in first (it is small), then the decoded audio is released before the frames are rendered */
  if(acfg){status('Adding sound…');
    const aenc=new AudioEncoder({output:(c,m)=>muxer.addAudioChunk(c,m),error:e=>{encErr=e}});aenc.configure(acfg);
    const ch=acfg.numberOfChannels,sr=ab.sampleRate,total=Math.min(ab.length,Math.round(vid.duration*sr)),chans=[...Array(ch)].map((_,k)=>ab.getChannelData(k));
    for(let o=0;o<total;o+=4096){const n=Math.min(4096,total-o),buf=new Float32Array(n*ch);for(let k=0;k<ch;k++)buf.set(chans[k].subarray(o,o+n),k*n);
      const ad=new AudioData({format:'f32-planar',sampleRate:sr,numberOfFrames:n,numberOfChannels:ch,timestamp:Math.round(o*1e6/sr),data:buf});aenc.encode(ad);ad.close();
      if(aenc.encodeQueueSize>64)await new Promise(r=>setTimeout(r,0))}
    await aenc.flush();aenc.close();ab=null;if(encErr)throw encErr}
  const venc=new VideoEncoder({output:(c,m)=>muxer.addVideoChunk(c,m),error:e=>{encErr=e}});
  venc.configure({codec,width:W,height:H,bitrate:br,framerate:fps});
  const back=vid.currentTime;exporting=true;cancelExp=false;vid.pause();syncUI();
  $('recBtn').textContent='Cancel export';$('saveVid').classList.add('hide');
  try{
    if(!expCv){expCv=document.createElement('canvas');RX=makeGL(expCv)||make2D(expCv)}
    ensureAtlas();E.setSettings({...S});E.reset();
    const [gw,gh]=E.dims(S.mode,cols,rows);let tone=null;const t0=performance.now(),step=!!vid.requestVideoFrameCallback&&!still;XV.prev=null;
    vid.loop=false;vid.muted=true;vid.playbackRate=1;await seekTo(0);
    let last=-1,base=null,i=0,ts=0,stalls=0;
    for(let k=0;;k++){
      if(cancelExp||encErr)break;
      if(step){let mt=stalls>=2?-1:await stepFrame();if(mt===null)break;
        if(mt===-1){                 // playback stalled (e.g. the tab or window is hidden): seek frame by frame from here on
          const nx=Math.max(0,last)+1/fps;if(nx>=vid.duration-.01)break;stalls++;await seekTo(nx);mt=nx}
        else stalls=0;
        if(mt<=last)continue;last=mt;if(base===null)base=mt;ts=Math.round((mt-base)*1e6)}
      else{if(k>=N)break;if(!still)await seekTo(Math.min(vid.duration-.001,(k+.5)/fps));ts=Math.round(k*1e6/fps)}
      const sn=frameS(step?last:ts/1e6);E.setSettings(sn);
      const G=E.build(cols,rows,grab(gw,gh,sn.crop),{video:true,tone:S.mode==='vword'?tone:null,mask:grabMask(gw,gh,sn)});
      if(S.trip)E.fx(G,XV);
      if(G.stats){const r=G.stats;tone=tone&&S.stabilise?{lo:tone.lo+(r.lo-tone.lo)*.12,hi:tone.hi+(r.hi-tone.hi)*.12,g:tone.g+(r.g-tone.g)*.12}:{...r}}
      RX.draw(G,W,H);
      const fr=new VideoFrame(composite(expCv,sn),{timestamp:ts,duration:Math.round(1e6/fps)});
      venc.encode(fr,{keyFrame:i%(fps*2)===0});fr.close();i++;
      while(venc.encodeQueueSize>3&&!encErr)await new Promise(r=>setTimeout(r,4));
      if(i%3===0){const done=Math.min(1,ts/1e6/vid.duration),el=(performance.now()-t0)/1000,left=done>.02?el/done*(1-done):0;status(`Rendering video… ${Math.round(done*100)}%${left?`, about ${Math.ceil(left)} s left`:''}. Keep this tab open.`)}
    }
    if(cancelExp){venc.close();status('Export cancelled.');return}
    await venc.flush();if(encErr)throw encErr;venc.close();
    muxer.finalize();flushPend();
    lastRec={blob:new Blob(head.map(h=>h.data).concat(blobs),{type:'video/mp4'}),ext:'mp4'};
    $('saveVid').classList.remove('hide');
    status(`Video ready: ${W}×${H}, ${i} frames, ${(lastRec.blob.size/1048576).toFixed(1)} MB MP4${acfg?' with sound':S.sound?' (sound could not be added in this browser)':''}. Tap Save video.`);
  }finally{
    exporting=false;$('recBtn').textContent='Export video';E.reset();resetTemporal();
    vid.currentTime=back;vid.loop=true;if(still)vid.muted=false;vid.play().catch(()=>{});syncUI();dirty=true;
  }
}
function realtimeRecord(){
  if(!isVideo||!out.captureStream||!window.MediaRecorder){status('Video recording is not supported in this browser.');return}
  const [sw,sh]=srcSize(),ar=sh/sw;[recW,recH]=expSize(ar,screenPx);recW=recW&~1;recH=recH&~1;recCols=expCols(screenCols,recW,screenPx);
  const at=audioTrack(),mime=pickMime(!!at);recording=true;syncUI();$('saveVid').classList.add('hide');
  vid.loop=false;vid.pause();resetTemporal();vid.currentTime=0;
  vid.onseeked=()=>{vid.onseeked=null;dirty=true;
    const stream=out.captureStream(30);if(at)stream.addTrack(at);const chunks=[];
    rec=new MediaRecorder(stream,mime?{mimeType:mime,videoBitsPerSecond:recW*recH>4e6?45e6:20e6}:{});
    rec.ondataavailable=e=>e.data.size&&chunks.push(e.data);
    rec.onstop=()=>{recording=false;vid.loop=true;vid.muted=true;vid.onended=null;syncUI();$('recBtn').textContent='Export video';vid.play().catch(()=>{});
      const type=rec.mimeType||mime||'video/webm';lastRec={blob:new Blob(chunks,{type}),ext:type.includes('mp4')?'mp4':'webm'};
      $('saveVid').classList.remove('hide');status(`Recording ready: ${recW}×${recH}, ${(lastRec.blob.size/1048576).toFixed(1)} MB ${lastRec.ext.toUpperCase()}${at?' with sound':''}.`);dirty=true};
    vid.onended=()=>rec&&rec.state!=='inactive'&&rec.stop();
    rec.start();vid.play();$('recBtn').textContent='Stop recording';status(`Recording ${recW}×${recH}… keep this tab open.`);
  };
};
$('saveVid').onclick=()=>{if(lastRec)saveFile('glyph-video.'+lastRec.ext,lastRec.blob)};

/* ---------- start ---------- */
syncUI();src=sampleScene();srcPrev=null;
document.fonts&&document.fonts.load(`700 12px ${FONT}`).then(()=>{fontTag++;dirty=true});
requestAnimationFrame(loop);
}
