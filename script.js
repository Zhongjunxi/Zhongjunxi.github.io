'use strict';
const $ = selector => document.querySelector(selector);
const canvas = $('canvas'), ctx = canvas.getContext('2d');
const sprite = new Image();
sprite.src = 'nailong.png';
const HOLD = 1800;
const BAR_BY_NEED=true, FLIP_EVERY_JUMP=false, WATERLINE_Z=-150;
const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
const clamp01=x=>Math.max(0,Math.min(1,x));
const radians=degrees=>degrees*Math.PI/180;
const meter=$('#meter'), meterCtx=meter.getContext('2d');
const DISTANCE_PER_MS = 0.00245, GRAVITY = 1650, CENTER_RADIUS = 0.105;
let islands, index, pos, camera, state, start, power, distance, score, combo, best = 0, owner;
let width, height, scale, last = performance.now();
try { best = Number(localStorage.getItem('island-diary-best')) || 0; } catch {}
$('#best').textContent = best;
const muteButton = $('#mute');
const AudioEngine = window.AudioContext || window.webkitAudioContext;
let muted = false, audio, output, chargeVoice;
try { muted = localStorage.getItem('island-diary-muted') === 'true'; } catch {}

function syncMuteButton() {
  muteButton.setAttribute('aria-pressed', String(muted));
  muteButton.title = muted ? '恢复音效' : '开启静音';
}
syncMuteButton();

// Open or resume the audio device inside a user gesture (including on mobile).
function unlockSound() {
  if (muted || !AudioEngine) return;
  try {
    if (!audio) {
      audio = new AudioEngine();
      output = audio.createGain();
      output.gain.value = 0.2;
      output.connect(audio.destination);
    }
    if (audio.state !== 'running') audio.resume().catch(() => {});
  } catch { /* The game remains playable without an audio device. */ }
}

// Frequencies are [seconds from onset, Hz]. Keep every voice finite.
function tone(wave, pitches, duration, volume, delay = 0) {
  if (muted || !output) return;
  const oscillator = audio.createOscillator(), envelope = audio.createGain();
  const at = audio.currentTime + delay;
  oscillator.type = wave;
  oscillator.frequency.setValueAtTime(pitches[0][1], at);
  for (const [offset, hz] of pitches.slice(1)) {
    oscillator.frequency.exponentialRampToValueAtTime(hz, at + offset);
  }
  envelope.gain.setValueAtTime(0.001, at);
  envelope.gain.exponentialRampToValueAtTime(volume, at + 0.012);
  envelope.gain.exponentialRampToValueAtTime(0.001, at + duration);
  oscillator.connect(envelope);
  envelope.connect(output);
  oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); };
  oscillator.start(at);
  oscillator.stop(at + duration + 0.01);
  return {oscillator, envelope};
}
function startChargeSound(){
  if(muted || !output || chargeVoice)return;
  const oscillator=audio.createOscillator(), envelope=audio.createGain();
  const vibrato=audio.createOscillator(), depth=audio.createGain();
  const at=audio.currentTime;
  oscillator.frequency.value=185;vibrato.frequency.value=7.5;depth.gain.value=0;
  vibrato.connect(depth);depth.connect(oscillator.detune);
  envelope.gain.setValueAtTime(.001,at);envelope.gain.setTargetAtTime(.24,at,.016);
  oscillator.connect(envelope);envelope.connect(output);
  oscillator.onended=()=>{oscillator.disconnect();envelope.disconnect();vibrato.disconnect();depth.disconnect();};
  vibrato.start();oscillator.start();
  chargeVoice={oscillator,envelope,vibrato,depth};
}
function tuneCharge(ratio){
  if(!chargeVoice)return;
  const at=audio.currentTime;
  chargeVoice.oscillator.frequency.setTargetAtTime(185+430*Math.log1p(ratio),at,.025);
  chargeVoice.depth.gain.setTargetAtTime(ratio>1.6?38:0,at,.02);
}
let noiseBuffer;
function noiseBurst(seconds,frequency,volume){
  if(muted || !output)return;
  if(!noiseBuffer){
    noiseBuffer=audio.createBuffer(1,Math.ceil(audio.sampleRate*.3),audio.sampleRate);
    const samples=noiseBuffer.getChannelData(0);
    for(let i=0;i<samples.length;i++)samples[i]=Math.random()*2-1;
  }
  const source=audio.createBufferSource(), filter=audio.createBiquadFilter(), gain=audio.createGain();
  const at=audio.currentTime;
  source.buffer=noiseBuffer;filter.type='bandpass';filter.frequency.setValueAtTime(frequency,at);
  filter.frequency.exponentialRampToValueAtTime(frequency*.28,at+seconds);
  gain.gain.setValueAtTime(.001,at);gain.gain.linearRampToValueAtTime(volume,at+.009);
  gain.gain.exponentialRampToValueAtTime(.001,at+seconds);
  source.connect(filter);filter.connect(gain);gain.connect(output);
  source.onended=()=>{source.disconnect();filter.disconnect();gain.disconnect();};
  source.start(at);source.stop(at+seconds);
}
function stopChargeSound() {
  if (!chargeVoice) return;
  const {oscillator, envelope} = chargeVoice;
  const now = audio.currentTime;
  envelope.gain.cancelScheduledValues(now);
  envelope.gain.setTargetAtTime(0.001, now, 0.006);
  oscillator.stop(now + 0.035);
  chargeVoice.vibrato.stop(now+.035);
  chargeVoice = null;
}
function landingSound(streak) {
  const note = 660 * 2 ** (Math.min(streak, 8) / 12);
  tone('sine', [[0,note]], 0.17, 0.55);
  if (streak) tone('sine', [[0,note*1.5]], 0.22, 0.45, 0.075);
}
function startFall(now) {
  const edge=state==='edge';
  const dx=edge?slip.x:flight?.dx||0,dy=edge?slip.y:flight?.dy||0;
  const length=Math.hypot(dx,dy)||1;
  const travel=state==='jump' ? .35 : 0;
  fallVisual={edge,side:dx-dy>=0?1:-1,dx:travel*dx/length,dy:travel*dy/length};
  state = 'fall';
  start = now;
  tone('triangle', [[0,320],[0.34,68]], 0.42, 0.65);
}
muteButton.onclick = () => {
  muted = !muted;
  if (muted) stopChargeSound();
  else {unlockSound();if(state==='charge')startChargeSound();}
  if (output) output.gain.setTargetAtTime(muted ? 0 : 0.2, audio.currentTime, 0.005);
  try { localStorage.setItem('island-diary-muted', String(muted)); } catch {}
  syncMuteButton();
};
const stops = {
  hall: {name:'本部大樓', colors:['#edb699','#b7604d','#904c42'], cheer:'GPA 4.3！'},
  station: {name:'香港大學', colors:['#85aaba','#355f80','#274763'], cheer:'赶上早八！'},
  tram: {name:'叮叮車', colors:['#b1ca9a','#518772','#376958'], cheer:'叮叮，有位！'},
  taxi: {name:'的士', colors:['#e8dac6','#c25348','#943e3d'], cheer:'上車喇！'},
  tea: {name:'絲襪奶茶', colors:['#ce9561','#ffeac3','#edcea8'], cheer:'饮茶先啦！', bonus:3},
  crest: {name:'HKU', colors:['#90b991','#287663','#1a584d'], cheer:'港大之光！', bonus:5}
};
// Artwork rotates independently within each ruleset (six-stop bag).
// A moving tram, a time limit or a special reward keeps its original frequency.
const blockGroups={hall:[1,6,7],station:[2],tram:[3],taxi:[4],crest:[5,8,9],tea:[10]};
const blockNames=['本部大樓','香港大學站','叮叮車','紅的士','中銀大廈','尖沙咀鐘樓','霓虹茶餐廳','彩虹邨','怪獸大廈','絲襪奶茶'];
const blockWaterline=[74, 63, 73, 146, 63, 65, 67, 75, 65, 106];
const variants=new Map(), blockImages=new Map(), photos=new Map();
// File order matches bg1.jpg through bg10.jpg. Focus controls the mobile crop.
const landmarks=[
  {name:'维多利亚港',focus:.38}, {name:'太平山顶',focus:.55},
  {name:'旺角街头',focus:.53}, {name:'尖沙咀星光大道',focus:.62},
  {name:'彩虹邨篮球场',focus:.48}, {name:'怪兽大厦',focus:.5},
  {name:'中环摩天轮',focus:.51}, {name:'香港大学本部大楼',focus:.5},
  {name:'天星小轮',focus:.53}, {name:'石澳村',focus:.49}
];
const levelBanner=$('#level-banner');
levelBanner.onanimationend=event=>{
  if(event.target===levelBanner)levelBanner.hidden=true;
};
function announceLandmark(level,landmark){
  levelBanner.querySelector('.level-number').textContent='LEVEL '+level+' ·';
  levelBanner.querySelector('.level-place').textContent=landmark.name;
  levelBanner.hidden=false;
  for(const animation of levelBanner.getAnimations({subtree:true}))animation.currentTime=0;
  if(!muted){
    [659.25,830.61,987.77,1318.51].forEach((hz,i)=>{
      tone('sine',[[0,hz]],.19,.32,.035+i*.045);
    });
  }
}
const FADE_MS=950;
let currentPhoto=0, incomingPhoto=null, fadeStart=0;
function localImage(cache,key,url){
  if(!cache.has(key)){
    const img=new Image();
    img.decoding='async';
    img.src=url;
    cache.set(key,img);
  }
  return cache.get(key);
}
function photo(n){
  return localImage(photos,n,'./assets/bg/bg'+(n+1)+'.jpg');
}
function readyImage(img){return img.complete && img.naturalWidth>0;}
function nextSkin(kind){
  let deck=variants.get(kind);
  if(!deck || !deck.length){
    deck=blockGroups[kind].slice();
    for(let j=deck.length-1;j>0;j--){
      const k=Math.floor(Math.random()*(j+1));[deck[j],deck[k]]=[deck[k],deck[j]];
    }
    variants.set(kind,deck);
  }
  return deck.pop();
}
let bag = [], popups = [], rings = [];
let flight, occupiedUntil, impactAt, lightShow;
let footing, touchdown, slip, landingDust = [];
let launchVisual, fallVisual, splashVisual, landingVisual, breathExit;
const WATER_HIT_MS=600*Math.sqrt(-WATERLINE_Z/220);
function windupRatio(now){
  if(state!=='charge')return 0;
  const from=riderAt(now),to=tileAt(islands[index+1],now);
  const need=Math.hypot(to.x-from.x,to.y-from.y)/DISTANCE_PER_MS;
  return Math.max(0,now-start)/Math.max(1,need);
}
function tilePress(i,now){
  if(i===index && state==='charge')return 8*power;
  if(!launchVisual || launchVisual.tile!==i)return 0;
  const t=clamp01((now-launchVisual.at)/180);
  // Release the weight continuously, overshoot two pixels, then settle.
  return t<.35 ? launchVisual.sink*(1-t/.35)-2*Math.sin(t/.35*Math.PI/2) : -2*(1-t)/.65*Math.cos((t-.35)/.65*Math.PI/2);
}
const RUSH_MS = 3000;
function drawStop() {
  if (!bag.length) {
    bag = Object.keys(stops);
    for (let i=bag.length-1;i>0;i--) {
      const j=Math.floor(Math.random()*(i+1));
      [bag[i],bag[j]]=[bag[j],bag[i]];
    }
  }
  return bag.pop();
}
function makeTile(x, y, kind, skin=nextSkin(kind)) {
  const moving = score >= 15 && kind === 'tram';
  return {
    x, y, kind, skin, moving, phase:Math.random()*Math.PI*2,
    size:score >= 10 && Math.random()<.5 ? .60+Math.random()*.2 : 1,
    rush:score >= 15 && !moving && Math.random()<.28,
    badge:Math.random()<.18, sinkAt:null
  };
}
function extend() {
  const p = islands.at(-1);
  const far = score >= 10 && Math.random()<.5;
  // Keep the gaps between moving stops within the normal charge range.
  const gap = far ? 2.78+Math.random()*(p.moving ? .12 : .35) : 1.70+Math.random();
  const right = Math.random()<.5;
  islands.push(makeTile(p.x+(right ? gap : 0), p.y+(right ? 0 : gap), drawStop()));
}
function tileAt(tile, now) {
  // Opposite world-axis offsets move a tram horizontally on screen.
  const drift = tile.moving ? .24*Math.sin(now*.00185+tile.phase) : 0;
  return {x:tile.x+drift, y:tile.y-drift};
}
function reset() {
  bag=[]; popups=[]; rings=[];stopChargeSound();
  launchVisual=fallVisual=splashVisual=landingVisual=null;breathExit=-Infinity;
  index=score=combo=power=lightShow=0;
  footing={x:0,y:0}; touchdown=-Infinity; slip=null; landingDust=[];
  occupiedUntil=null; flight=null; impactAt=-Infinity;
  variants.clear();
  currentPhoto=0;incomingPhoto=null;levelBanner.hidden=true;
  photo(0);photo(1);
  islands=[makeTile(0,0,'hall',1)];
  islands[0].badge=false;
  extend();
  pos={x:0,y:0,z:0}; camera={x:0,y:0};
  owner=null; state='ready';
  $('#end').hidden=true; $('#score').textContent=0;
  $('#hint').textContent=''; $('#tip').hidden=false;
}
function classify(position, tile, now) {
  const center=tileAt(tile,now);
  const dx=Math.abs(position.x-center.x), dy=Math.abs(position.y-center.y);
  if (Math.hypot(dx,dy)<=CENTER_RADIUS*tile.size) return 'center';
  const offset=Math.max(dx,dy)/tile.size;
  if (offset<=.55) return 'safe';
  if (offset<=.72) return 'edge';
  return 'miss';
}
function expireRush(now) {
  if (occupiedUntil === null || now < occupiedUntil) return false;
  occupiedUntil=null; owner=null; power=0;
  stopChargeSound();
  islands[index].sinkAt=now;
  $('#hint').textContent='迟到喇！';
  startFall(now);
  return true;
}
// Store the point of contact in platform coordinates so only a moving
// platform can move the rider after touchdown.
function standOn(tile, now) {
  const center=tileAt(tile,now);
  footing={x:pos.x-center.x,y:pos.y-center.y};
}
function riderAt(now) {
  const center=tileAt(islands[index],now);
  return {x:center.x+footing.x,y:center.y+footing.y};
}
function horizontalDirection(from,to) {
  return (to.x-from.x)-(to.y-from.y)>=0 ? 1 : -1;
}
function charge(id) {
  if ((state !== 'ready' && state !== 'settle') || expireRush(performance.now())) return;
  unlockSound();
  breathExit=state==='ready'?performance.now():-Infinity;
  startChargeSound();
  state = 'charge'; owner = id; start = performance.now();
}
function release(id, cancel = false) {
  if (state !== 'charge' || owner !== id) return;
  const now=performance.now();
  if (expireRush(now)) return;
  owner = null;
  stopChargeSound();
  if (cancel) {state = 'ready'; power = 0; return;}
  tone('triangle', [[0,195],[0.07,680],[0.16,440]], 0.2, 0.65);
  distance=DISTANCE_PER_MS*Math.max(0,now-start);
  const from=riderAt(now), to=tileAt(islands[index+1],now);
  const gap=Math.hypot(to.x-from.x,to.y-from.y);
  const duration=1000*Math.min(.94,.32+.244*Math.sqrt(distance));
  flight={from,dx:distance*(to.x-from.x)/gap,dy:distance*(to.y-from.y)/gap,
    duration,facing:horizontalDirection(from,to),flip:combo>=3};
  launchVisual={at:now,tile:index,sink:8*clamp01((now-start)/HOLD)};
  noiseBurst(.11,2100,.4);
  power=0; state='jump'; start=now;
}
canvas.onpointerdown = e => {
  if (e.button !== 0 || (state !== 'ready' && state !== 'settle')) return;
  canvas.setPointerCapture(e.pointerId); charge(e.pointerId);
};
canvas.onpointerup = e => release(e.pointerId);
canvas.onlostpointercapture = canvas.onpointercancel = e => release(e.pointerId,true);
window.onkeydown = e => {if(e.code === 'Space' && e.target !== muteButton && $('main').dataset.mode === 'play'){e.preventDefault(); if(!e.repeat) charge('key');}};
window.onkeyup = e => {if(e.code === 'Space') release('key');};
window.onblur = () => release(owner,true);
function begin() {
  unlockSound();
  reset();
  $('#intro').hidden=true;
  $('.guide').hidden=false;
  $('main').dataset.mode='play';
}
$('#credits-open').onclick=()=>$('#credits').showModal();
$('#play').onclick=begin;
$('#again').onclick=begin;
function titleFor(points) {
  if(points>=60) return '维港跳岛传说';
  if(points>=30) return '港岛连跳达人';
  if(points>=10) return '薄扶林带路人';
  return '港大迎新生';
}
function endGame() {
  state='over';levelBanner.hidden=true;
  $('main').dataset.mode='end';
  $('#rank').textContent=titleFor(score);
  $('#total').textContent=score;
  $('.guide').hidden=true;
  $('#end').hidden=false;
  $('#again').focus();
}
function contactEffect(now, streak, warning=0, badge=false) {
  touchdown=now;
  impactAt=streak?now:-Infinity;
  landingVisual={warning,badge,x:pos.x,y:pos.y};
  rings.push({x:pos.x,y:pos.y,born:now,strong:streak>0});
  const count=streak ? 6 : 4;
  for(let i=0;i<count;i++){
    const angle=i/count*2*Math.PI;
    landingDust.push({x:pos.x,y:pos.y,born:now,angle,speed:22+10*Math.sin(i*3.1),gold:streak>0});
  }
}
function landOn(tile, hit, now) {
  combo = hit==='center' ? combo+1 : 0;
  landingSound(combo);
  const stop=stops[tile.kind], bonus=stop.bonus || 0;
  const badgePoints=tile.badge ? 5 : 0;
  const gain=(combo ? 2*combo : 1)+bonus+badgePoints;
  if (badgePoints) {
    tile.badge=false;
    popups.push({x:pos.x,y:pos.y,born:now,text:'GPA +5',badge:true});
  }
  if (combo || bonus) {
    popups.push({x:pos.x,y:pos.y,born:now,text:stop.cheer+'  +'+(gain-badgePoints)});
  }
  standOn(tile,now);
  const offset=Math.max(Math.abs(footing.x),Math.abs(footing.y))/tile.size;
  const warning=hit==='safe' && offset>.35 ? (footing.x-footing.y>=0?1:-1) : 0;
  contactEffect(now,combo,warning,Boolean(badgePoints));
  if(badgePoints){
    tone('sine',[[0,880]],.18,.35,.08);tone('sine',[[0,1320]],.22,.32,.17);
  }
  $('#hint').textContent=(combo ? '圆心连击 × '+combo : blockNames[tile.skin-1])+'　+'+gain;
  score+=gain; $('#score').textContent=score; $('#tip').hidden=score>=10;
  if(score>best){
    best=score; $('#best').textContent=best;
    try{localStorage.setItem('island-diary-best',best);}catch{}
  }
  index++; extend();
  occupiedUntil=tile.rush ? now+RUSH_MS : null;
  state='settle'; start=now;
}
function update(now,dt) {
  const tile=islands[index], target=islands[index+1];
  const current=tileAt(tile,now), next=tileAt(target,now);
  const age=now-start;
  if(state==='ready' || state==='charge' || state==='settle'){
    Object.assign(pos,riderAt(now));
    expireRush(now);
  }
  if(state==='charge') {
    power=clamp01(age/HOLD);
    tuneCharge(windupRatio(now));
  } else if(state==='jump') {
    const t=Math.min(1,Math.max(0,age/flight.duration));
    pos.x=flight.from.x+flight.dx*t;
    pos.y=flight.from.y+flight.dy*t;
    pos.z=.5*GRAVITY*(flight.duration/1000)**2*t*(1-t);
    if(t===1){
      // Resolve contact at the end of the flight, even on a late animation frame.
      const contact=start+flight.duration;
      const hit=classify(pos,target,contact), originHit=classify(pos,tile,contact);
      if(hit==='center' || hit==='safe') landOn(target,hit,contact);
      else if(originHit==='center' || originHit==='safe'){
        if(!expireRush(now)){
          standOn(tile,contact); contactEffect(contact,0);
          landingSound(0); state='settle'; start=contact; combo=0;
          $('#hint').textContent='留在原地';
        }
      } else if(hit==='edge' || originHit==='edge'){
        const edgeTile=hit==='edge' ? target : tile;
        const center=tileAt(edgeTile,contact);
        slip={tile:edgeTile,x:pos.x-center.x,y:pos.y-center.y};
        state='edge'; start=contact; $('#hint').textContent='脚下打滑！';
      } else {startFall(now); $('#hint').textContent='落空了';}
    }
  } else if(state==='settle'){
    if(age>=180) state='ready';
  } else if(state==='edge'){
    const center=tileAt(slip.tile,now), slide=1+.43*Math.min(1,age/480)**3;
    pos.x=center.x+slip.x*slide; pos.y=center.y+slip.y*slide;
    if(age>=180) startFall(now);
  }
  else if(state==='fall'){
    const fallTime=now-start;
    pos.z=-220*(fallTime/600)**2;
    if(pos.z<=WATERLINE_Z){
      const impact=start+WATER_HIT_MS;
      splashVisual={at:impact,x:pos.x+fallVisual.dx,y:pos.y+fallVisual.dy};
      state='splash';start=impact;
      noiseBurst(.26,3200,.8);tone('sine',[[0,215],[.14,78]],.2,.55);
    }
  }
  if(state==='splash' && now-start>=500)endGame();
  const follow=1-Math.exp(-dt*5);
  camera.x+=(pos.x+.36*(next.x-current.x)-camera.x)*follow;
  camera.y+=(pos.y+.36*(next.y-current.y)-camera.y)*follow;
  lightShow+=((Math.floor(score/15)%2)-lightShow)*(1-Math.exp(-dt*2.1));
  paintMeter(now);

  landingDust=landingDust.filter(p=>now-p.born<400);
  rings=rings.filter(p=>now-p.born<460);
}
function project(x,y,z=0){return [(x-camera.x-y+camera.y)*65,(camera.x+camera.y-x-y)*35-z];}
function brushes(ctx) {
  function polygon(points,color){
    ctx.beginPath(); points.forEach(([x,y],i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y));ctx.closePath();ctx.fillStyle=color;ctx.fill();
  }
  function oval(x,y,rx,ry,color){
    ctx.beginPath();ctx.ellipse(x,y,rx,ry,0,0,Math.PI*2);ctx.fillStyle=color;ctx.fill();
  }
  function rect(x,y,w,h,color){
    ctx.fillStyle=color;ctx.fillRect(x,y,w,h);
  }
  function line(points,color,weight=1){
    ctx.beginPath();points.forEach(([x,y],i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y));
    ctx.strokeStyle=color;ctx.lineWidth=weight;ctx.stroke();
  }
  function label(text,x,y,size,color){
    ctx.fillStyle=color;ctx.font='bold '+size+'px system-ui,sans-serif';
    ctx.textAlign='center';ctx.fillText(text,x,y);
  }
  return {polygon,oval,rect,line,label};
}
const {polygon,oval,rect,line,label}=brushes(ctx);
const tileImages=new Map();
const topCorners=[[-94,0],[0,-50],[94,0],[0,50]];
function tileArt(tile) {
  const key=tile.kind+(tile.rush?'-rush':'');
  if(tileImages.has(key)) return tileImages.get(key);
  const art=document.createElement('canvas');
  art.width=440; art.height=344;
  const ctx=art.getContext('2d');
  ctx.setTransform(2,0,0,2,220,128);
  const {polygon,oval,rect,line,label}=brushes(ctx);
  const kind=tile.kind, [top,left,right]=stops[kind].colors;
  const depth=kind==='tram'?50:36;
  if(kind==='tea'){
    ctx.beginPath();ctx.ellipse(76,18,22,13,-.42,0,Math.PI*2);ctx.strokeStyle='#ffeac3';ctx.lineWidth=8;ctx.stroke();
    oval(0,37,87,31,'#eed6b3');
    oval(0,33,83,27,'#fff5dd');
  }
  // Draw each facade in its own sheared coordinate system.
  for(const side of [-1,1]){
    ctx.save();
    ctx.transform(1,side===-1?50/94:-50/94,0,1,side===-1?-94:0,side===-1?0:50);
    rect(0,0,94,depth,side===-1?left:right);
    if(kind==='hall'){
      for(let row=0;row<4;row++){
        rect(0,row*9,94,1,'#f1b49470');
        for(let col=10+row%2*9;col<94;col+=19)rect(col,row*9,1,9,'#f1b49470');
      }
      for(let j=0;j<4;j++){
        const wx=9+j*21;
        oval(wx+6,14,7,8,'#ffe2bd');rect(wx-1,14,14,14,'#ffe2bd');
        oval(wx+6,14,5,6,'#566963');rect(wx+1,14,10,11,'#566963');
      }
      rect(0,0,94,4,'#ffe4c6');
    }else if(kind==='tram' || kind==='taxi'){
      const rows=kind==='tram'?[5,24]:[4];
      for(const row of rows){
        for(let j=0;j<5;j++)rect(4+j*18,row,14,10,'#c6e2d7');
      }
      if(side===1)label(kind==='tram'?'堅尼地城  ◇  03':'的士  TAXI',47,depth-4,10,'#fff5d4');
      for(const wx of [15,76]){oval(wx,depth,7,6,'#35464b');oval(wx,depth,3,2.5,'#bbc8bc');}
    }else if(kind==='station'){
      rect(0,3,94,2,'#73bccb');
      label(side===-1?'香港大學':'HKU  ●',47,25,15,'#fff');
    }else if(kind==='tea'){
      rect(0,4,94,2,'#b66b4f');
      label(side===-1?'絲襪奶茶':'茶餐廳',47,26,14,'#9f4939');
    }else{
      rect(0,2,94,2,'#ddc585');
      if(side===-1){
        polygon([[34,7],[60,7],[59,21],[47,30],[35,21]],'#f7df99');
        polygon([[37,10],[57,10],[56,20],[47,26],[38,20]],'#3d8166');
        label('H',47,21,12,'#fff2cf');
      }else label('H K U',47,27,17,'#ffe6aa');
    }
    const shade=ctx.createLinearGradient(0,0,12,depth);
    shade.addColorStop(0,side===1?'#fff1b955':'#ffe9c72b');
    shade.addColorStop(.36,'#21224a00');
    shade.addColorStop(1,side===1?'#171a4480':'#0c17339e');
    rect(0,0,94,depth,shade);
    rect(0,depth-2,94,1.5,'#21334742');
    ctx.restore();
  }
  polygon(topCorners,top);
  const sheen=ctx.createLinearGradient(-54,45,42,-39);
  sheen.addColorStop(0,'#38464c36');sheen.addColorStop(.55,'#fff5cf20');sheen.addColorStop(1,'#fff9d99a');
  polygon(topCorners,sheen);
  const trim={hall:'#ff96b0',tea:'#ffc26c',taxi:'#ff778e',tram:'#71ffd7',crest:'#68edce',station:'#70ceff'}[kind];
  ctx.save();ctx.shadowColor=trim;ctx.shadowBlur=7;
  line([[-94,0],[0,-50],[94,0],[0,50],[-94,0]],trim,2.2);
  ctx.shadowBlur=0;line([[0,49],[93,0],[30,-34]],'#f4ffffdc',1.15);ctx.restore();
  if(kind==='tea'){
    polygon([[-82,0],[0,-43],[82,0],[0,43]],'#b97942');
    line([[-43,-11],[-12,-28],[12,-25]],'#f4c593',3);
  }else if(kind==='hall'){
    polygon([[-34,-23],[-16,-33],[-1,-25],[-19,-15]],'#f6d2a9');
    rect(-24,-44,11,23,'#f9d4a7');
    polygon([[-28,-44],[-18,-58],[-9,-44]],'#708e7a');
    oval(-18.5,-38,3.4,3.4,'#655e51');
  }else if(kind==='taxi'){
    rect(-16,-33,34,13,'#fff5ce');label('TAXI',1,-23,9,'#a54234');
  }else if(kind==='tram'){
    line([[-12,-24],[1,-40],[18,-50]],'#456b5a',3);
  }
  if(tile.rush){
    ctx.save();ctx.transform(1,-50/94,0,1,0,50);
    rect(3,3,88,depth-5,'#ad3946');label('早八急赶  3s',47,depth-8,14,'#fff0d4');
    ctx.restore();
  }
  tileImages.set(key,art);
  return art;
}
function softEllipse(x,y,rx,ry,core,rim){
  ctx.save();ctx.translate(x,y);ctx.scale(rx,ry);
  const fade=ctx.createRadialGradient(0,0,0,0,0,1);
  fade.addColorStop(0,core);fade.addColorStop(.48,rim);fade.addColorStop(1,'rgba(0,0,0,0)');
  oval(0,0,1,1,fade);ctx.restore();
}
function island(i,now,reflection=false){
  const tile=islands[i], center=tileAt(tile,now);
  const sink=tile.sinkAt===null ? 0 : Math.min(220,220*((now-tile.sinkAt)/600)**2);
  const visualSink=tilePress(i,now);
  const [x,y]=project(center.x,center.y,-sink-visualSink);
  const image=localImage(blockImages,tile.skin,'./assets/blocks/b'+tile.skin+'.png');
  const textured=readyImage(image);
  const art=textured ? image : tileArt(tile);
  const depth=tile.kind==='tram'?50:36;
  ctx.save();ctx.translate(x,y);ctx.scale(tile.size,tile.size);
  if(reflection){
    // Sample mirrored bands from the actual facade; wave phase shifts each strip.
    const waterline=textured ? blockWaterline[tile.skin-1] : depth+50;
    softEllipse(0,waterline+4,93,14,'#24474d3d','#294c5228');
    ctx.translate(0,waterline+4);ctx.scale(1,-.44);
    for(let band=0;band<15;band++){
      const sourceY=waterline-(band+1)*9;
      const dx=Math.sin(now*.0016+band*.85+tile.phase)*(1+band*.16);
      ctx.globalAlpha=(1-band/15)**1.6*(.25+lightShow*.06);
      if(textured){
        ctx.drawImage(art,0,(sourceY+215)*2.5,art.width,20,-112+dx,-(band+1)*9,224,8);
      }else{
        ctx.drawImage(art,0,(sourceY+64)*2,440,16,-110+dx,-(band+1)*9,220,8);
      }
    }
    ctx.restore();return;
  }
  if(textured){
    // Standardized transparent atlas: the terrace centre is (280, 537.5) pixels.
    ctx.drawImage(art,-112,-215,224,370);
    if(tile.rush){
      rect(-21,52,42,15,'#812438ee');label('早八 · 3s',0,63,9,'#fff4dc');
    }
  }else ctx.drawImage(art,-110,-64,220,172);
  if(i>index){
    // Project the scoring circle with the same isometric transform as the roof.
    const radius=CENTER_RADIUS*Math.SQRT2;
    ctx.beginPath();ctx.ellipse(0,0,radius*65,radius*35,0,0,Math.PI*2);
    ctx.strokeStyle='#263039a6';ctx.lineWidth=3.4;ctx.stroke();
    ctx.strokeStyle='#e0fff9';ctx.lineWidth=1.5;ctx.stroke();oval(0,0,2,1,'#fff5ce');
  }
  if(state!=='over' && pos.z>=0 && Math.abs(pos.x-center.x)<tile.size+1 && Math.abs(pos.y-center.y)<tile.size+1){
    // Clip the contact shadow to the receiving roof, including at moving edges.
    ctx.save();ctx.beginPath();topCorners.forEach(([px,py],n)=>n?ctx.lineTo(px,py):ctx.moveTo(px,py));ctx.closePath();ctx.clip();
    const [footX,footY]=project(pos.x,pos.y);
    ctx.translate((footX-x)/tile.size,(footY+visualSink-y)/tile.size);ctx.scale(1/tile.size,1/tile.size);
    const lift=Math.min(1,pos.z/120);
    ctx.globalAlpha=1-lift*.66;
    softEllipse(-3-lift*5,0,29-lift*13,9-lift*4,'#20272b99','#2827325c');
    ctx.globalAlpha=(1-lift)**3;
    softEllipse(0,0,16,4.5,'#282225bf','#28222565');
    ctx.restore();
  }
  if(tile.badge){
    const hover=Math.sin(now*.003+tile.phase);
    ctx.translate(7,-35+hover*3);
    softEllipse(0,0,35,30,'#ffd164a8','#ffcf5b54');
    ctx.scale(.22+.78*Math.abs(Math.cos(now*.0024+tile.phase)),1);
    const gold=ctx.createLinearGradient(-10,-15,12,16);
    gold.addColorStop(0,'#fff6cb');gold.addColorStop(.4,'#ffe495');gold.addColorStop(.65,'#f6bb51');gold.addColorStop(1,'#c6862b');
    oval(0,1,22,16,'#a86b25');oval(0,-1,21,15,gold);
    ctx.beginPath();ctx.ellipse(0,-1,18.5,12.5,0,0,Math.PI*2);ctx.strokeStyle='#fff3c4bb';ctx.lineWidth=1;ctx.stroke();
    label('GPA +',0,2,10,'#6b411c');
  }
  ctx.restore();
}
const neon = ['#ff65a6','#55f8ed','#ffcb76','#a38aff'];
function lightFestival(w,h,now,unit){
  if(lightShow<.006)return;
  const t=now/1000;
  ctx.save();ctx.globalCompositeOperation='screen';
  for(let i=0;i<4;i++){
    const x=w*(.18+i*.19), tip=x+w*.22*Math.sin(t*.31+i);
    const beam=ctx.createLinearGradient(0,h*.54,0,h*.07);
    beam.addColorStop(0,neon[i]);beam.addColorStop(1,'#4cadc600');
    ctx.globalAlpha=lightShow*.16;
    polygon([[x-1,h*.55],[tip-w*.045,h*.06],[tip+w*.045,h*.06],[x+1,h*.55]],beam);
  }
  for(let i=0;i<3;i++){
    const cycle=t*.35+i*.87, age=cycle%1, serial=Math.floor(cycle);
    const x=w*(.16+.69*((serial*.618+i*.31)%1)), y=h*(.19+.09*Math.sin(serial+i));
    const radius=unit*58*(1-Math.exp(-3*age)), fall=age*age*30*unit;
    ctx.globalAlpha=lightShow*(1-age)**1.5*Math.min(1,age*25);
    for(let k=0;k<28;k++){
      const angle=k*Math.PI/14, r=radius*(.8+.2*Math.sin(k*2.1));
      const dx=Math.cos(angle)*r,dy=Math.sin(angle)*r;
      line([[x+dx*.83,y+dy*.83+fall],[x+dx,y+dy+fall]],neon[(serial+i)%4],1.5*unit);
    }
  }
  ctx.restore();
}
function paintPhoto(n,w,h){
  const img=photo(n);
  if(!readyImage(img))return;
  const factor=Math.max(w/img.naturalWidth,h/img.naturalHeight);
  const sw=w/factor,sh=h/factor;
  ctx.drawImage(img,(img.naturalWidth-sw)*landmarks[n].focus,(img.naturalHeight-sh)*.47,sw,sh,0,0,w,h);
}
function harbour(w,h,now){
  // index counts only first landings on the next platform, independently of points.
  const stage=Math.floor(index/5);
  const target=stage%landmarks.length;
  if(target!==currentPhoto && incomingPhoto!==target && readyImage(photo(target))){
    incomingPhoto=target;fadeStart=now;
    if(state!=='over')announceLandmark(stage+1,landmarks[target]);
  }
  paintPhoto(currentPhoto,w,h);
  if(incomingPhoto!==null){
    const t=Math.min(1,Math.max(0,(now-fadeStart)/FADE_MS));
    ctx.save();ctx.globalAlpha=t*t*(3-2*t);
    paintPhoto(incomingPhoto,w,h);ctx.restore();
    if(t===1){
      currentPhoto=incomingPhoto;incomingPhoto=null;
      const next=(currentPhoto+1)%landmarks.length;
      for(const n of photos.keys())if(n!==currentPhoto && n!==next)photos.delete(n);
      photo(next);
    }
  }
  const shade=ctx.createLinearGradient(0,0,0,h);
  shade.addColorStop(0,'#09142845');shade.addColorStop(.42,'#0c162839');
  shade.addColorStop(.76,'#0a14265c');shade.addColorStop(1,'#071221a1');
  rect(0,0,w,h,shade);
  lightFestival(w,h,now,Math.min(1.5,h/580,Math.max(.68,w/890)));
}
function drawGapShadow(now){
  if(state!=='jump' && state!=='fall')return;
  const tile=islands[index], target=islands[index+1];
  let clearance=Infinity;
  for(const roof of [tile,target]){
    const center=tileAt(roof,now);
    clearance=Math.min(clearance,Math.max(Math.abs(pos.x-center.x),Math.abs(pos.y-center.y))-.72*roof.size);
  }
  if(clearance<=0)return;
  const lift=clamp01(pos.z/120),depth=tile.kind==='tram'?50:36;
  const [x,y]=project(pos.x,pos.y);
  ctx.save();ctx.globalAlpha=.35*smooth(clearance/.24)*(1-.66*lift);
  softEllipse(x,y+depth+50,29-13*lift,9-4*lift,'#14233799','#22333e66');ctx.restore();
}
function burst(x,y,t,count,color,radius,stars=false){
  if(t<0 || t>=1)return;
  ctx.save();ctx.globalAlpha=1-t;
  for(let i=0;i<count;i++){
    const a=i*2*Math.PI/count+.31;
    const px=x+Math.cos(a)*radius*t,py=y+Math.sin(a)*radius*.35*t-(9+i%3*4)*Math.sin(t*Math.PI);
    const r=(stars?3.4:2.8)*(1-t*.65);
    if(stars)polygon([[px,py-r],[px+r*.65,py],[px,py+r],[px-r*.65,py]],color);
    else oval(px,py,r,r*.7,color);
  }
  ctx.restore();
}
function drawAirEchoes(now){
  if(reducedMotion.matches || state!=='jump' || !isSomersault())return;
  const far=distance>=2.78, count=far?8:4, age=now-start;
  // Fixed emission times cap the number per jump at every frame rate.
  for(let i=0;i<count;i++){
    const group=far?Math.floor(i/2):i;
    const stamp=(.12+.19*group)*flight.duration+(far && i%2?24:0);
    const life=(age-stamp)/300;
    if(life<0 || life>=1)continue;
    const t=stamp/flight.duration;
    const sample={x:flight.from.x+flight.dx*t,y:flight.from.y+flight.dy*t,
      z:.5*GRAVITY*(flight.duration/1000)**2*t*(1-t)};
    ctx.save();ctx.globalCompositeOperation='screen';ctx.globalAlpha=(i%2?.16:.095)*(1-life);
    actor(start+stamp,sample);
    if(far){
      const [x,y]=project(sample.x,sample.y,sample.z+20), r=3*(1-life);
      ctx.globalAlpha=1-life;polygon([[x,y-r],[x+r,y],[x,y+r],[x-r,y]],i%2?'#ffe08d':'#aaffee');
    }
    ctx.restore();
  }
}
function drawMovementEffects(now){
  if(launchVisual){
    const t=(now-launchVisual.at)/260;
    if(t>=0 && t<1){
      const [x,y]=project(flight.from.x,flight.from.y);
      burst(x,y,t,7,'#e1e4c7',32);
    }
  }
  if(state==='charge'){
    const ratio=windupRatio(now), age=Math.max(0,now-start);
    const [x,y]=project(pos.x,pos.y,-tilePress(index,now));
    // Five slots produce a repeatable drift without integrating particles.
    for(let i=0;i<5;i++){
      const elapsed=age-i*90;
      if(elapsed<0)continue;
      const t=(elapsed%450)/450,side=i%2?1:-1,r=2.3*(1-t);
      oval(x+side*(8+21*t),y-3-23*t,r,r,'#ffd88d');
    }
    if(ratio>1.15){
      const period=ratio>1.6?35:60;
      for(let i=0;i<4;i++){
        const elapsed=age%period+i*period, t=elapsed/170;
        if(t>=1 || ratio*(1-elapsed/Math.max(1,age))<=1.15)continue;
        ctx.save();ctx.globalAlpha=.55*(1-t);ctx.strokeStyle='#8bfff4';ctx.lineWidth=1.3;
        ctx.beginPath();ctx.ellipse(x,y,11+26*t,3+9*t,0,Math.PI*.12,Math.PI*.94);ctx.stroke();ctx.restore();
      }
    }
  }
  if(landingVisual){
    const [x,y]=project(landingVisual.x,landingVisual.y),age=now-touchdown;
    if(landingVisual.warning)burst(x+landingVisual.warning*9,y,age/300,2,'#ffae4d',16,true);
    if(landingVisual.badge)burst(x,y-6,(age-220)/320,6,'#ffe080',29,true);
  }
  drawAirEchoes(now);
}
function drawSplash(now){
  if(!splashVisual)return;
  const t=(now-splashVisual.at)/1050;
  if(t<0 || t>=1)return;
  const [px,y]=project(splashVisual.x,splashVisual.y,WATERLINE_Z);
  const x=px+(fallVisual.edge?5*fallVisual.side:0);
  ctx.save();ctx.lineWidth=2.3;
  for(let i=0;i<3;i++){
    const age=(t-i*.10)/(1-i*.10);
    if(age<0)continue;
    ctx.globalAlpha=(1-age)*.8;ctx.strokeStyle=i%2?'#fff':'#98ebff';
    ctx.beginPath();ctx.ellipse(x,y,5+54*age,2+16*age,0,0,Math.PI*2);ctx.stroke();
  }
  const spray=clamp01(t*1.95);
  ctx.globalAlpha=1-spray;
  for(let i=0;i<16;i++){
    const a=i*Math.PI/8;
    const dx=Math.cos(a)*(24+i%4*5)*spray;
    const dy=Math.sin(a)*9*spray-(22+i%5*8)*4*spray*(1-spray);
    oval(x+dx,y+dy,1.6+i%3,2.4+i%3,i%2?'#f6ffff':'#a4e9ff');
  }
  ctx.restore();
}
function paintMeter(now){
  const w=meter.clientWidth,h=meter.clientHeight;
  if(!w || !h)return;
  const dpr=Math.min(devicePixelRatio||1,2);
  if(meter.width!==Math.round(w*dpr)||meter.height!==Math.round(h*dpr)){
    meter.width=Math.round(w*dpr);meter.height=Math.round(h*dpr);
  }
  const ratio=windupRatio(now),value=BAR_BY_NEED?clamp01(ratio):power;
  meterCtx.setTransform(dpr,0,0,dpr,0,0);meterCtx.clearRect(0,0,w,h);
  meterCtx.fillStyle=ratio>1.6?'#ff677c':ratio>1.15?'#ffbd53':'#76f1dd';
  meterCtx.fillRect(0,0,w*value,h);
  if(BAR_BY_NEED){
    meterCtx.fillStyle='#fff4d5';meterCtx.fillRect(w-2,0,2,h);
  }
}
function isSomersault(){
  // A full turn requires at least 400 ms at the 900 degrees/second limit.
  return (FLIP_EVERY_JUMP || flight.flip) && distance>=.35 && flight.duration-80>=400;
}
function smooth(t){t=clamp01(t);return t*t*(3-2*t);}
function airTurn(age){
  const available=flight.duration-80;
  if(age>=available)return 0; // 360 degrees is the neutral orientation.
  const t=clamp01(age/available);
  const variation=Math.min(.48,available/400-1);
  return 2*Math.PI*t+variation*Math.sin(2*Math.PI*t);
}
// All pose offsets are in projected canvas units, before the camera zoom.
// Inputs are read-only gameplay values. No animation step feeds the next one.
function poseAt(now,face){
  const age=Math.max(0,now-start), contactAge=Math.max(0,now-touchdown);
  let extraRot=0,extraY=0,shakeX=0,pivot=0;
  const extraScale={x:1,y:1};
  const airborne=state==='jump', grounded=['ready','settle','charge','intro'].includes(state);
  if(grounded){
    const idle=state==='intro'||state==='ready';
    const breath=idle?smooth(contactAge/120):1-smooth((now-breathExit)/120);
    const idleY=1+.025*Math.sin(2*Math.PI*now/2400)*breath;
    extraScale.y=idleY;extraScale.x=1/idleY;
    const weight=state==='charge'?1-smooth(age/120):1;
    if(contactAge<220){
      const up=contactAge<115, t=smooth(up?contactAge/115:(contactAge-115)/105);
      const sy=up?.72+.36*t:1.08-.08*t, sx=up?1.2-.25*t:.95+.05*t;
      extraScale.x+=(sx-extraScale.x)*weight;extraScale.y+=(sy-extraScale.y)*weight;
    }
    if(state==='charge'){
      extraScale.x*=1+.22*power;extraScale.y*=1-.32*power;
      extraRot=face*radians(12)*power;
      const ratio=windupRatio(now);
      if(!reducedMotion.matches && ratio>1.15)shakeX=(ratio>1.6?2.5:2)*Math.sin(age*.084);
      extraY=tilePress(index,now);
    }
    if(landingVisual?.warning && !reducedMotion.matches && contactAge<300){
      extraRot+=landingVisual.warning*radians(6)*Math.sin(2*Math.PI*contactAge/100)*(1-contactAge/300)*weight;
    }
  }else if(airborne){
    const dur=flight.duration,t=clamp01(age/dur), untilGround=dur-age;
    const peak=Math.min(80,.08*dur);
    const launch=age<peak?smooth(age/peak):1-smooth((age-peak)/(100-peak));
    const short=distance<.35?.45:1;
    const unwind=1-smooth(age/peak);
    const compression=(launchVisual?.sink||0)/8*unwind;
    extraScale.y=1+.25*launch*short-.32*compression;
    extraScale.x=1-.18*launch*short+.22*compression;
    pivot=51.7*smooth(age/100)*smooth(untilGround/80);
    const pitch=t<.5?18*Math.sin(2*Math.PI*t):10*Math.sin(2*Math.PI*t);
    extraRot=face*(isSomersault()?airTurn(age):
      radians(pitch*short*(untilGround<=80?0:smooth((untilGround-80)/45))+12*compression));
    extraY=(launchVisual?.sink||0)*unwind;
  }else if(state==='edge'){
    const side=slip.x-slip.y>=0?1:-1,t=smooth(age/180);
    extraRot=side*radians(35)*t;shakeX=side*5*t;
  }else if(state==='fall'){
    const t=clamp01(age/WATER_HIT_MS), drift=1-(1-t)**2;
    pivot=51.7*smooth(age/90);
    extraRot=fallVisual.side*((fallVisual.edge?radians(35):0)+2*Math.PI*1.65*age/1000);
    extraScale.x=extraScale.y=1-.15*t;
    shakeX=(fallVisual.edge?5*fallVisual.side:0)+(fallVisual.dx-fallVisual.dy)*65*drift;
    extraY=-(fallVisual.dx+fallVisual.dy)*35*drift;
  }
  if(landingVisual?.badge && contactAge>=220 && contactAge<540 && (grounded||airborne)){
    extraY-=14*Math.sin(Math.PI*(contactAge-220)/320);
  }
  return {extraY,extraRot,extraScale,pivot,shakeX};
}
function actor(now,location=pos){
  const [x,y]=project(location.x,location.y,location.z);
  const face=state==='jump'?flight.facing:horizontalDirection(pos,tileAt(islands[index+1],now));
  const {extraY,extraRot,extraScale,pivot,shakeX}=poseAt(now,face);
  ctx.save();ctx.translate(x+shakeX,y+extraY-pivot);
  ctx.rotate(extraRot);ctx.scale(extraScale.x,extraScale.y);ctx.translate(0,pivot);
  ctx.scale(1.5625,1.5625);
  if(sprite.complete && sprite.naturalWidth){
    const ratio=Math.min(65/sprite.naturalWidth,75/sprite.naturalHeight);
    const w=sprite.naturalWidth*ratio,h=sprite.naturalHeight*ratio;
    // The supplied PNG looks left, while the fallback drawing looks right.
    if(face===1)ctx.scale(-1,1);
    // Centre the visible bbox (262..885, 21..1021), anchoring its soles at zero.
    ctx.drawImage(sprite,-w*(262+885)/(2*1024),-h*1021/1024,w,h);
  }else{
    if(face===-1)ctx.scale(-1,1);
    polygon([[-11,-12],[-36,-25],[-26,-7],[-8,-4]],'#f3b939');
    polygon([[-19,-27],[-26,-39],[-12,-35],[-14,-48],[0,-40]],'#e9a638');
    oval(-2,-20,20,20,'#ffcf50');oval(7,-40,18,16,'#ffda67');oval(19,-35,12,8,'#ffda67');
    oval(14,-44,2.5,3,'#323e32');oval(11,-36,4,2,'#f7a667');
    oval(-12,-3,9,4,'#edb439');oval(10,-3,8,4,'#edb439');
  }ctx.restore();
}
function frame(now){
  const dt=Math.min(.05,(now-last)/1000);last=now;update(now,dt);
  const w=canvas.clientWidth,h=canvas.clientHeight,dpr=Math.min(devicePixelRatio||1,2);
  if(w!==width || h!==height){width=w;height=h;canvas.width=w*dpr;canvas.height=h*dpr;}
  scale=Math.min(w/440,h/470,1.45);
  ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
  harbour(w,h,now);
  const panel=state==='intro'; // Keep the impact point stationary when results open.
  const narrow=w<=700;
  const anchorX=panel && (!narrow || w/h>1.35) ? .69 : .5;
  const anchorY=panel && narrow && w<h ? .76 : .64;
  ctx.translate(w*anchorX,h*anchorY);ctx.scale(scale,scale);
  const kick=reducedMotion.matches?0:clamp01(1-(now-impactAt)/220);
  ctx.translate(kick*2*Math.sin(now*.105),2*Math.sin(Math.PI*kick));
  for(let i=islands.length-1;i>=Math.max(0,index-3);i--)island(i,now,true);
  drawGapShadow(now);
  for(let i=Math.max(0,index-3);i<index;i++)island(i,now);
  island(index+1,now);
  island(index,now);
  for(const ring of rings){
    const age=clamp01((now-ring.born)/460),[x,y]=project(ring.x,ring.y);
    ctx.save();ctx.globalAlpha=1-age;ctx.lineWidth=(ring.strong?4:2.5)*(1-age*.5);ctx.strokeStyle=ring.strong?'#fff1a4':'#80fff1';
    ctx.shadowColor='#e9aa30';ctx.shadowBlur=9;ctx.beginPath();
    ctx.ellipse(x,y,10+(ring.strong?62:34)*age,5+(ring.strong?33:17)*age,0,0,Math.PI*2);ctx.stroke();
    if(ring.strong){ctx.beginPath();ctx.ellipse(x,y,7+49*age,4+25*age,0,0,Math.PI*2);ctx.stroke();}
    ctx.restore();
  }
  for(const dust of landingDust){
    const age=(now-dust.born)/400,[x,y]=project(dust.x,dust.y);
    const dx=Math.cos(dust.angle)*dust.speed*age;
    const dy=Math.sin(dust.angle)*dust.speed*.42*age-12*Math.sin(Math.PI*age);
    ctx.save();ctx.globalAlpha=1-age;
    oval(x+dx,y+dy,2.2-age,2.2-age,dust.gold?'#ffdf83':'#a4fff0');ctx.restore();
  }
  drawMovementEffects(now);
  if(state!=='over' && state!=='splash')actor(now);
  drawSplash(now);
  if(occupiedUntil!==null && ['ready','charge','settle'].includes(state)){
    const remaining=Math.max(0,Math.min(1,(occupiedUntil-now)/RUSH_MS));
    const [x,y]=project(pos.x,pos.y,127);
    oval(x,y,16,16,'#fff2df');ctx.beginPath();
    ctx.arc(x,y,14,-Math.PI/2,-Math.PI/2+remaining*2*Math.PI);
    ctx.strokeStyle='#c83848';ctx.lineWidth=3;ctx.stroke();
    label(String(Math.ceil(remaining*3)),x,y+5,15,'#ac2839');
  }
  popups=popups.filter(p=>now-p.born<1150);
  for(const popup of popups){
    const age=(now-popup.born)/1150;
    const [x,y]=project(popup.x,popup.y,(popup.badge?165:119)+age*40);
    ctx.save();ctx.globalAlpha=Math.min(1,(1-age)*4);
    ctx.font='bold 16px system-ui';const half=ctx.measureText(popup.text).width/2+10;
    rect(x-half,y-18,2*half,26,popup.badge?'#ffcf65':'#1b594d');label(popup.text,x,y,16,popup.badge?'#593d21':'#fff1ba');ctx.restore();
  }
  requestAnimationFrame(frame);
}
reset();state='intro';requestAnimationFrame(frame);
