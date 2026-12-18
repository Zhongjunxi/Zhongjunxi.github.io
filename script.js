'use strict';
const $ = selector => document.querySelector(selector);
const canvas = $('canvas'), ctx = canvas.getContext('2d');
const sprite = new Image();
sprite.src = 'nailong.png';
const HOLD = 1800; // Energy display fills here. Distance continues to increase.
const DISTANCE_PER_MS = 0.00245, GRAVITY = 1650, CENTER_RADIUS = 0.105;
let islands, index, pos, camera, state, start, power, distance, score, combo, best = 0, owner;
let width, height, scale, particles, last = performance.now();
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
function tone(wave, pitches, duration, volume, delay = 0, sustain = false) {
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
  if (sustain) envelope.gain.setValueAtTime(volume, at + duration - 0.12);
  envelope.gain.exponentialRampToValueAtTime(0.001, at + duration);
  oscillator.connect(envelope);
  envelope.connect(output);
  oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); };
  oscillator.start(at);
  oscillator.stop(at + duration + 0.01);
  return {oscillator, envelope};
}
function stopChargeSound() {
  if (!chargeVoice) return;
  const {oscillator, envelope} = chargeVoice;
  const now = audio.currentTime;
  envelope.gain.cancelScheduledValues(now);
  envelope.gain.setTargetAtTime(0.001, now, 0.006);
  oscillator.stop(now + 0.035);
  chargeVoice = null;
}
function landingSound(streak) {
  const note = 660 * 2 ** (Math.min(streak, 8) / 12);
  tone('sine', [[0,note]], 0.17, 0.55);
  if (streak) tone('sine', [[0,note*1.5]], 0.22, 0.45, 0.075);
}
function startFall(now) {
  state = 'fall';
  start = now;
  tone('triangle', [[0,320],[0.34,68]], 0.42, 0.65);
}
muteButton.onclick = () => {
  muted = !muted;
  if (muted) stopChargeSound();
  else unlockSound();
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
let bag = [], popups = [], trail = [], rings = [];
let flight, occupiedUntil, impactAt, lastSpark, lightShow;
let footing, touchdown, slip, landingDust = [];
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
function makeTile(x, y, kind) {
  const moving = score >= 15 && kind === 'tram';
  return {
    x, y, kind, moving, phase:Math.random()*Math.PI*2,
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
  bag=[]; popups=[]; trail=[]; rings=[];
  index=score=combo=power=lightShow=0;
  footing={x:0,y:0}; touchdown=-Infinity; slip=null; landingDust=[];
  occupiedUntil=null; flight=null; impactAt=lastSpark=-Infinity;
  islands=[makeTile(0,0,'hall')];
  islands[0].badge=false;
  extend();
  pos={x:0,y:0,z:0}; camera={x:0,y:0}; particles=[];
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
  chargeVoice = tone('sine', [[0,185],[HOLD/1000,740]], HOLD/1000 + 0.15, 0.28, 0, true);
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
$('#play').onclick=begin;
$('#again').onclick=begin;
function titleFor(points) {
  if(points>=60) return '维港跳岛传说';
  if(points>=30) return '港岛连跳达人';
  if(points>=10) return '薄扶林带路人';
  return '港大迎新生';
}
function endGame() {
  state='over';
  $('main').dataset.mode='end';
  $('#rank').textContent=titleFor(score);
  $('#total').textContent=score;
  $('.guide').hidden=true;
  $('#end').hidden=false;
  $('#again').focus();
}
function contactEffect(now, streak) {
  touchdown=now;
  if(streak>=3) impactAt=now;
  rings.push({x:pos.x,y:pos.y,born:now,strong:streak>=3});
  const count=streak>=3 ? 14 : 8;
  for(let i=0;i<count;i++){
    const angle=i/count*2*Math.PI;
    landingDust.push({x:pos.x,y:pos.y,born:now,angle,speed:22+10*Math.sin(i*3.1),gold:streak>=3});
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
  contactEffect(now,combo);
  $('#hint').textContent=(combo ? '圆心连击 × '+combo : stop.name)+'　+'+gain;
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
    power=Math.min(1,age/HOLD);
    if(Math.random()<1-Math.exp(-dt*24)) particles.push({x:pos.x,y:pos.y,dx:(Math.random()-.5)*65,z:3,life:1});
  } else if(state==='jump') {
    const t=Math.min(1,Math.max(0,age/flight.duration));
    pos.x=flight.from.x+flight.dx*t;
    pos.y=flight.from.y+flight.dy*t;
    pos.z=.5*GRAVITY*(flight.duration/1000)**2*t*(1-t);
    if(combo>=3 && now-lastSpark>=22){
      trail.push({...pos,born:now,jitter:(Math.random()-.5)*8});
      lastSpark=now;
    }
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
    if(age>=480) startFall(now);
  }
  else if(state==='fall'){
    const fallTime=now-start;
    pos.z=-220*(fallTime/600)**2;
    if(fallTime>600) endGame();
  }
  const follow=1-Math.exp(-dt*5);
  camera.x+=(pos.x+.36*(next.x-current.x)-camera.x)*follow;
  camera.y+=(pos.y+.36*(next.y-current.y)-camera.y)*follow;
  lightShow+=((Math.floor(score/15)%2)-lightShow)*(1-Math.exp(-dt*2.1));
  $('#meter').style.width=power*100+'%';
  for(const p of particles){p.life-=dt*1.8;p.z+=dt*45;}
  particles=particles.filter(p=>p.life>0);
  trail=trail.filter(p=>now-p.born<380);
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
  const [x,y]=project(center.x,center.y,-sink);
  const art=tileArt(tile), depth=tile.kind==='tram'?50:36;
  ctx.save();ctx.translate(x,y);ctx.scale(tile.size,tile.size);
  if(reflection){
    // Sample mirrored bands from the actual facade; wave phase shifts each strip.
    const waterline=depth+50;
    softEllipse(0,waterline+4,93,14,'#24474d3d','#294c5228');
    ctx.translate(0,waterline+4);ctx.scale(1,-.44);
    for(let band=0;band<15;band++){
      const sourceY=waterline-(band+1)*9;
      const dx=Math.sin(now*.0016+band*.85+tile.phase)*(1+band*.16);
      ctx.globalAlpha=(1-band/15)**1.6*(.25+lightShow*.06);
      ctx.drawImage(art,0,(sourceY+64)*2,440,16,-110+dx,-(band+1)*9,220,8);
    }
    ctx.restore();return;
  }
  ctx.drawImage(art,-110,-64,220,172);
  if(i>index){
    // Project the scoring circle with the same isometric transform as the roof.
    const radius=CENTER_RADIUS*Math.SQRT2;
    ctx.beginPath();ctx.ellipse(0,0,radius*65,radius*35,0,0,Math.PI*2);
    ctx.strokeStyle='#e0fff9';ctx.lineWidth=1.5;ctx.stroke();oval(0,0,2,1,'#fff5ce');
  }
  if(state!=='over' && pos.z>=0 && Math.abs(pos.x-center.x)<tile.size+1 && Math.abs(pos.y-center.y)<tile.size+1){
    // Clip the contact shadow to the receiving roof, including at moving edges.
    ctx.save();ctx.beginPath();topCorners.forEach(([px,py],n)=>n?ctx.lineTo(px,py):ctx.moveTo(px,py));ctx.closePath();ctx.clip();
    const [footX,footY]=project(pos.x,pos.y);
    ctx.translate((footX-x)/tile.size,(footY-y)/tile.size);ctx.scale(1/tile.size,1/tile.size);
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
// Two cloud banks use different drift speeds, colours and contour frequencies.
function cloudBank(w,h,now,layer){
  const near=layer===1, count=near?4:6;
  ctx.save();ctx.globalAlpha=near ? .26 : .14;
  for(let i=0;i<count;i++){
    const seed=i*7.19+layer*4.2;
    const length=w*(near?.23:.16)*(1+.3*Math.sin(seed));
    const thick=Math.max(4,Math.min(24,h*.022))*(near?1:.62);
    const x=(w*(i+.33*layer)/count+now*(near?.004:.0017))%(w+2*length)-length;
    const y=h*((near?.12:.25)+.065*Math.sin(seed));
    const shade=ctx.createLinearGradient(0,y-thick,0,y+thick*.65);
    shade.addColorStop(0,'#9e99da72');shade.addColorStop(.55,'#9392ce80');shade.addColorStop(1,'#58588112');
    ctx.beginPath();ctx.moveTo(x,y);
    for(let k=1;k<=12;k++){
      const t=k/12,px=x+t*length,py=y-Math.sin(t*Math.PI)*thick*(.64+.38*Math.sin(k*1.73+seed));
      ctx.quadraticCurveTo(px-length/19,py-thick*.32,px,py);
    }
    ctx.bezierCurveTo(x+length*.79,y+thick*.7,x+length*.29,y+thick*.35,x,y);
    ctx.fillStyle=shade;ctx.fill();
  }
  ctx.restore();
}
const neon = ['#ff65a6','#55f8ed','#ffcb76','#a38aff'];
let cityLayer;
function neonSign(g,x,y,words,color,vertical,size,shape='box'){
  g.save();g.translate(x,y);
  g.font='800 '+size+'px "PingFang TC","Microsoft JhengHei",system-ui,sans-serif';
  const bw=vertical?size*1.65:g.measureText(words).width+size*.96;
  const bh=vertical?size*(words.length+1):size*1.7;
  // Brackets and the dark enamel backing keep the lettering readable against windows.
  g.fillStyle='#303149';g.fillRect(-bw*.36,0,3,bh*.72);g.fillRect(bw*.27,0,3,bh*.72);
  g.beginPath();
  if(shape==='pawn'){
    const r=bw*.7;
    for(let i=0;i<8;i++){
      const a=Math.PI*(.125+i/4),px=r*Math.cos(a),py=r*Math.sin(a);
      if(i)g.lineTo(px,py);else g.moveTo(px,py);
    }
    g.closePath();
  }else g.roundRect(-bw/2,-bh/2,bw,bh,4);
  g.fillStyle='#151228';g.fill();
  g.strokeStyle=color;g.shadowColor=color;g.shadowBlur=10;g.lineWidth=2;g.stroke();
  g.lineWidth=.65;g.strokeStyle='#fff5df';g.stroke();
  g.textAlign='center';g.textBaseline='middle';g.strokeStyle=color;g.lineWidth=1.7;
  const letters=vertical ? Array.from(words) : [words];
  letters.forEach((word,i)=>{
    const base=(i-(letters.length-1)/2)*size*1.06;
    g.strokeText(word,0,base);g.fillStyle='#fff0e4';g.fillText(word,0,base);
  });
  g.restore();
}
function createCity(w,h,unit,dpr){
  const art=document.createElement('canvas'), shore=Math.round(h*.61);
  art.width=Math.ceil(w*dpr);art.height=Math.ceil((shore+3)*dpr);
  const g=art.getContext('2d');
  g.scale(dpr,dpr);g.translate(0,shore);g.scale(unit,unit);
  const span=w/unit, {polygon,rect,line,oval}=brushes(g);
  for(const [level,color] of [[1,'#39305a'],[0,'#292c4d']]){
    const ridge=[[0,0]];
    for(let x=0;x<=span+8;x+=8){
      ridge.push([x,-(55+level*35+24*Math.sin(x/126+level)+12*Math.cos(x/57)+6*Math.sin(x/29))]);
    }
    ridge.push([span,0]);polygon(ridge,color);
  }
  for(let row=0;row<2;row++){
    const stride=row?30:19;
    for(let i=0;i*stride<span;i++){
      const x=i*stride+row*3,bw=stride-2-i%4;
      const bh=22+(i*(row?29:47)%55)+(row?0:24);
      rect(x,-bh,bw,bh,row?'#161e36':'#222943');
      rect(x+bw*.74,-bh,bw*.26,bh,'#0c172b80');
      if(i%4===1){rect(x+2,-bh-6,bw-5,6,'#1c233c');rect(x+6,-bh-9,2,4,'#9aa2bd');}
      if(i%5===0)line([[x,-bh],[x+bw,-bh]],neon[i%4],1);
      for(let j=4;j<bh;j+=5)for(let k=3;k<bw-2;k+=4){
        const seed=i*19+j*7+k*3;
        if(seed%11>3)rect(x+k,-j,k%3?1.6:2.2,1.9,['#83b8ce','#ebb47b','#fbcc89','#81dfd5','#655d83'][seed%5]);
      }
    }
  }
  const tower=span*.66;
  polygon([[tower-19,0],[tower-19,-96],[tower-5,-114],[tower-5,-148],[tower+18,-125],[tower+18,0]],'#1c2544');
  line([[tower-5,-148],[tower-5,-164]],'#f2b1d4',1);
  g.save();g.shadowColor=neon[0];g.shadowBlur=6;
  line([[tower-5,-146],[tower+17,-125],[tower-18,-95],[tower+17,-64],[tower-18,-32],[tower+15,-3]],'#ffa0db',1.4);
  line([[tower-18,-95],[tower-18,-2]],'#ec78b9',1);g.restore();
  const ifc=span*.80;
  polygon([[ifc-19,0],[ifc-15,-123],[ifc-9,-146],[ifc+9,-146],[ifc+15,-123],[ifc+19,0]],'#273751');
  for(let j=6;j<135;j+=5)rect(ifc-11,-j,22,1,j%3?'#58bfd2':'#d0d9af');
  line([[ifc-15,-123],[ifc-9,-146],[ifc+9,-146],[ifc+15,-123]],'#78f1eb',2);
  // The promenade wheel's spokes and gondolas form a fine silhouette above the pier.
  const wx=span*.43;
  line([[wx-10,0],[wx,-25],[wx+10,0]],'#7f709a',2);
  g.beginPath();g.arc(wx,-26,21,0,Math.PI*2);g.strokeStyle='#ec88bc';g.lineWidth=1.4;g.stroke();
  for(let i=0;i<12;i++){
    const a=i*Math.PI/6,px=wx+21*Math.cos(a),py=-26+21*Math.sin(a);
    line([[wx,-26],[px,py]],'#98658d',.65);oval(px,py,2,1.5,'#ffd0ad');
  }
  neonSign(g,span*.064,-78,'押',neon[0],false,21,'pawn');
  neonSign(g,span*.21,-45,'HKU',neon[1],false,13);
  neonSign(g,span*.53,-70,'維港',neon[2],false,13);
  neonSign(g,span*.936,-100,'茶餐廳',neon[0],true,19);
  if(w>650){
    neonSign(g,span*.135,-66,'旺角',neon[2],true,14);
    neonSign(g,span*.875,-45,'香港',neon[1],false,13);
  }
  rect(0,-2,span,2,'#c99aab');
  return {art,w,h,shore,dpr};
}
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
function harbour(w,h,now){
  const unit=Math.min(1.5,h/580,Math.max(.68,w/890)), dpr=Math.min(devicePixelRatio||1,2);
  if(!cityLayer || cityLayer.w!==w || cityLayer.h!==h || cityLayer.dpr!==dpr)cityLayer=createCity(w,h,unit,dpr);
  const {shore,art}=cityLayer;
  const sky=ctx.createLinearGradient(0,0,w*.12,h);
  sky.addColorStop(0,'#070d22');sky.addColorStop(.33,'#181b42');sky.addColorStop(.61,'#5b3964');
  sky.addColorStop(.64,'#1b2844');sky.addColorStop(1,'#071b2b');rect(0,0,w,h,sky);
  softEllipse(w*.82,h*.44,w*.32,h*.3,'#c64a9444','#7e488126');
  for(let i=0;i<68;i++){
    const x=(i*137.58)%w,y=(i*51.37)%(h*.41);
    ctx.globalAlpha=.45+.3*Math.sin(now*.0007+i);oval(x,y,i%7?.8:1.4,i%7?.8:1.4,'#bddef0');
  }
  ctx.globalAlpha=1;
  const moonX=w*.78,moonY=h*.17;
  softEllipse(moonX,moonY,36*unit,36*unit,'#ffe3bf40','#d6baba17');
  oval(moonX,moonY,11*unit,11*unit,'#ffe9cd');
  cloudBank(w,h,now,0);cloudBank(w,h,now,1);
  lightFestival(w,h,now,unit);
  ctx.drawImage(art,0,0,w,shore+3);
  ctx.save();ctx.beginPath();ctx.rect(0,shore+2,w,h-shore);ctx.clip();
  for(let k=0;k<18;k++){
    const sy=shore-(k+1)*7,dx=Math.sin(k*.8+now*.0011)*k*.35;
    ctx.globalAlpha=.32*(1-k/18);
    ctx.drawImage(art,0,sy*dpr,art.width,6*dpr,dx,shore+2+k*3.8,w,3.3);
  }
  ctx.restore();
  // Scatter short streaks along each sign's reflection, broadening toward the viewer.
  const lamps=[[.064,neon[0]],[.21,neon[1]],[.53,neon[2]],[.66,neon[0]],[.80,neon[1]],[.936,neon[0]]];
  ctx.save();ctx.lineCap='round';
  for(const [at,tint] of lamps){
    for(let i=0;i<43;i++){
      const f=(i+.3)/43,phase=i*13.6+at*36+now*.0012;
      const x=w*at+Math.sin(phase)*w*(.003+.026*f);
      const y=shore+3+f*f*(h-shore)*.94;
      const len=unit*(1+f*11)*(1+.3*Math.cos(phase));
      ctx.globalAlpha=(.38+.11*lightShow)*(1-f*.83)*(.65+.35*Math.sin(phase*.74));
      line([[x-len,y],[x+len,y+.4*unit]],tint,(.75+.8*f)*unit);
    }
  }
  ctx.restore();
  ctx.save();ctx.translate(w*.14,shore+h*.12+Math.sin(now*.0012)*unit);ctx.scale(unit*.68,unit*.68);
  softEllipse(0,11,44,5,'#050d2399','#050e2338');
  polygon([[-44,-3],[-23,0],[24,-1],[41,-5],[29,8],[-30,9]],'#161d32');
  line([[-40,0],[-20,3],[24,2],[37,-2]],'#f0b289',1.5);
  for(const [mast,size] of [[-13,30],[6,44]]){
    rect(mast,-size,1.5,size,'#a88b90');
    polygon([[mast,-size],[mast+size*.4,-size*.8],[mast+size*.53,-7],[mast,-4]],'#a64460');
    for(let j=1;j<4;j++)line([[mast,-j*size/5],[mast+size*.43,-j*size/5-2]],'#612e49',1);
  }
  ctx.restore();
}
function actor(now, location=pos){
  const [x,y]=project(location.x,location.y,location.z);
  ctx.save();ctx.translate(x,y);
  const airborne=state==='jump';
  const face=airborne ? flight.facing : horizontalDirection(pos,tileAt(islands[index+1],now));
  const t=airborne ? Math.max(0,Math.min(1,(now-start)/flight.duration)) : 0;
  const bounce=Math.max(0,1-(now-touchdown)/215);
  const compression=bounce*Math.cos((1-bounce)*Math.PI*1.55);
  const launch=airborne ? Math.sin(Math.PI*Math.min(1,t/.34)) : 0;
  const stretchY=1-.34*power+.26*launch-.23*compression;
  const stretchX=1+.18*power-.14*launch+.16*compression;
  if(airborne){
    const turn=flight.flip ? 2*Math.PI*t*t*(3-2*t) : 0;
    const pitch=face*(turn+.22*Math.sin(2*Math.PI*t)+.12*Math.sin(Math.PI*t));
    // Rotate around the torso in flight, then return to the foot anchor.
    ctx.translate(0,-45);ctx.rotate(pitch);ctx.translate(0,45);
  } else {
    ctx.rotate(face*power*.14);
    if(state==='edge')ctx.rotate(.25*Math.sin((now-start)/42));
  }
  ctx.scale(1.5625*stretchX,1.5625*stretchY);
  if(sprite.complete && sprite.naturalWidth){
    const ratio=Math.min(65/sprite.naturalWidth,75/sprite.naturalHeight);
    const w=sprite.naturalWidth*ratio,h=sprite.naturalHeight*ratio;
    // The supplied PNG looks left, while the fallback drawing looks right.
    if(face===1)ctx.scale(-1,1);
    ctx.drawImage(sprite,-w/2,-h,w,h);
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
  const panel=state==='intro' || state==='over';
  const narrow=w<=700;
  const anchorX=panel && (!narrow || w/h>1.35) ? .69 : .5;
  const anchorY=panel && narrow && w<h ? .76 : .64;
  ctx.translate(w*anchorX,h*anchorY);ctx.scale(scale,scale);
  const kick=Math.max(0,1-(now-impactAt)/220);
  ctx.translate(kick*3*Math.sin((now%1000)*.105),kick*2*Math.cos((now%1000)*.085));
  for(let i=islands.length-1;i>=Math.max(0,index-3);i--)island(i,now,true);
  for(let i=islands.length-1;i>=Math.max(0,index-3);i--)island(i,now);
  for(const ring of rings){
    const age=(now-ring.born)/460,[x,y]=project(ring.x,ring.y);
    ctx.save();ctx.globalAlpha=1-age;ctx.lineWidth=(ring.strong?4:2.5)*(1-age*.5);ctx.strokeStyle=ring.strong?'#fff1a4':'#80fff1';
    ctx.shadowColor='#e9aa30';ctx.shadowBlur=9;ctx.beginPath();
    ctx.ellipse(x,y,10+(ring.strong?62:34)*age,5+(ring.strong?33:17)*age,0,0,Math.PI*2);ctx.stroke();ctx.restore();
  }
  for(const dust of landingDust){
    const age=(now-dust.born)/400,[x,y]=project(dust.x,dust.y);
    const dx=Math.cos(dust.angle)*dust.speed*age;
    const dy=Math.sin(dust.angle)*dust.speed*.42*age-12*Math.sin(Math.PI*age);
    ctx.save();ctx.globalAlpha=1-age;
    oval(x+dx,y+dy,2.2-age,2.2-age,dust.gold?'#ffdf83':'#a4fff0');ctx.restore();
  }
  if(state==='jump' && flight.flip){
    // Paint two earlier silhouettes with their original midair rotation.
    for(const delay of [125,68]){
      const echo=trail.findLast(p=>p.born>=start && p.born<=now-delay);
      if(!echo)continue;
      ctx.save();ctx.globalAlpha=delay>100?.10:.18;ctx.globalCompositeOperation='screen';
      actor(echo.born,echo);ctx.restore();
    }
  }
  for(const spark of trail){
    const age=(now-spark.born)/380,[x,y]=project(spark.x,spark.y,spark.z+19);
    const r=1+4*(1-age);
    ctx.save();ctx.globalAlpha=1-age;ctx.translate(x+spark.jitter,y+age*12);
    polygon([[0,-r],[r,0],[0,r],[-r,0]],'#ffc244');
    oval(0,0,r*.43,r*.43,'#fff2bd');ctx.restore();
  }
  for(const p of particles){const [x,y]=project(p.x,p.y,p.z);oval(x+p.dx*(1.4-p.life),y,3*p.life,3*p.life,'#ffac34');}
  if(state!=='over')actor(now);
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
