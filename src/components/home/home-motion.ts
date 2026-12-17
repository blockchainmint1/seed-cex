// @ts-nocheck -- ported as-is from the Studio36 homepage concept (plain browser script); typed at its one entry point below.
import * as THREE from "three";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { LOBES } from "./home-art";

/**
 * Starts the homepage motion (3D mark, 3D coin, scroll choreography) inside `root`
 * and returns a function that stops everything. Browser only: load it with import() from an effect.
 */
export function initHomeMotion(root: HTMLElement): () => void {
var RM = matchMedia('(prefers-reduced-motion: reduce)').matches;
var bloomAt = performance.now()+2300;
var G = gsap, ST = ScrollTrigger, T = THREE, ctx = null, refreshTimer = 0, dead = false, disposers = [];
var ac = new AbortController();
function opts(o){return Object.assign({signal:ac.signal},typeof o==='object'&&o?o:{})}
function addEventListener(ev,fn,o){window.addEventListener(ev,fn,opts(o))}
function docOn(ev,fn,o){document.addEventListener(ev,fn,opts(o))}
function docElOn(ev,fn,o){document.documentElement.addEventListener(ev,fn,opts(o))}
var $ = function(s,c){return (c||root).querySelector(s)}, $$ = function(s,c){return Array.prototype.slice.call((c||root).querySelectorAll(s))};

/* ---------- Hero stage: the Seeds mark on a dark mirror floor, light roots spreading from its base, wisps rising above it ---------- */
(function(){
  var cv=$('#stage'),hero=$('.hero'),T=THREE;if(!cv)return;
  var renderer;try{renderer=new T.WebGLRenderer({canvas:cv,antialias:true,alpha:false,powerPreference:'high-performance'})}catch(e){return}
  renderer.setPixelRatio(Math.min(devicePixelRatio||1,1.75));disposers.push(function(){renderer.dispose()});renderer.setClearColor(0x020A06,1);
  var scene=new T.Scene(),cam=new T.PerspectiveCamera(35,1,.1,90),world=new T.Group();scene.add(world);
  var U={uT:{value:0},uGrow:{value:RM?1:0},uA:{value:RM?1:0}},ADD=T.AdditiveBlending;
  function soft(w,h,draw){var c=document.createElement('canvas');c.width=w;c.height=h;draw(c.getContext('2d'),w,h);return new T.CanvasTexture(c)}
  var dotT=soft(128,128,function(g){var r=g.createRadialGradient(64,64,0,64,64,64);r.addColorStop(0,'rgba(255,255,255,1)');r.addColorStop(.35,'rgba(255,255,255,.35)');r.addColorStop(1,'rgba(255,255,255,0)');g.fillStyle=r;g.fillRect(0,0,128,128)});
  var beamT=soft(64,256,function(g,w,h){var v=g.createLinearGradient(0,0,0,h);v.addColorStop(0,'rgba(255,255,255,.9)');v.addColorStop(1,'rgba(255,255,255,0)');g.fillStyle=v;g.fillRect(0,0,w,h);g.globalCompositeOperation='destination-in';var x=g.createLinearGradient(0,0,w,0);x.addColorStop(0,'rgba(0,0,0,0)');x.addColorStop(.5,'rgba(0,0,0,1)');x.addColorStop(1,'rgba(0,0,0,0)');g.fillStyle=x;g.fillRect(0,0,w,h)});
  function glow(tex,col,op,sx,sy){var m=new T.Mesh(new T.PlaneGeometry(1,1),new T.MeshBasicMaterial({map:tex,color:col,transparent:true,opacity:op,blending:ADD,depthWrite:false}));m.scale.set(sx,sy,1);m.userData.op=op;return m}

  // --- the mark, from the real logo outline: two inflated leaves
  function lobe(AB){
    var A=AB[0],B=AB[1],N=A.length,M=14,pos=[],idx=[],i,j,f;
    for(f=0;f<2;f++)for(i=0;i<N;i++)for(j=0;j<=M;j++){var k=j/M,t=k*2-1,w=Math.sqrt(Math.pow(A[i][0]-B[i][0],2)+Math.pow(A[i][1]-B[i][1],2)),h=Math.min(.11,w*.4)*Math.sqrt(Math.max(0,1-t*t*t*t));
      pos.push(A[i][0]+(B[i][0]-A[i][0])*k,A[i][1]+(B[i][1]-A[i][1])*k,(f?-1:1)*h)}
    var S=N*(M+1);
    for(f=0;f<2;f++)for(i=0;i<N-1;i++)for(j=0;j<M;j++){var a=f*S+i*(M+1)+j,b=a+1,c=a+M+1,d=c+1;if(f)idx.push(a,b,c,b,d,c);else idx.push(a,c,b,b,c,d)}
    var geo=new T.BufferGeometry();geo.setAttribute('position',new T.Float32BufferAttribute(pos,3));geo.setIndex(idx);geo.computeVertexNormals();var n=geo.attributes.normal;
    function weld(a,b){var x=n.getX(a)+n.getX(b),y=n.getY(a)+n.getY(b),z=n.getZ(a)+n.getZ(b),l=Math.sqrt(x*x+y*y+z*z)||1;n.setXYZ(a,x/l,y/l,z/l);n.setXYZ(b,x/l,y/l,z/l)}
    for(i=0;i<N;i++){weld(i*(M+1),S+i*(M+1));weld(i*(M+1)+M,S+i*(M+1)+M)}
    // the two pointed tips have no area of their own: point their normals out along the tip
    function tipDir(p,q){var x=p[0]-q[0],y=p[1]-q[1],l=Math.sqrt(x*x+y*y)||1;return [x/l,y/l]}
    var t0=tipDir(A[0],A[3]),t1=tipDir(A[N-1],A[N-4]);
    for(f=0;f<2;f++)for(i=0;i<N;i++)for(j=0;j<=M;j++){var q=f*S+i*(M+1)+j,ln=Math.sqrt(n.getX(q)*n.getX(q)+n.getY(q)*n.getY(q)+n.getZ(q)*n.getZ(q));
      if(i===0||i===N-1||ln<.5){var td=i<N/2?t0:t1;n.setXYZ(q,td[0],td[1],0)}}
    return geo;
  }
  var markV='varying vec3 vN;varying vec3 vV;varying vec3 vP;void main(){vP=position;vec4 m=modelViewMatrix*vec4(position,1.);vN=normalMatrix*normal;vV=normalize(-m.xyz);gl_Position=projectionMatrix*m;}';
  var markF='uniform float uT;uniform float uA;uniform float uK;varying vec3 vN;varying vec3 vV;varying vec3 vP;void main(){float ln=length(vN);vec3 n=ln<.001?vec3(0.,0.,1.):vN/ln;if(!gl_FrontFacing)n=-n;vec3 v=normalize(vV);float fr=pow(1.-max(dot(n,v),0.),2.);float l=dot(n,normalize(vec3(-.3,.75,.6)))*.5+.5;vec3 c=mix(vec3(.02,.58,.14),vec3(.2,1.,.32),smoothstep(.05,.95,l));c+=vec3(.5,.42,0.)*smoothstep(-.9,1.1,vP.x*.6-vP.y)*.32;float sh=smoothstep(.93,1.,sin(vP.y*2.2+vP.x*1.4-uT*.8));c+=vec3(.6,1.,.7)*(fr*.8+sh*.1);gl_FragColor=vec4(c*uK,uA*uK);}';
  var markU={uT:U.uT,uA:U.uA,uK:{value:1}},mirU={uT:U.uT,uA:U.uA,uK:{value:.2}};
  var markMat=new T.ShaderMaterial({uniforms:markU,vertexShader:markV,fragmentShader:markF,transparent:true,side:T.DoubleSide});
  var mirMat=new T.ShaderMaterial({uniforms:mirU,vertexShader:markV,fragmentShader:markF,transparent:true,side:T.DoubleSide});
  var shellMat=new T.ShaderMaterial({uniforms:U,transparent:true,depthWrite:false,side:T.BackSide,blending:ADD,
    vertexShader:'varying vec3 vN;varying vec3 vV;void main(){vec4 m=modelViewMatrix*vec4(position+normal*.1,1.);vN=normalMatrix*normal;vV=normalize(-m.xyz);gl_Position=projectionMatrix*m;}',
    fragmentShader:'uniform float uA;varying vec3 vN;varying vec3 vV;void main(){float ln=length(vN);if(ln<.001)discard;float d=clamp(abs(dot(vN/ln,normalize(vV))),0.,1.);gl_FragColor=vec4(vec3(.12,.95,.3)*pow(d,1.7)*.55*uA,1.);}'});
  var mark=new T.Group(),mirror=new T.Group(),MS=.72;
  LOBES.forEach(function(L){var g=lobe(L);mark.add(new T.Mesh(g,markMat));var s=new T.Mesh(g,shellMat);s.renderOrder=2;mark.add(s);mirror.add(new T.Mesh(g,mirMat))});
  mark.scale.setScalar(MS);mirror.scale.set(MS,-MS,MS);world.add(mirror,mark);

  // --- floor: dark glass over the reflection, a pool of light at the base
  var floor=new T.Mesh(new T.PlaneGeometry(90,60),new T.MeshBasicMaterial({color:0x020A06,transparent:true,opacity:.62,depthWrite:false}));floor.rotation.x=-Math.PI/2;floor.renderOrder=1;scene.add(floor);
  var pool=glow(dotT,0xC8FF9A,.9,3.4,3.4);pool.rotation.x=-Math.PI/2;pool.position.y=.004;pool.renderOrder=3;world.add(pool);
  var pool2=glow(dotT,0x1BED50,.3,13,9);pool2.rotation.x=-Math.PI/2;pool2.position.y=.003;pool2.renderOrder=3;world.add(pool2);
  // --- atmosphere: halo behind the mark, a beam from above, haze on the horizon
  var halo=glow(dotT,0x1BED50,.42,7.5,7.5);halo.position.set(0,1,-1.2);world.add(halo);
  var beam=glow(beamT,0x9CFFB4,.34,2.2,7);beam.position.set(.15,4.2,-.7);beam.rotation.z=-.06;world.add(beam);
  var haze=glow(dotT,0x1BED50,.3,70,3.2);haze.position.set(0,.1,-16);scene.add(haze);

  // --- roots of light running out across the floor
  (function(){
    var pos=[],aux=[],idx=[],s=11,v=0;function rnd(){s=(s*9301+49297)%233280;return s/233280}
    for(var i=0;i<72;i++){
      var lat=rnd()<.72,a=lat?(rnd()<.5?1:-1)*(Math.PI/2+(rnd()-.5)*1.5):(rnd()-.5)*1.3,dx=Math.sin(a),dz=Math.cos(a),L=2.6+rnd()*rnd()*11,amp=.12+rnd()*.5,fq=1+rnd()*3,sd=rnd(),w0=(i<12?.09:.022)+rnd()*.05,N=56;
      for(var j=0;j<=N;j++){var t=j/N,d=t*L,o=Math.sin(t*fq*Math.PI+sd*6.28)*amp*Math.pow(t,.8),x=dx*d-dz*o,z=dz*d+dx*o,w=(i%2?0:1)*(w0*Math.pow(1-t,.8)+.004);
        pos.push(x-dz*w,.006,z+dx*w, x+dz*w,.006,z-dx*w);aux.push(t,-1,sd, t,1,sd);
        if(j<N)idx.push(v,v+1,v+2,v+1,v+3,v+2);v+=2}
    }
    var g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(pos,3));g.setAttribute('aQ',new T.Float32BufferAttribute(aux,3));g.setIndex(idx);
    var m=new T.Mesh(g,new T.ShaderMaterial({uniforms:U,transparent:true,depthWrite:false,blending:ADD,side:T.DoubleSide,
      vertexShader:'attribute vec3 aQ;varying vec3 vQ;void main(){vQ=aQ;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader:'uniform float uT;uniform float uGrow;uniform float uA;varying vec3 vQ;void main(){float t=vQ.x;float rv=smoothstep(uGrow,uGrow-.18,t);float core=pow(1.-abs(vQ.y),1.8);float flow=pow(.5+.5*sin(t*7.-uT*(.3+vQ.z*.25)+vQ.z*40.),3.);float fade=pow(1.-t,1.5);vec3 c=mix(vec3(1.,1.,.72),vec3(.16,1.,.34),smoothstep(0.,.22,t));gl_FragColor=vec4(c*core*fade*(.3+.45*flow)*rv*uA,1.);}'}));
    m.renderOrder=4;m.frustumCulled=false;world.add(m);
  })();

  // --- wisps rising from the mark
  (function(){
    var P=[],Q=[],idx=[],v=0,s=5;function rnd(){s=(s*9301+49297)%233280;return s/233280}
    for(var k=0;k<9;k++){var x0=-.15+rnd()*.85,y0=1+rnd()*.7,hg=2.2+rnd()*2.2,w=.1+rnd()*.34,sd=rnd(),N=70;
      for(var j=0;j<=N;j++){P.push(x0,y0,hg,w, x0,y0,hg,w);Q.push(j/N,-1,sd, j/N,1,sd);if(j<N)idx.push(v,v+1,v+2,v+1,v+3,v+2);v+=2}}
    var g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(new Array(v*3).fill(0),3));g.setAttribute('aP',new T.Float32BufferAttribute(P,4));g.setAttribute('aQ',new T.Float32BufferAttribute(Q,3));g.setIndex(idx);
    var m=new T.Mesh(g,new T.ShaderMaterial({uniforms:U,transparent:true,depthWrite:false,blending:ADD,side:T.DoubleSide,
      vertexShader:'attribute vec4 aP;attribute vec3 aQ;uniform float uT;varying vec3 vQ;void main(){vQ=aQ;float h=aQ.x;float sw=(sin(h*3.1+uT*.42+aQ.z*6.)*.46+sin(h*7.3-uT*.66+aQ.z*11.)*.14)*h;vec3 p=vec3(aP.x+sw+aQ.y*aP.w*(.25+.75*sin(h*3.1416))*(1.-h*.45),aP.y+h*aP.z,-.3-aQ.z*.5);gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);}',
      fragmentShader:'uniform float uT;uniform float uA;uniform float uGrow;varying vec3 vQ;void main(){float h=vQ.x;float a=pow(1.-abs(vQ.y),1.7)*smoothstep(0.,.12,h)*pow(1.-h,1.25)*(.5+.5*sin(h*19.-uT*1.5+vQ.z*30.))*smoothstep(.35,1.,uGrow);vec3 c=mix(vec3(.55,1.,.6),vec3(.08,.85,.28),h);gl_FragColor=vec4(c*a*.6*uA,1.);}'}));
    m.frustumCulled=false;m.renderOrder=5;world.add(m);
  })();

  // --- gold arcs far behind, catching a slow sheen
  var arcMat=function(sd){return new T.ShaderMaterial({uniforms:{uT:U.uT,uA:U.uA,uS:{value:sd}},transparent:true,depthWrite:false,blending:ADD,
    vertexShader:'varying vec2 vU;void main(){vU=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:'uniform float uT;uniform float uA;uniform float uS;varying vec2 vU;void main(){float sh=pow(.5+.5*sin(vU.x*9.-uT*.22+uS),10.);float e=smoothstep(0.,.08,vU.x)*smoothstep(1.,.92,vU.x);gl_FragColor=vec4(vec3(.86,.72,.4)*(.16+.9*sh)*e*uA,1.);}'})};
  var arcs=[];[[-6.5,4.6,-7,5.2,.9,-.5,.05,1],[7.5,1.2,-8,5.6,1.3,2.1,.04,3.4],[-2,6.4,-10,7.5,.7,-.2,.03,5.2]].forEach(function(a){
    var m=new T.Mesh(new T.TorusGeometry(a[3],a[6],8,140,Math.PI*a[4]),arcMat(a[7]));m.position.set(a[0],a[1],a[2]);m.rotation.set(.25,a[5]*.2,a[5]);arcs.push(m)});

  // --- sparks on the floor and dust in the air
  (function(){
    var pos=[],aS=[],n=innerWidth<700?120:260;
    for(var i=0;i<n;i++){var air=i%4===0;pos.push((Math.random()-.5)*18,air?Math.random()*3.4:.02,-9+Math.random()*13);aS.push(Math.random(),air?1:0)}
    var g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(pos,3));g.setAttribute('aS',new T.Float32BufferAttribute(aS,2));
    var m=new T.Points(g,new T.ShaderMaterial({uniforms:U,transparent:true,depthWrite:false,blending:ADD,
      vertexShader:'attribute vec2 aS;uniform float uT;varying float vA;void main(){vec3 p=position;if(aS.y>.5){p.y=mod(p.y+uT*.06*(.4+aS.x),3.4);p.x+=sin(uT*.3+aS.x*20.)*.15;}float tw=pow(.5+.5*sin(uT*(.8+aS.x*2.2)+aS.x*40.),3.);vA=tw;vec4 m=modelViewMatrix*vec4(p,1.);gl_PointSize=(10.+aS.x*26.)*(.35+tw)/-m.z;gl_Position=projectionMatrix*m;}',
      fragmentShader:'uniform float uA;varying float vA;void main(){float d=length(gl_PointCoord-.5);float a=smoothstep(.5,0.,d);gl_FragColor=vec4(vec3(.82,1.,.6)*a*a*(.25+vA)*uA,1.);}'}));
    m.frustumCulled=false;
  })();

  // --- staging
  var W=0,H=0,camZ=6.5,lookY=.79,intro={rot:RM?0:-1.25,sc:RM?1:.55},spx=0,spy=0,fx=0,fy=0,px=0,py=0,seen=true,raf=0,dpr=renderer.getPixelRatio();
  function size(){var r=hero.getBoundingClientRect();W=Math.max(1,r.width);H=Math.max(1,r.height);renderer.setSize(W,H,false);cam.aspect=W/H;
    if(cam.aspect>1.05){camZ=13;lookY=-1.37;world.position.x=0}else{camZ=13;lookY=-1.3;world.position.x=0}
    cam.updateProjectionMatrix()}
  function frame(now){raf=0;if(dead)return;
    var t=now*.001,sp=Math.max(0,Math.min(1,scrollY/Math.max(1,H)));U.uT.value=t;spx+=(px-spx)*.04;spy+=(py-spy)*.04;fx+=(px-fx)*.09;fy+=(py-fy)*.09;
    var by=MS*1.02+.05+Math.sin(t*.7)*.05,ry=intro.rot+Math.sin(t*.33)*.5+fx*Math.PI*1.3,tx=fy*.55+Math.sin(t*.47)*.07;
    mark.position.y=by;mark.rotation.y=ry;mark.rotation.x=tx;mirror.rotation.x=-tx;mark.scale.setScalar(MS*intro.sc);mirror.position.y=-by;mirror.rotation.y=ry;mirror.scale.set(MS*intro.sc,-MS*intro.sc,MS*intro.sc);
    halo.position.x=fx*1.6;pool.position.x=fx*.5;beam.rotation.z=-.06-fx*.35;halo.material.opacity=halo.userData.op*U.uA.value*(.9+.1*Math.sin(t*1.3));pool.material.opacity=pool.userData.op*U.uA.value;pool2.material.opacity=pool2.userData.op*U.uA.value;beam.material.opacity=beam.userData.op*U.uA.value*(.8+.2*Math.sin(t*.6));haze.material.opacity=haze.userData.op*U.uA.value;
    for(var i=0;i<arcs.length;i++)arcs[i].rotation.z+=.0006*(i%2?-1:1);
    cam.position.set(Math.sin(t*.19)*.18+spx*.55,.45+Math.sin(t*.26)*.03-spy*.06+sp*.7,camZ+sp*2.6);cam.lookAt(spx*.05,lookY+sp*.5,0);
    renderer.render(scene,cam);
    if(seen&&!RM&&!document.hidden)raf=requestAnimationFrame(frame)}
  function kick(){if(!dead&&!raf)raf=requestAnimationFrame(frame)}
  size();root.classList.add('stage-on');
  var rt;addEventListener('resize',function(){clearTimeout(rt);rt=setTimeout(function(){size();kick()},120)});
  addEventListener('pointermove',function(e){px=e.clientX/innerWidth-.5;py=e.clientY/innerHeight-.5},{passive:true});
  docOn('visibilitychange',kick);docElOn('pointerleave',function(){px=0;py=0});
  if(window.IntersectionObserver)new IntersectionObserver(function(en){seen=en[0].isIntersecting;if(seen)kick()}).observe(hero);
  cv.addEventListener('webglcontextlost',function(e){e.preventDefault();root.classList.remove('stage-on')});
  // intro: light spreads along the floor, then the mark turns into place
  if(G&&!RM){G.to(U.uGrow,{value:1,duration:3.2,ease:'power2.out',delay:.15});G.to(U.uA,{value:1,duration:1.8,ease:'power2.out',delay:.1});G.to(intro,{rot:0,duration:2.6,ease:'expo.out',delay:.25});G.to(intro,{sc:1,duration:2,ease:'expo.out',delay:.25})}
  else{U.uGrow.value=1;U.uA.value=1;intro.rot=0;intro.sc=1}
  kick();
})();


/* ---------- GSAP choreography ---------- */
if(!RM){ G.registerPlugin(ST); ctx=G.context(function(){
  // split headings into masked words, keep the accessible name whole
  $$('[data-split]').forEach(function(h){var t=h.textContent.trim();h.setAttribute('aria-label',t);
    h.innerHTML=t.split(' ').map(function(w){return '<span class="w" aria-hidden="true"><span>'+w+'</span></span>'}).join(' ');
    G.from($$('.w>span',h),{yPercent:115,rotate:4,duration:1,ease:'expo.out',stagger:.07,scrollTrigger:{trigger:h,start:'top 86%',once:true}});
  });
  // hero intro
  $$('.hero h1 .w>span').forEach(function(s){s.innerHTML=s.textContent.split('').map(function(c){return '<span class="ch">'+c+'</span>'}).join('')});
  G.set('.hero h1 .ch',{autoAlpha:0});var caretOn=null;function caretTo(el){if(caretOn)caretOn.classList.remove('caret');caretOn=el;if(el)el.classList.add('caret')}
  var intro=G.timeline({defaults:{ease:'expo.out'}});
  intro.to('.hero h1 .ch',{autoAlpha:1,duration:.01,ease:'none',stagger:{each:.06,onStart:function(){caretTo(this.targets()[0])}},onComplete:function(){G.delayedCall(2,function(){caretTo(null)})}},.4)
       .from('.hero p.mono',{letterSpacing:'.5em',autoAlpha:0,duration:1.4},.3)
       .from('.hero .lede',{y:28,autoAlpha:0,filter:'blur(10px)',duration:1.1,clearProps:'filter'},.75)
       .from('.hero .cta-row>*',{y:34,scale:.85,autoAlpha:0,duration:.9,stagger:.12,ease:'back.out(1.8)',clearProps:'transform'},.95)
       .from('.fact',{y:36,autoAlpha:0,duration:1,stagger:.1},.8);
  // generic reveals
  ST.batch('.rv',{start:'top 90%',once:true,onEnter:function(b){b.forEach(function(e){e.style.transition='none'});G.from(b,{y:44,autoAlpha:0,duration:1,ease:'expo.out',stagger:.08,clearProps:'transform,opacity,visibility',onComplete:function(){b.forEach(function(e){e.style.transition=''})}})}});
  // sparklines draw in
  $$('.spark path').forEach(function(p){G.from(p,{strokeDashoffset:1,duration:1.4,ease:'power2.out',scrollTrigger:{trigger:p,start:'top 92%',once:true}})});
  // hero hands over to the next section: it sinks back and dims while the sheet below slides up over it
  G.to('.hero',{yPercent:50,ease:'none',scrollTrigger:{trigger:'.hero',start:'top top',end:'bottom top',scrub:true}});
  G.to('#stage',{autoAlpha:.4,ease:'power1.in',scrollTrigger:{trigger:'.hero',start:'top top',end:'bottom top',scrub:true}});
  G.to('.facts',{autoAlpha:.35,ease:'power2.in',scrollTrigger:{trigger:'.hero',start:'top top',end:'bottom top',scrub:true}});
  // hero parallax out
  G.to('.hero-grid>div:first-child',{scale:.95,autoAlpha:.35,transformOrigin:'50% 100%',ease:'power2.in',scrollTrigger:{trigger:'.hero',start:'top top',end:'bottom top',scrub:true}});
  // pinned how it works: the scroll plays the trade
  var mm=G.matchMedia();
  mm.add('(min-width: 960px) and (min-height: 720px)',function(){
    var pin=$('#howPin'),steps=$$('.step'),stage=$('#flow');pin.classList.add('js-pin');
    var tl=G.timeline({defaults:{ease:'power2.out',duration:1},scrollTrigger:{trigger:pin,start:'center center',end:'+=1500',pin:true,scrub:.6,anticipatePin:1,invalidateOnRefresh:true,
      onUpdate:function(s){var k=Math.min(2,Math.floor(s.progress*3.001));steps.forEach(function(el,i){el.classList.toggle('on',i===k)})}}});
    G.set(['#nB','#nC'],{autoAlpha:.35,scale:.92});G.set('#tok',{autoAlpha:0,scale:0});
    tl.fromTo('#nA',{autoAlpha:.35,scale:.92},{autoAlpha:1,scale:1},0)
      .fromTo('#w1 i',{scaleX:0},{scaleX:1},1).to('#nB',{autoAlpha:1,scale:1},1)
      .fromTo('#w2 i',{scaleX:0},{scaleX:1},2).to('#tok',{autoAlpha:1,scale:1,duration:.2},2).to('#tok',{x:function(){return stage.offsetWidth*.68},ease:'power1.inOut'},2).to('#nC',{autoAlpha:1,scale:1,duration:.6},2.4).to('#tok',{autoAlpha:0,scale:2.4,duration:.25},2.75);
    return function(){pin.classList.remove('js-pin');steps.forEach(function(el,i){el.classList.toggle('on',i===0)})};
  });
  // the zero rolls into place
  G.from('#zero',{rotateX:-90,yPercent:40,autoAlpha:0,duration:1.4,ease:'expo.out',scrollTrigger:{trigger:'.proof',start:'top 70%',once:true}});
  },root);
  refreshTimer=setTimeout(function(){if(!dead)ST.refresh()},600);
}


/* ---------- Three.js: one copper coin that docks into each coin slot ---------- */
if(!RM){ try{ initCoin() }catch(err){ root.classList.remove('gl') } }
function initCoin(){
  var cv=$('#gl');if(!cv||!$('#coinDrag'))return;
  var renderer=new T.WebGLRenderer({canvas:cv,alpha:true,antialias:true});
  renderer.setPixelRatio(Math.min(devicePixelRatio||1,1.75));disposers.push(function(){renderer.dispose()});
  var scene=new T.Scene(),cam=new T.PerspectiveCamera(30,1,10,20000),W=0,H=0;
  function size(){W=innerWidth;H=innerHeight;renderer.setSize(W,H,false);cam.aspect=W/H;cam.position.z=(H/2)/Math.tan(Math.PI/12);cam.updateProjectionMatrix()}
  size();addEventListener('resize',size);

  function face(mode,back){ // mode: 'c' colour, 'b' bump
    var c=document.createElement('canvas');c.width=c.height=1024;var g=c.getContext('2d'),col=mode==='c';
    if(col){var r=g.createRadialGradient(360,300,40,512,512,600);r.addColorStop(0,'#F6CFA2');r.addColorStop(.45,'#C98A52');r.addColorStop(1,'#6B3F1D');g.fillStyle=r}else g.fillStyle='#777';
    g.fillRect(0,0,1024,1024);
    var hi=col?'rgba(255,233,206,.95)':'#fff',lo=col?'rgba(62,32,10,.75)':'#111';
    g.lineWidth=26;g.strokeStyle=hi;g.beginPath();g.arc(512,512,492,0,7);g.stroke();
    g.lineWidth=8;g.strokeStyle=lo;g.beginPath();g.arc(512,512,468,0,7);g.stroke();
    g.fillStyle=hi;for(var i=0;i<72;i++){var a=i/72*Math.PI*2;g.beginPath();g.arc(512+Math.cos(a)*440,512+Math.sin(a)*440,6,0,7);g.fill()}
    g.textAlign='center';g.textBaseline='middle';
    if(!back){
      g.save();g.translate(512,390);g.scale(160,-160);g.fillStyle=hi;LOBES.forEach(function(L){g.beginPath();L[0].forEach(function(p,i){if(i)g.lineTo(p[0],p[1]);else g.moveTo(p[0],p[1])});L[1].slice().reverse().forEach(function(p){g.lineTo(p[0],p[1])});g.closePath();g.fill()});
      g.restore();
      g.fillStyle=hi;g.font='800 170px Manrope, system-ui, sans-serif';g.fillText('seeds',512,690);
    }else{
      g.strokeStyle=hi;g.lineWidth=20;g.lineCap='round';[70,130,190].forEach(function(rr){g.beginPath();g.arc(512,560,rr,-2.3,-.84);g.stroke()});
      g.fillStyle=hi;g.beginPath();g.arc(512,560,24,0,7);g.fill();
      g.font='500 44px "IBM Plex Mono", monospace';var s='TAP TO UNLOCK  •  COLD STORAGE  •  YOUR KEYS  •  ',n=s.length;
      for(var k=0;k<n;k++){var an=k/n*Math.PI*2-Math.PI/2;g.save();g.translate(512+Math.cos(an)*380,512+Math.sin(an)*380);g.rotate(an+Math.PI/2);g.fillText(s[k],0,0);g.restore()}
    }
    var t=new T.CanvasTexture(c);t.anisotropy=8;return t;
  }
  function edgeTex(){var c=document.createElement('canvas');c.width=64;c.height=8;var g=c.getContext('2d');g.fillStyle='#C98A52';g.fillRect(0,0,64,8);g.fillStyle='#6B3F1D';g.fillRect(0,0,28,8);
    var t=new T.CanvasTexture(c);t.wrapS=T.RepeatWrapping;t.repeat.set(110,1);return t}
  var coin=new T.Group(),TH=.13;
  function mat(back){return new T.MeshPhongMaterial({map:face('c',back),bumpMap:face('b',back),bumpScale:.035,specular:0x5A3A1E,shininess:28})}
  var front=new T.Mesh(new T.CircleGeometry(1,128),mat(false));front.position.z=TH/2;
  var rear=new T.Mesh(new T.CircleGeometry(1,128),mat(true));rear.position.z=-TH/2;rear.rotation.y=Math.PI;
  var rim=new T.Mesh(new T.CylinderGeometry(1,1,TH,128,1,true),new T.MeshPhongMaterial({map:edgeTex(),specular:0x5A3A1E,shininess:28}));rim.rotation.x=Math.PI/2;
  coin.add(front,rear,rim);scene.add(coin);coin.scale.setScalar(.001);
  if(document.fonts&&document.fonts.ready) document.fonts.ready.then(function(){[front,rear].forEach(function(m,i){m.material.map=face('c',!!i);m.material.bumpMap=face('b',!!i);m.material.needsUpdate=true})});

  scene.add(new T.AmbientLight(0xFFFFFF,.34));
  var key=new T.DirectionalLight(0xFFFFFF,.68);key.position.set(-1.2,1.8,2.2);scene.add(key);
  var rimL=new T.DirectionalLight(0xFFC890,.22);rimL.position.set(2.2,-.6,1.6);scene.add(rimL);
  var spot=new T.PointLight(0xFFFFFF,.1,0,2);scene.add(spot);

  // drifting seed particles
  var N=innerWidth<700?50:130,pos=new Float32Array(N*3),spd=[];
  for(var i=0;i<N;i++){pos[i*3]=(Math.random()-.5)*2400;pos[i*3+1]=(Math.random()-.5)*1600;pos[i*3+2]=-Math.random()*900;spd.push(.15+Math.random()*.5)}
  var pg=new T.BufferGeometry();pg.setAttribute('position',new T.BufferAttribute(pos,3));
  var dot=document.createElement('canvas');dot.width=dot.height=32;var dg=dot.getContext('2d'),rg=dg.createRadialGradient(16,16,0,16,16,16);rg.addColorStop(0,'#fff');rg.addColorStop(1,'rgba(255,255,255,0)');dg.fillStyle=rg;dg.fillRect(0,0,32,32);
  var pts=new T.Points(pg,new T.PointsMaterial({size:7,map:new T.CanvasTexture(dot),color:0x1BED50,transparent:true,opacity:.55,depthWrite:false,blending:T.AdditiveBlending}));

  var slots=$$('[data-coin]'),px=0,py=0,spin=.4,vel=0,dragging=false,lastX=0,lastT=0,lastScroll=scrollY;
  var cur={x:0,y:0,s:.001},running=true,bloomed=false;
  addEventListener('pointermove',function(e){px=e.clientX/W-.5;py=e.clientY/H-.5},{passive:true});
  // drag to spin with momentum (showcase slot)
  var drag=$('#coinDrag');
  var downX=0,downT=0,pop=0;
  drag.addEventListener('pointerdown',function(e){dragging=true;lastX=downX=e.clientX;lastT=downT=performance.now();vel=0;drag.setPointerCapture(e.pointerId)});
  drag.addEventListener('pointermove',function(e){if(!dragging)return;var now=performance.now(),dx=e.clientX-lastX;spin+=dx*.012;vel=dx*.012/Math.max(1,(now-lastT)/16);lastX=e.clientX;lastT=now});
  // a tap (no real drag) flips the coin
  drag.addEventListener('pointerup',function(e){if(dragging&&Math.abs(e.clientX-downX)<8&&performance.now()-downT<400){var rc=drag.getBoundingClientRect();vel=(e.clientX<rc.left+rc.width/2?-1:1)*.42;pop=1}dragging=false});
  drag.addEventListener('pointercancel',function(){dragging=false});
  drag.setAttribute('role','button');drag.setAttribute('tabindex','0');drag.setAttribute('aria-label','Spin the SEEDS coin');drag.addEventListener('keydown',function(e){if(e.key==='Enter'||e.key===' '){e.preventDefault();vel=.42;pop=1}});
  docOn('visibilitychange',function(){running=!document.hidden;if(running&&!dead)requestAnimationFrame(frame)});
  root.classList.add('gl');

  function frame(){
    if(dead||!running)return;
    // dock to the most visible slot
    var best=null,bestEl=null,ratio=0;
    slots.forEach(function(el){var r=el.getBoundingClientRect(),v=(Math.min(r.bottom,H)-Math.max(r.top,0))/r.height;if(v>ratio){ratio=v;best=r;bestEl=el}});
    var tx=cur.x,ty=cur.y,ts=.001;
    if(best&&ratio>.12){tx=best.left+best.width/2-W/2;ty=H/2-(best.top+best.height/2);ts=Math.min(best.width,best.height)*.4*Math.min(1,ratio*1.4)}
    if(!bloomed){if(bestEl===slots[0]&&performance.now()<bloomAt)ts=.001;else{bloomed=true;if(bestEl===slots[0])vel=.4}}
    var k=cur.s<2?1:.14;cur.x+=(tx-cur.x)*k;cur.y+=(ty-cur.y)*k;cur.s+=(ts-cur.s)*.1;
    pop*=.9;coin.position.set(cur.x,cur.y,0);coin.scale.setScalar(Math.max(cur.s*(1+pop*.07),.001));
    // spin: idle drift, scroll energy, drag momentum
    var sy=scrollY,dy=sy-lastScroll;lastScroll=sy;
    if(!dragging){vel+=dy*.00045;vel*=.955;spin+=vel+.0045}
    coin.rotation.y=spin+px*.5;coin.rotation.x=-.22+py*.45;coin.rotation.z=Math.sin(performance.now()*.0006)*.06;
    spot.position.set(cur.x+px*W*.9,cur.y-py*H*.9,cur.s*1.6+120);
    // particles
    var p=pg.attributes.position.array;for(var i=0;i<N;i++){p[i*3+1]+=spd[i]+Math.abs(dy)*.03;if(p[i*3+1]>900)p[i*3+1]=-900}
    pg.attributes.position.needsUpdate=true;pts.position.x=-px*40;pts.rotation.z=px*.02;
    renderer.render(scene,cam);requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  cv.addEventListener('webglcontextlost',function(e){e.preventDefault();running=false;root.classList.remove('gl')});
}

return function(){
  dead=true;ac.abort();clearTimeout(refreshTimer);
  if(ctx)ctx.revert();
  disposers.forEach(function(d){try{d()}catch(e){}});
  root.classList.remove('gl','stage-on');
};
}
