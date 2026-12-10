/* ================= ENGINE: pure pixel → cell-grid code, shared by the page and the worker ================= */
function createEngine(){
  let S={},AT={ver:-1,chars:[],slot:new Map(),cov:null,vec:null},shapeLUT=null,vecN=null;
  const rampCache=new Map(),ST={lo:0,hi:1,g:1,ok:false};let prevL=null;
  const FLAT=" .:-=+*o%#@",RAMPS={smooth:" .,:;i1tfLCG08@",simple:" .:-=+*#%@",blocks:" ░▒▓█"};
  const TINTS={green:[61,255,140],amber:[255,184,60],mono:[240,240,240]};
  const BAYER=(()=>{let M=[[0]];for(let s=0;s<3;s++){const n=M.length,N=[];for(let y=0;y<n*2;y++){N.push([]);for(let x=0;x<n*2;x++)N[y].push(M[y%n][x%n]*4+[[0,2],[3,1]][(y/n)|0][(x/n)|0])}M=N}
    const m=new Float32Array(64);for(let y=0;y<8;y++)for(let x=0;x<8;x++)m[y*8+x]=(M[y][x]+.5)/64;return m})();
  function setAtlas(a){AT={ver:a.ver,chars:a.chars,slot:new Map(a.chars.map((c,i)=>[c,i])),cov:a.cov,vec:a.vec};shapeLUT=null;rampCache.clear()}
  function reset(){ST.ok=false;prevL=null}
  function dims(mode,cols,rows){return mode==='half'?[cols,rows*2]:mode==='quad'?[cols*2,rows*2]:mode==='braille'?[cols*2,rows*4]:[cols*2,rows*3]}

  /* nearest glyph by its 2x3 ink layout; cached by quantised key */
  function shapeSlot(v){
    if(!shapeLUT){shapeLUT=new Int16Array(1<<18).fill(-1);vecN=new Float32Array(95*6);const mx=[0,0,0,0,0,0];
      for(let i=0;i<95;i++)for(let k=0;k<6;k++)mx[k]=Math.max(mx[k],AT.vec[i*6+k]);
      for(let i=0;i<95;i++)for(let k=0;k<6;k++)vecN[i*6+k]=AT.vec[i*6+k]/(mx[k]||1)}
    let key=0;for(let k=0;k<6;k++){let q=Math.round(v[k]*7);q=q<0?0:q>7?7:q;key|=q<<(3*k)}
    const hit=shapeLUT[key];if(hit>=0)return hit;
    let tm=0;const t=[0,0,0,0,0,0];for(let k=0;k<6;k++){t[k]=((key>>(3*k))&7)/7;tm+=t[k]}tm/=6;
    let best=0,bd=1e9;
    for(let i=0;i<95;i++){let dd=0,gm=0;for(let k=0;k<6;k++){const g=vecN[i*6+k],e=t[k]-g;dd+=e*e;gm+=g}const em=tm-gm/6;dd+=em*em*3;if(dd<bd){bd=dd;best=i}}
    shapeLUT[key]=best;return best;
  }
  /* ramp: characters ordered by measured ink, mapped by coverage, not by position */
  function rampTable(str){
    const key=str+'|'+AT.ver;if(rampCache.has(key))return rampCache.get(key);
    let ch=[...new Set([...str])].filter(c=>AT.slot.has(c));if(!ch.length)ch=[' ','@'];
    const it=ch.map(c=>({s:AT.slot.get(c),c:AT.cov[AT.slot.get(c)]})).sort((a,b)=>a.c-b.c);
    const lo=it[0].c,hi=it[it.length-1].c||1,T=new Uint16Array(256);
    for(let q=0;q<256;q++){const v=lo+(hi-lo)*q/255;let b=0,bd=1e9;for(const g of it){const e=Math.abs(g.c-v);if(e<bd){bd=e;b=g.s}}T[q]=b}
    const out={T,levels:it.length};rampCache.set(key,out);return out;
  }
  function boxBlur(V,w,h,r){
    const T=new Float32Array(w*h),O=new Float32Array(w*h),k=1/(2*r+1);
    for(let y=0;y<h;y++){const o=y*w;let s=0;for(let x=-r;x<=r;x++)s+=V[o+Math.min(w-1,Math.max(0,x))];
      for(let x=0;x<w;x++){T[o+x]=s*k;s+=V[o+Math.min(w-1,x+r+1)]-V[o+Math.max(0,x-r)]}}
    for(let x=0;x<w;x++){let s=0;for(let y=-r;y<=r;y++)s+=T[Math.min(h-1,Math.max(0,y))*w+x];
      for(let y=0;y<h;y++){O[y*w+x]=s*k;s+=T[Math.min(h-1,y+r+1)*w+x]-T[Math.max(0,y-r)*w+x]}}
    return O;
  }
  /* contrast-limited adaptive histogram equalisation, bilinear between tiles */
  function clahe(V,w,h,clip,div){div=div||40;
    const tx=Math.max(2,Math.min(8,Math.round(w/div))),ty=Math.max(2,Math.min(8,Math.round(h/div))),BINS=64,st=w*h>120000?2:1;
    const tw=w/tx,th=h/ty,maps=[];
    for(let j=0;j<ty;j++)for(let i=0;i<tx;i++){
      const x0=Math.floor(i*tw),x1=Math.floor((i+1)*tw),y0=Math.floor(j*th),y1=Math.floor((j+1)*th);
      const hist=new Float32Array(BINS);let cnt=0;
      for(let y=y0;y<y1;y+=st)for(let x=x0;x<x1;x+=st){hist[Math.min(BINS-1,(V[y*w+x]*BINS)|0)]++;cnt++}
      const lim=Math.max(1,clip*cnt/BINS);let ex=0;
      for(let b=0;b<BINS;b++)if(hist[b]>lim){ex+=hist[b]-lim;hist[b]=lim}
      const add=ex/BINS,map=new Float32Array(BINS);let acc=0;
      for(let b=0;b<BINS;b++){acc+=hist[b]+add;map[b]=acc/Math.max(1,cnt)}
      maps.push(map);
    }
    const O=new Float32Array(w*h);
    for(let y=0;y<h;y++){
      let gy=(y+.5)/th-.5,j0=Math.floor(gy),fy=gy-j0;if(j0<0){j0=0;fy=0}if(j0>=ty-1){j0=ty-2;fy=1}
      const m0=j0*tx,m1=m0+tx;
      for(let x=0;x<w;x++){
        let gx=(x+.5)/tw-.5,i0=Math.floor(gx),fx=gx-i0;if(i0<0){i0=0;fx=0}if(i0>=tx-1){i0=tx-2;fx=1}
        const b=Math.min(BINS-1,Math.max(0,(V[y*w+x]*BINS)|0));
        const a=maps[m0+i0][b],c=maps[m0+i0+1][b],d=maps[m1+i0][b],e=maps[m1+i0+1][b];
        O[y*w+x]=(a*(1-fx)+c*fx)*(1-fy)+(d*(1-fx)+e*fx)*fy;
      }
    }
    return O;
  }
  /* tone works on brightness only; colour rides on top as chroma, so hues never skew */
  function prep(d,w,h,video,opt){
    const n=w*h,R=new Float32Array(n),G=new Float32Array(n),B=new Float32Array(n),Y0=new Float32Array(n),hist=new Uint32Array(256);
    for(let i=0,j=0;i<n;i++,j+=4){const r=d[j]/255,g=d[j+1]/255,b=d[j+2]/255;R[i]=r;G[i]=g;B[i]=b;const y=.2126*r+.7152*g+.0722*b;Y0[i]=y;hist[(y*255+.5)|0]++}
    const pct=q=>{const t=q*n;let a=0;for(let i=0;i<256;i++){a+=hist[i];if(a>=t)return i/255}return 1};
    let lo=0,hi=1,g=1;
    if(S.autoLv){lo=Math.min(pct(.005),.25)*.9;hi=Math.max(pct(.995),.6);if(hi-lo<.1){lo=0;hi=1}}
    if(S.autoExp){let m=(pct(.5)-lo)/(hi-lo);m=Math.min(.98,Math.max(.02,m));
      if(m<.36)g=1-(1-Math.max(.45,Math.log(.42)/Math.log(m)))*.85;
      else if(m>.64)g=1+(Math.min(1.6,Math.log(.55)/Math.log(m))-1)*.6}
    const raw={lo,hi,g};
    if(opt.tone){lo=opt.tone.lo;hi=opt.tone.hi;g=opt.tone.g}
    else if(video&&S.stabilise&&ST.ok){const a=.12;lo=ST.lo+(lo-ST.lo)*a;hi=ST.hi+(hi-ST.hi)*a;g=ST.g+(g-ST.g)*a}
    Object.assign(ST,{lo,hi,g,ok:true});
    const ex=Math.pow(2,S.exposure/100*1.5/2.2),sh=S.shadows/100,hl=S.highlights/100,span=hi-lo,knee=1-.5*hl;
    const LUT=new Float32Array(1025);
    for(let q=0;q<=1024;q++){
      let t=(q/1024-lo)/span;t=t<0?0:t>1?1:t;if(g!==1)t=Math.pow(t,g);t*=ex;
      if(sh>0)t+=sh*1.5*t*(1-t)*(1-t);
      if(hl>0){if(t>knee)t=knee+(1-knee)*Math.tanh((t-knee)/(1-knee));t-=hl*.22*t*t*t*t}
      LUT[q]=t<0?0:t>1?1:t;
    }
    const T=new Float32Array(n);
    for(let i=0;i<n;i++){const f=Y0[i]*1024,q=f|0;T[i]=q>=1024?LUT[1024]:LUT[q]+(LUT[q+1]-LUT[q])*(f-q)}
    const k=S.local/100,sp=S.sharpen/100,c=S.contrast/100*1.4;
    if((k>0||sp>0)&&w>=8&&h>=8){const Bl=boxBlur(T,w,h,1),C=k>0?clahe(Bl,w,h,1.2+k*2.8):null;
      for(let i=0;i<n;i++){let t=T[i];if(C)t+=k*(C[i]-Bl[i]);t+=sp*1.6*(T[i]-Bl[i]);T[i]=t<0?0:t>1?1:t}}
    if(c)for(let i=0;i<n;i++){const t=T[i];T[i]=Math.min(1,Math.max(0,t+c*(t*t*(3-2*t)-t)))}
    if(video&&S.stabilise&&!opt.noTemporal&&prevL&&prevL.length===n){for(let i=0;i<n;i++){const e=T[i]-prevL[i];if(e<.08&&e>-.08)T[i]=prevL[i]+e*.5}}
    prevL=video?T:null;
    const sat=S.sat/100;
    for(let i=0;i<n;i++){
      const yo=Y0[i],yn=T[i],rs=Math.sqrt(Math.min(3,(yn+.03)/(yo+.03))),kk=sat*rs*Math.sqrt(rs);
      const cr=(R[i]-yo)*kk,cg=(G[i]-yo)*kk,cb=(B[i]-yo)*kk;let s=1;
      if(yn+cr>1)s=Math.min(s,(1-yn)/cr);else if(yn+cr<0)s=Math.min(s,yn/-cr);
      if(yn+cg>1)s=Math.min(s,(1-yn)/cg);else if(yn+cg<0)s=Math.min(s,yn/-cg);
      if(yn+cb>1)s=Math.min(s,(1-yn)/cb);else if(yn+cb<0)s=Math.min(s,yn/-cb);
      R[i]=yn+cr*s;G[i]=yn+cg*s;B[i]=yn+cb*s;
    }
    return {w,h,R,G,B,L:T,raw};
  }
  let tintRGB=[255,79,154];
  function paint(a,o,r,g,b,v,light,dim){
    let R,G,B;
    if(S.colorMode==='full'){
      const m=Math.max(r,g,b),lf=S.lift/100;
      if(!light){const V=m+(1-m)*lf*.8,mx=Math.min(1,m*3.5),sc=m>1e-3?V/m:0;R=V+(r*sc-V)*mx;G=V+(g*sc-V)*mx;B=V+(b*sc-V)*mx}
      else{const cap=.72-lf*.2,sc=m>cap?cap/m:1;R=r*sc;G=g*sc;B=b*sc}
    }else{const t=S.colorMode==='custom'?tintRGB:TINTS[S.colorMode];
      if(light){if(S.colorMode==='mono'){R=G=B=20/255}else{R=t[0]/340;G=t[1]/340;B=t[2]/340}}
      else{const f=(.35+.65*v)/255;R=t[0]*f;G=t[1]*f;B=t[2]*f}}
    if(dim!==1){if(light){R=1-(1-R)*dim;G=1-(1-G)*dim;B=1-(1-B)*dim}else{R*=dim;G*=dim;B*=dim}}
    a[o]=R*255;a[o+1]=G*255;a[o+2]=B*255;a[o+3]=255;
  }
  /* Vivid word = the original Glyph Studio colour pipeline, one sample per cell:
     per-channel levels, saturation 140 and contrast +20 on every channel, gentle tone lift,
     then a colour floor that keeps the hue all the way into the shadows. Sliders nudge it from there. */
  function classic(d,cols,rows,W,video,opt){
    const n=cols*rows,R=new Float32Array(n),G=new Float32Array(n),B=new Float32Array(n),L=new Float32Array(n),hist=new Uint32Array(256);
    for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){let r=0,g=0,b=0;
      for(let k=0;k<6;k++){const j=((y*3+(k>>1))*W+x*2+(k&1))*4;r+=d[j];g+=d[j+1];b+=d[j+2]}
      const i=y*cols+x;R[i]=r/1530;G[i]=g/1530;B[i]=b/1530;hist[Math.min(255,((R[i]*.299+G[i]*.587+B[i]*.114)*255)|0)]++}
    let lo=0,hi=1;
    if(S.autoLv){let a=0;for(let i=0;i<256;i++){a+=hist[i];if(a>n*.01){lo=i/255;break}}a=0;for(let i=255;i>=0;i--){a+=hist[i];if(a>n*.01){hi=i/255;break}}if(hi-lo<.05){lo=0;hi=1}}
    const cl=v=>v<0?0:v>1?1:v,sat=1.4*S.sat/115,cf=Math.pow((Math.max(-90,20+S.contrast-10)+100)/100,2),br=S.exposure/200;
    const lev=(lo2,hi2)=>{const sp=hi2-lo2;for(let i=0;i<n;i++){let r=(R[i]-lo2)/sp,g=(G[i]-lo2)/sp,b=(B[i]-lo2)/sp,l=r*.299+g*.587+b*.114;
      r=l+(r-l)*sat;g=l+(g-l)*sat;b=l+(b-l)*sat;r=cl((r-.5)*cf+.5+br);g=cl((g-.5)*cf+.5+br);b=cl((b-.5)*cf+.5+br);R[i]=r;G[i]=g;B[i]=b;L[i]=r*.299+g*.587+b*.114}};
    lev(lo,hi);let g0=1;
    if(S.autoExp){const h2=new Uint32Array(256);for(let i=0;i<n;i++)h2[(L[i]*255)|0]++;let a=0,med=.5;for(let i=0;i<256;i++){a+=h2[i];if(a>=n/2){med=Math.max(i,1)/255;break}}
      if(med<.42)g0=Math.max(.35,Math.log(.45)/Math.log(med))}
    let ge=g0;if(opt.tone){lev(opt.tone.lo,opt.tone.hi);ge=opt.tone.g}
    const raw={lo,hi,g:g0},T=new Float32Array(n),L0=Float32Array.from(L);
    for(let i=0;i<n;i++)T[i]=ge!==1?Math.pow(L[i],ge):L[i];
    const sh=cl(.25+(S.shadows-15)/100);if(sh>0)for(let i=0;i<n;i++){const v=T[i];T[i]=Math.min(1,v+sh*2.6*v*(1-v)*(1-v))}
    const k=cl(.45+(S.local-25)/100);if(k>0&&cols>=8&&rows>=8){const C=clahe(T,cols,rows,2+k*6,24);for(let i=0;i<n;i++)T[i]=T[i]*(1-k)+C[i]*k}
    for(let i=0;i<n;i++){const o=L[i],t=T[i];if(o<.004){R[i]=G[i]=B[i]=t}else{const f=t/o;R[i]=Math.min(1,R[i]*f);G[i]=Math.min(1,G[i]*f);B[i]=Math.min(1,B[i]*f)}L[i]=t}
    return {R,G,B,L,L0,raw};
  }
  function sobel(L,w,h){
    const X=new Float32Array(w*h),Y=new Float32Array(w*h);
    for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){const i=y*w+x;
      X[i]=-L[i-w-1]-2*L[i-1]-L[i+w-1]+L[i-w+1]+2*L[i+1]+L[i+w+1];
      Y[i]=-L[i-w-1]-2*L[i-w]-L[i-w+1]+L[i+w-1]+2*L[i+w]+L[i+w+1]}
    return {X,Y};
  }

  /* ---------- Trip: psychedelic effects. S.time (s), S.bass and S.level (0..1, from the music) drive them ---------- */
  const tripOn=()=>!!S.trip&&(S.tFlow>0||S.tMelt>0||S.tTrail>0||S.tPulse>0||S.tGlow>0||S.tFocus>0||S.tMood>0||S.tReveal);
  const REVEAL=2.2;   // seconds the fly-in takes at the start of a video
  /* melt and breathe: resample the source through a slow liquid wave field, zooming in on bass hits and drum kicks */
  function warp(d,W,H){
    const a=(S.tMelt||0)/100,p=(S.tPulse||0)/100,t=S.time||0,bass=S.bass||0,kick=S.kick||0;
    if(a<=0&&p*(bass+kick)<.01)return d;
    const o=new Uint8ClampedArray(d.length),cx=W/2,cy=H/2,z=1-.05*p*bass-.07*p*kick-.025*a*(1+Math.sin(t*.9)),ax=a*.04*W,ay=a*.03*H;
    const rowX=new Float32Array(H);for(let y=0;y<H;y++){const v=y/H;rowX[y]=ax*Math.sin(v*9.4+t*1.1)+ax*.5*Math.sin(v*23-t*1.9)}
    for(let y=0;y<H;y++){const v=y/H,ry=cy+(y-cy)*z;
      for(let x=0;x<W;x++){const u=x/W;
        let sx=cx+(x-cx)*z+rowX[y]+ax*.3*Math.sin(u*5+v*7+t*.7),sy=ry+ay*Math.sin(u*8.1+t*.8)+ay*.5*Math.sin((u+v)*17-t*1.5);
        sx=sx<0?0:sx>W-1?W-1:sx|0;sy=sy<0?0:sy>H-1?H-1:sy|0;
        const j=(sy*W+sx)*4,k=(y*W+x)*4;o[k]=d[j];o[k+1]=d[j+1];o[k+2]=d[j+2];o[k+3]=255}}
    return o;
  }
  /* colour flow, beat pulse, lyric glow and trails, applied to a finished grid. st keeps the trail between frames */
  const hsv=h=>{const f=k=>{k=(k+h*6)%6;return 1-Math.max(0,Math.min(k,4-k,1))};return [f(5),f(3),f(1)]};
  /* song colour: cool blue-purple when quiet, through magenta, to warm orange-red when the song builds */
  const moodHue=m=>((255+125*m)/360)%1;
  /* fly-in: every cell starts out showing a letter from far away; the offsets shrink to nothing as the picture assembles */
  function scatter(G,p){
    const {cols,rows}=G,n=cols*rows,e=Math.pow(1-p,3),fade=Math.min(1,.15+p*1.4),R=Math.max(cols,rows)*.8*e;
    const idx=G.idx.slice(),A=[G.fg,G.back],C=A.map(a=>a.slice());
    for(let i=0;i<n;i++){
      const x=i%cols,y=(i/cols)|0,h1=Math.sin(i*12.9898)*43758.5453,h2=Math.sin(i*78.233)*12543.13,u1=h1-Math.floor(h1),u2=h2-Math.floor(h2);
      const rad=(.25+.75*u2)*R,sx=Math.round(x+Math.cos(u1*6.2832)*rad),sy=Math.round(y+Math.sin(u1*6.2832)*rad*.6),o=i*4;
      if(sx<0||sy<0||sx>=cols||sy>=rows){for(const a of A){a[o]=a[o+1]=a[o+2]=0}continue}
      const j=sy*cols+sx,q=j*4;G.idx[i]=idx[j];
      for(let k=0;k<2;k++){const a=A[k],c=C[k];a[o]=c[q]*fade;a[o+1]=c[q+1]*fade;a[o+2]=c[q+2]*fade}
    }
  }
  function fx(G,st){
    if(!tripOn()){if(st)st.prev=null;G.gs=1;return G}
    const n=G.cols*G.rows,t=S.time||0,fl=(S.tFlow||0)/100,tr=(S.tTrail||0)/100,pu=(S.tPulse||0)/100,gl=(S.tGlow||0)/100;
    const foc=(S.tFocus||0)/100,md=(S.tMood||0)/100*.55,mh=moodHue(S.mood==null?.5:S.mood),MC=hsv(mh),MC2=hsv((mh+.5)%1);
    /* what counts as the subject: the person found in the photo if there is one, otherwise the brighter parts of the picture */
    const sub=G.subj||G.lum,s0=G.subj?.2:.1,s1=G.subj?.5:.4;
    /* with a person found, the background takes the opposite colours to the person, so a white T-shirt never melts into a white wall */
    const sepK=G.subj&&foc>0?Math.min(1,foc*3):0;
    const bass=S.bass||0,kick=S.kick||0,lvl=S.level||0,light=S.bg==='light'&&G.kind<2,arrs=[G.fg,G.back].concat(G.bg?[G.bg]:[]);
    const spd=.04+.22*fl*(.6+.8*lvl),gain=1+pu*(bass*.45+kick*.9),flash=gl*Math.max(0,1-(S.lineAge==null?9:S.lineAge)/.9);
    const hi=S.hi&&G.wlen?S.hi:null,TAU=6.2832;
    G.gs=1+pu*kick*.18;          // letters swell a little on each drum hit
    if(S.tReveal&&S.time!=null&&t<REVEAL&&G.kind<2)scatter(G,Math.max(0,t)/REVEAL);
    for(let i=0;i<n;i++){
      let sj=1;if(sub&&foc>0){sj=(sub[i]/255-s0)/s1;sj=sj<0?0:sj>1?1:sj*sj*(3-2*sj)}   // 1 on the subject, 0 on the background
      const keep=1-foc+foc*sj,dimF=1-foc*(1-sj)*.88;
      const u=(i%G.cols)/G.cols,v=((i/G.cols)|0)/G.rows;
      const off=.5*(1-sj)*sepK,th=fl>0?TAU*(t*spd+fl*(.55*Math.sin(u*3.1+t*.37)+.45*Math.sin(v*4.3-t*.29)+.35*Math.sin((u+v)*7-t*.8))+.3*pu*bass+off):0;
      const mk=(1-sj)*sepK,mc0=MC[0]+(MC2[0]-MC[0])*mk,mc1=MC[1]+(MC2[1]-MC[1])*mk,mc2=MC[2]+(MC2[2]-MC[2])*mk;
      const c=Math.cos(th),s=Math.sin(th);
      const m00=.213+c*.787-s*.213,m01=.715-c*.715-s*.715,m02=.072-c*.072+s*.928,
            m10=.213-c*.213+s*.143,m11=.715+c*.285+s*.140,m12=.072-c*.072-s*.283,
            m20=.213-c*.213-s*.787,m21=.715-c*.715+s*.715,m22=.072+c*.928+s*.072;
      const rr=.5+.5*Math.cos(th),rg=.5+.5*Math.cos(th-2.094),rb=.5+.5*Math.cos(th+2.094);
      const lit=hi&&(i%G.wlen)>=hi[0]&&(i%G.wlen)<hi[0]+hi[1];
      for(let q=0;q<arrs.length;q++){const A=arrs[q],o=i*4;let r=A[o]/255,g=A[o+1]/255,b=A[o+2]/255;const y0=.2126*r+.7152*g+.0722*b;
        if(fl>0){const R=r*m00+g*m01+b*m02,Gg=r*m10+g*m11+b*m12,B=r*m20+g*m21+b*m22;r=R;g=Gg;b=B;
          const mx=Math.max(r,g,b),mn=Math.min(r,g,b),grey=mx>.02?1-(mx-mn)/mx:1,k=fl*.6*grey;   // paint colour into grey areas too
          r+=(rr*mx-r)*k;g+=(rg*mx-g)*k;b+=(rb*mx-b)*k}
        if(md>0){const mx=Math.max(r,g,b);r+=(mc0*mx-r)*md;g+=(mc1*mx-g)*md;b+=(mc2*mx-b)*md}
        if(fl>0||md>0){   // colour changes hue only: keep each letter as bright as it was, so blues and purples do not darken the picture
          const y1=.2126*r+.7152*g+.0722*b,mx=Math.max(r,g,b);
          if(y1>1e-3&&mx>1e-3){const k=Math.min(y0/y1,1/mx);r*=k;g*=k;b*=k;const y2=y1*k;
            if(y2<y0){const w=Math.min(1,(y0-y2)/Math.max(1e-3,1-y2));r+=(1-r)*w;g+=(1-g)*w;b+=(1-b)*w}}}   // a deep blue cannot reach the brightness: lighten it toward white instead
        if(!light){const k=gain*(1+flash*.9)*dimF*(hi&&q!==1?(lit?1:1+.5*sj):1);r*=k;g*=k;b*=k}      // beat pulse, new-line flash, dim the background, lift the unsung words a little
        else if(foc>0){const k=dimF;r=1-(1-r)*k;g=1-(1-g)*k;b=1-(1-b)*k}
        if(lit&&q!==1){const w=gl*.75*keep;r+=((light?0:1)-r)*w;g+=((light?0:1)-g)*w;b+=((light?0:1)-b)*w}   // the sung word glows white, only on the subject
        A[o]=r*255;A[o+1]=g*255;A[o+2]=b*255}
    }
    if(st&&tr>0&&!light){const key=G.cols+'x'+G.rows+':'+arrs.length,dec=.5+.45*tr;
      if(st.key!==key||!st.prev){st.key=key;st.prev=arrs.map(A=>new Float32Array(A.length))}
      for(let q=0;q<arrs.length;q++){const A=arrs[q],P=st.prev[q];for(let j=0;j<A.length;j++){if((j&3)===3)continue;const p=P[j]*dec;if(p>A[j])A[j]=p;P[j]=A[j]}}}
    else if(st)st.prev=null;
    return G;
  }

  /* the repeating text as glyph slots. S.wsep (lyrics page) keeps a gap between words, and after the last word */
  function wordSlots(){
    const sep=S.wsep||'';let txt=(S.word||'A').trim().replace(/\s+/g,sep);if(sep&&txt)txt+=sep;
    const w=[...txt].map(c=>AT.slot.get(c)??AT.slot.get('?'));return w.length?w:[AT.slot.get('A')];
  }
  /* pixels (already sized by dims) → cell grid */
  function build(cols,rows,d,opt){
    opt=opt||{};const video=!!opt.video,mode=S.mode,light=S.bg==='light'&&mode!=='half'&&mode!=='quad',n=cols*rows,es=S.edge/100;
    const G={cols,rows,kind:0,idx:new Uint16Array(n),fg:new Uint8ClampedArray(n*4),bg:null,back:new Uint8ClampedArray(n*4)};
    tintRGB=[1,3,5].map(i=>parseInt((S.tint||'#ff4f9a').slice(i,i+2),16));
    const [W,H]=dims(mode,cols,rows);let M=opt.mask||null;if(tripOn()){d=warp(d,W,H);if(M)M=warp(M,W,H)}
    if(M){const cw=W/cols,ch=H/rows;G.subj=new Uint8Array(n);   // person mask, averaged per cell
      for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){let a=0,c=0;
        for(let yy=Math.floor(y*ch),y1=Math.floor((y+1)*ch);yy<y1;yy++)for(let xx=Math.floor(x*cw),x1=Math.floor((x+1)*cw);xx<x1;xx++){a+=M[(yy*W+xx)*4];c++}
        G.subj[y*cols+x]=c?a/c:0}}
    const P=prep(d,W,H,video,opt);G.stats=P.raw;
    const setBack=(o,r,g,b)=>{G.back[o]=r*255;G.back[o+1]=g*255;G.back[o+2]=b*255;G.back[o+3]=255};
    const put=(a,o,r,g,b)=>{a[o]=r*255;a[o+1]=g*255;a[o+2]=b*255;a[o+3]=255};
    if(mode==='half'){G.kind=2;G.bg=new Uint8ClampedArray(n*4);
      for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){const i=y*cols+x,a=y*2*W+x,b=a+W;put(G.fg,i*4,P.R[a],P.G[a],P.B[a]);put(G.bg,i*4,P.R[b],P.G[b],P.B[b]);G.idx[i]=1}
      return G}
    if(mode==='quad'){G.kind=3;G.bg=new Uint8ClampedArray(n*4);const J=[0,0,0,0];
      for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){const i=y*cols+x,j0=y*2*W+x*2;J[0]=j0;J[1]=j0+1;J[2]=j0+W;J[3]=j0+W+1;
        let tr=0,tg=0,tb=0,ss=0;
        for(let k=0;k<4;k++){const j=J[k];tr+=P.R[j];tg+=P.G[j];tb+=P.B[j];ss+=P.R[j]*P.R[j]+P.G[j]*P.G[j]+P.B[j]*P.B[j]}
        let best=0,be=ss-(tr*tr+tg*tg+tb*tb)/4,ar=tr/4,ag=tg/4,ab=tb/4,br=ar,bg=ag,bb=ab;
        for(let m=1;m<8;m++){let r=0,g=0,b=0,c=0;for(let k=0;k<3;k++)if(m>>k&1){const j=J[k];r+=P.R[j];g+=P.G[j];b+=P.B[j];c++}
          const c2=4-c,r2=tr-r,g2=tg-g,b2=tb-b,e=ss-(r*r+g*g+b*b)/c-(r2*r2+g2*g2+b2*b2)/c2;
          if(e<be-1e-7){be=e;best=m;ar=r/c;ag=g/c;ab=b/c;br=r2/c2;bg=g2/c2;bb=b2/c2}}
        G.idx[i]=best;put(G.fg,i*4,ar,ag,ab);put(G.bg,i*4,br,bg,bb)}
      return G}
    if(mode==='braille'){G.kind=1;G.lum=new Uint8Array(n);const v=new Float32Array(W*H);
      for(let i=0;i<W*H;i++)v[i]=light?1-P.L[i]:P.L[i];
      if(es>0){const bl=boxBlur(v,W,H,1);for(let i=0;i<W*H;i++)v[i]+=es*1.5*(v[i]-bl[i])}
      const dm=S.dither==='auto'?(video?'ordered':'diffuse'):S.dither;
      if(dm==='diffuse'){for(let y=0;y<H;y++){const dir=y&1?-1:1;for(let xi=0;xi<W;xi++){const x=dir<0?W-1-xi:xi,i=y*W+x,o=v[i]>.5?1:0,e=v[i]-o;v[i]=o;
        const xn=x+dir,xp=x-dir;if(xn>=0&&xn<W)v[i+dir]+=e*7/16;
        if(y+1<H){if(xp>=0&&xp<W)v[i+W-dir]+=e*3/16;v[i+W]+=e*5/16;if(xn>=0&&xn<W)v[i+W+dir]+=e/16}}}}
      else if(dm==='ordered'){for(let y=0;y<H;y++)for(let x=0;x<W;x++){const i=y*W+x;v[i]=v[i]>BAYER[(y&7)*8+(x&7)]?1:0}}
      else for(let i=0;i<W*H;i++)v[i]=v[i]>.5?1:0;
      const bits=[[0,0,1],[0,1,2],[0,2,4],[1,0,8],[1,1,16],[1,2,32],[0,3,64],[1,3,128]];
      for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){let m=0,r=0,g=0,b=0,l=0;
        for(const [dx,dy,bit] of bits){const j=(y*4+dy)*W+x*2+dx;if(v[j]>.5)m|=bit;r+=P.R[j];g+=P.G[j];b+=P.B[j];l+=P.L[j]}
        const i=y*cols+x;G.idx[i]=m;G.lum[i]=l/8*255;paint(G.fg,i*4,r/8,g/8,b/8,l/8,light,1);setBack(i*4,r/8,g/8,b/8)}
      return G}
    if(mode==='vword'){
      const C=classic(d,cols,rows,W,video,opt);G.stats=C.raw;
      let word=wordSlots();G.wlen=word.length;G.lum=new Uint8Array(n);
      const lf=Math.min(1,Math.max(0,.35+(S.lift-45)/100));
      for(let i=0;i<n;i++){const r=C.R[i],g=C.G[i],b=C.B[i],l=C.L[i],o=i*4;let cr,cg,cb;
        if(S.colorMode==='full'){
          if(light){cr=r*.85;cg=g*.85;cb=b*.85}
          else{const m=Math.max(r,g,b);if(m<.002){cr=cg=cb=lf*.35}else{const t=(lf*.6+(1-lf*.6)*m)/m;cr=Math.min(1,r*t);cg=Math.min(1,g*t);cb=Math.min(1,b*t)}}}
        else{const t=S.colorMode==='custom'?tintRGB:(light&&S.colorMode==='mono'?[20,20,20]:TINTS[S.colorMode]),f=(light?(.35+.65*(1-l)):(.25+.75*l))/255;cr=t[0]*f;cg=t[1]*f;cb=t[2]*f}
        if(S.hi){const k=i%word.length;if(k<S.hi[0]||k>=S.hi[0]+S.hi[1]){const q=.3;if(light){cr=1-(1-cr)*q;cg=1-(1-cg)*q;cb=1-(1-cb)*q}else{cr*=q;cg*=q;cb*=q}}}
        G.lum[i]=C.L0[i]*255;G.idx[i]=word[i%word.length];G.fg[o]=cr*255;G.fg[o+1]=cg*255;G.fg[o+2]=cb*255;G.fg[o+3]=255;setBack(o,cr,cg,cb)}
      return G}
    /* glyph modes: a 2x3 sample grid inside every cell */
    const v=new Float32Array(6);let ramp=null,word=null,edgeInfo=null;
    if(mode==='ascii'&&S.chars!=='shape')ramp=rampTable(S.chars==='custom'?(S.custom||' .@'):RAMPS[S.chars]);
    if(mode==='word'){word=wordSlots();G.wlen=word.length}
    G.lum=new Uint8Array(n);
    if(mode==='edge'){
      const {X,Y}=sobel(boxBlur(boxBlur(P.L,W,H,1),W,H,1),W,H),mag=new Float32Array(n),ori=new Float32Array(n);
      for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){let xx=0,yy=0,xy=0;
        for(let dy=0;dy<3;dy++)for(let dx=0;dx<2;dx++){const j=(y*3+dy)*W+x*2+dx,a=X[j],b=Y[j];xx+=a*a;yy+=b*b;xy+=a*b}
        const i=y*cols+x;mag[i]=Math.sqrt(xx+yy);ori[i]=.5*Math.atan2(2*xy,xx-yy)}
      const smp=[];for(let i=0;i<n;i+=3)smp.push(mag[i]);smp.sort((a,b)=>a-b);
      const thr=Math.max(.06,smp[Math.floor(smp.length*(.84-es*.3))]||1);
      edgeInfo={mag,ori,thr,ch:['|','/','-','\\'].map(c=>AT.slot.get(c))};
    }
    const flatT=rampTable(FLAT),shapeBoost=1+es*1.5,flat=mode==='ascii'&&!ramp?flatT:null,dith=ramp?1/Math.max(4,ramp.levels):flat?1/flat.levels:0,flatThr=.16-es*.08;
    for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){
      const i=y*cols+x,b0=y*3*W+x*2,dz=(BAYER[(y&7)*8+(x&7)]-.5)*dith;let r=0,g=0,b=0,m=0;
      for(let k=0;k<6;k++){const j=b0+((k>>1)*W)+(k&1);r+=P.R[j];g+=P.G[j];b+=P.B[j];const l=P.L[j];v[k]=Math.pow(light?1-l:l,.8);m+=v[k]}
      r/=6;g/=6;b/=6;m/=6;const mt=m;m=Math.min(1,Math.max(0,m+dz));let slot,dim=1;
      if(word){const k=i%word.length;slot=word[k];dim=(.1+.9*mt)*(S.hi&&(k<S.hi[0]||k>=S.hi[0]+S.hi[1])?.3:1)}
      else if(edgeInfo){
        if(edgeInfo.mag[i]>edgeInfo.thr){const a=((edgeInfo.ori[i]*180/Math.PI)+180)%180;slot=edgeInfo.ch[a<22.5||a>=157.5?0:a<67.5?1:a<112.5?2:3]}
        else{for(let k=0;k<6;k++)v[k]=Math.max(0,v[k]-.12)*.45;slot=flatT.T[Math.min(255,Math.round(Math.max(0,m-.12)*.5*255))];dim=.8}}
      else if(ramp){slot=ramp.T[Math.min(255,Math.max(0,Math.round(m*255)))]}
      else{let lo=1,hi=0;for(let k=0;k<6;k++){if(v[k]<lo)lo=v[k];if(v[k]>hi)hi=v[k]}
        if(hi-lo<flatThr)slot=flat.T[Math.min(255,Math.max(0,Math.round(m*255)))];
        else{for(let k=0;k<6;k++){const t=mt+(v[k]-mt)*shapeBoost;v[k]=t<0?0:t>1?1:t}slot=shapeSlot(v)}}
      G.idx[i]=slot;G.lum[i]=mt*255;paint(G.fg,i*4,r,g,b,light?1-mt:mt,light,dim);setBack(i*4,r,g,b);
    }
    return G;
  }
  return {setSettings:s=>{S=s},setAtlas,reset,dims,build,fx};
}
