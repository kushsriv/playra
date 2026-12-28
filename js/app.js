/* ================= SOUND =================
   Built from filtered noise and short thumps rather than beeps, played into a
   small synthetic room, so it reads as objects moving and not as a menu. */
const Sfx = window.Sfx = (() => {
  let ctx=null, out, room, noise, on=true, ticked=0;
  try{ on = localStorage.getItem('playra_sound')!=='off'; }catch(e){}
  function boot(){
    if(ctx) return true;
    if(!navigator.userActivation?.hasBeenActive && navigator.userActivation) return false;  // browsers stay silent until the first press
    const AC=window.AudioContext||window.webkitAudioContext; if(!AC) return false;
    ctx=new AC(); out=ctx.createDynamicsCompressor();
    // everything goes through one soft ceiling: no hiss above it, no harsh edge on laptop speakers
    const soft=ctx.createBiquadFilter(), level=ctx.createGain(); soft.type='lowpass'; soft.frequency.value=5200; soft.Q.value=.4; level.gain.value=.8; out.connect(soft).connect(level).connect(ctx.destination);
    noise=ctx.createBuffer(1,ctx.sampleRate*2,ctx.sampleRate); const d=noise.getChannelData(0); for(let i=0;i<d.length;i++) d[i]=Math.random()*2-1;
    const ir=ctx.createBuffer(2,ctx.sampleRate*1.4,ctx.sampleRate);
    for(let c=0;c<2;c++){ const r=ir.getChannelData(c); for(let i=0;i<r.length;i++) r[i]=(Math.random()*2-1)*Math.pow(1-i/r.length,3.2); }
    const conv=ctx.createConvolver(); conv.buffer=ir; room=ctx.createGain(); room.gain.value=.22; room.connect(conv).connect(out);
    return true;
  }
  const ok=()=>{ if(!on||!boot()) return false; if(ctx.state==='suspended') ctx.resume(); return true; };
  function voice(v,t,a,d,wet=1){ const g=ctx.createGain(); g.gain.setValueAtTime(0.0001,t); g.gain.linearRampToValueAtTime(v,t+a); g.gain.exponentialRampToValueAtTime(.0001,t+a+d); g.connect(out); if(wet) g.connect(room); return g; }
  function hiss(v,d,{f=2000,to=f,q=1,type='bandpass',at=0,a=.002,wet=1}={}){ const t=ctx.currentTime+at,s=ctx.createBufferSource(),b=ctx.createBiquadFilter();
    s.buffer=noise; b.type=type; b.Q.value=q; b.frequency.setValueAtTime(f,t); b.frequency.exponentialRampToValueAtTime(to,t+a+d);
    s.connect(b).connect(voice(v,t,a,d,wet)); s.start(t,Math.random()); s.stop(t+a+d+.05); }
  function thump(v,d,f,to,at=0,type='sine',a=.002){ const t=ctx.currentTime+at,o=ctx.createOscillator(); o.type=type; o.frequency.setValueAtTime(f,t); o.frequency.exponentialRampToValueAtTime(to,t+d*.7); o.connect(voice(v,t,a,d)); o.start(t); o.stop(t+a+d+.05); }
  const chord=(fs,v,d,at=0)=>fs.forEach((f,i)=>{ thump(v,d,f,f,at+i*.012,'triangle',.03); thump(v*.4,d*.8,f*2.003,f*2.003,at,'sine',.05); });
  const NOTES=[262,294,330,392,440,523,587,659,784];
  const wrap=f=>(...a)=>{ if(ok()) f(...a); };
  const api={
    get on(){ return on; },
    toggle(){ on=!on; try{ localStorage.setItem('playra_sound',on?'on':'off'); }catch(e){} if(on) api.tap(); return on; },
    tick:wrap(()=>{ if(ctx.currentTime-ticked<.07) return; ticked=ctx.currentTime; thump(.012,.03,880,700); }),
    tap:wrap(()=>{ thump(.13,.07,220,95); hiss(.03,.02,{f:2200,q:1.2}); }),
    // each game on the wall has its own note, so a spin plays a run
    detent:wrap((i=0)=>{ thump(.08,.05,280,140); thump(.045,.4,NOTES[i%9],NOTES[i%9],0,'triangle',.004); }),
    seat:wrap(()=>{ thump(.34,.16,150,48); thump(.05,.5,392,392,.05,'triangle',.004); thump(.045,.7,587,587,.12,'triangle',.004); hiss(.16,.05,{f:900,to:300,q:.8}); hiss(.07,.03,{f:3600,q:3,at:.07}); }),
    whoosh:wrap((k=1)=>hiss(.16*k,.34,{f:260,to:1500,q:.9,a:.12})),
    step:wrap(()=>{ thump(.18,.12,95,45); hiss(.05,.07,{f:500,to:200}); }),
    dive:wrap(()=>{ hiss(.3,.9,{f:140,to:2600,q:.7,a:.45}); thump(.3,1.1,46,92,0,'sine',.4); }),
    open:wrap(()=>hiss(.07,.13,{f:500,to:1400,a:.04})),
    ping:wrap(()=>{ thump(.07,.5,784,784,0,'sine',.004); thump(.05,.6,1175,1175,.07,'sine',.004); }),
    xp:wrap(()=>{ thump(.05,.3,988,988,.04); }),
    lvl:wrap(()=>chord([262,330,392,523],.07,1.4)),
    ready:wrap(()=>{ thump(.3,.14,170,70); hiss(.14,.03,{f:2600,q:3,at:.02}); }),
    launch:wrap(()=>{ [0,.13,.26,.39,.52].forEach(at=>{ thump(.32,.15,150,50,at); hiss(.12,.04,{f:1000,q:1,at}); });
      thump(.5,1.6,72,30,.72); hiss(.3,1.2,{f:3000,to:180,q:.5,at:.7,type:'lowpass'}); chord([131,196,262,330,392],.075,2.6,.74); }),
    skip:wrap(()=>hiss(.12,.16,{f:1200,to:320,a:.03})),
    invite:wrap(()=>{ api.whoosh(.6); thump(.07,.5,659,659,.12); thump(.06,.6,988,988,.2); })
  };
  return api;
})();
// every control answers the hand: a tick under the pointer, a tap on press
document.addEventListener('pointerover', e=>{ if(e.pointerType==='touch') return; const b=e.target.closest?.('button,select,a'); if(b && b!==document.__h){ Sfx.tick(); } document.__h=b; });
document.addEventListener('pointerdown', e=>{ if(e.target.closest?.('button,select') && !e.target.closest('.seat,.take')) Sfx.tap(); });

/* ================= STATE ================= */
const S = {
  name:'Recruit', avatar:'⚡', games:['Valorant'], langs:['English'], styles:['Competitive','IGL'],
  goals:['Rank Push'], level:1, xp:0, xpNeed:100, quests:{}, achievements:new Set(['first']), onboarded:false,
  discord:'', discordVerified:false
};
const TERMS_VERSION = '2026-07-25';
const XP_EVENTS = { join:40, ready:25, invite:20, quest:0, post:30, register:35, hub:10 };

/* ================= PERSISTENCE ================= */
const STORAGE_KEY = 'playra_state_v1';
/* localStorage writes are cheap and happen immediately; the server upsert
   is debounced so a burst of XP events becomes one network write */
let profileSyncTimer=null, profileUnread=false;   // unread: the saved card could not be loaded, so never write over it
function syncProfileNow(){
  if(profileSyncTimer){ clearTimeout(profileSyncTimer); profileSyncTimer=null; }
  if(Backend.enabled && Backend.currentUser() && !profileUnread){
    S.moodIdx = typeof moodIdx==='number'?moodIdx:0;
    return Backend.saveProfile(S);
  }
}
function saveState(){
  try{
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      name:S.name, avatar:S.avatar, games:S.games, langs:S.langs, styles:S.styles, goals:S.goals,
      level:S.level, xp:S.xp, xpNeed:S.xpNeed, quests:S.quests, achievements:[...S.achievements],
      onboarded:S.onboarded, discord:S.discord||'', moodIdx: typeof moodIdx==='number'?moodIdx:0
    }));
  }catch(e){}
  if(Backend.enabled && Backend.currentUser()){
    clearTimeout(profileSyncTimer);
    profileSyncTimer=setTimeout(syncProfileNow, 1500);
  }
}
document.addEventListener('visibilitychange', ()=>{ if(document.hidden && profileSyncTimer) syncProfileNow(); });
function loadState(){
  let raw;
  try{ raw = localStorage.getItem(STORAGE_KEY); }catch(e){ return false; }
  if(!raw) return false;
  try{
    const d = JSON.parse(raw);
    Object.assign(S, {
      name:d.name, avatar:d.avatar, games:d.games, langs:d.langs, styles:d.styles, goals:d.goals,
      level:d.level, xp:d.xp, xpNeed:d.xpNeed, quests:d.quests||{}, onboarded:!!d.onboarded,
      discord:d.discord||''
    });
    S.achievements = new Set(d.achievements && d.achievements.length ? d.achievements : ['first']);
    if(typeof d.moodIdx==='number') moodIdx = d.moodIdx;
    return true;
  }catch(e){ return false; }
}

/* ================= DATA ================= */
const GAMES = [
  {n:'Valorant', kind:'Tactical shooter', art:'valorant', tint:'#ff4655'},
  {n:'Minecraft', kind:'Sandbox', art:'minecraft', tint:'#5fd44a'},
  {n:'CS2', kind:'Tactical shooter', art:'cs2', tint:'#2aa8ff'},
  {n:'Fortnite', kind:'Battle royale', art:'fortnite', tint:'#6a5cff'},
  {n:'League of Legends', kind:'MOBA', art:'lol', tint:'#4d6bff'},
  {n:'Rocket League', kind:'Car football', art:'rocket', tint:'#2f7bff'},
  {n:'Apex Legends', kind:'Battle royale', art:'apex', tint:'#ff5a26'},
  {n:'FIFA', kind:'Football', art:'fifa', tint:'#35d06f'},
  {n:'Destiny 2', kind:'Looter shooter', art:'destiny', tint:'#3fc0ff'}
];
/* Photographs from each game's own events, freely licensed; never publisher key
   art. Self-hosted, so viewing PLAYRA tells no third party. Authors and licences
   are in assets/photos/CREDITS.txt and must stay there. */
const photo = n => `assets/photos/${n}.webp`;
const gameBy = n => GAMES.find(g=>g.n===n) || GAMES[0];
/* the room takes on the colour of the game in front of you */
const glow = n => { const root=document.documentElement;
  n ||= {dash:()=>document.querySelector('#playGames [aria-pressed=true]')?.dataset.game, missions:()=>missionList().at(-1)?.game, tours:()=>tourList().at(-1)?.game, discover:()=>DECK[deckIdx]?.game, hubs:()=>hubSel}[root.dataset.view||'dash']?.();
  root.style.setProperty('--glow', gameBy(n || S.games[0]).tint); };

let LFG = Backend.enabled ? [] : [   // samples are for the demo without a backend, never for real visitors
  {game:'Valorant', goal:'Rank Push', title:'Need 2 Immortal for ranked, smokes main', tags:['Mumbai','Mic required','English'], slots:5, filled:3, mins:15},
  {game:'Destiny 2', goal:'Raid Groups', title:'Salvation\'s Edge teaching run, new players welcome', tags:['Any server','Mic optional'], slots:6, filled:4, mins:38},
  {game:'CS2', goal:'Tournament Roster', title:'Faceit 8+ stack for a prize scrim, IGL needed', tags:['EU','English'], slots:5, filled:4, mins:9},
  {game:'Minecraft', goal:'Boss Kills', title:'Hardcore day 1, Ender Dragon by the weekend', tags:['Voice','Long term'], slots:4, filled:2, mins:52},
  {game:'Apex Legends', goal:'Rank Push', title:'Ranked grind to Diamond, need an entry fragger', tags:['Mumbai','Mic required','Plat and up'], slots:3, filled:2, mins:21},
  {game:'Rocket League', goal:'Make Friends', title:'Champ 2s partner who rotates', tags:['Any region','C1 to C3'], slots:2, filled:1, mins:44}
];
/* every post carries an absolute expiry; countdowns derive from it so
   re-renders can't reset them, and expired posts drop off the radar */
LFG.forEach(p=>p.expiresAt = Date.now() + p.mins*60000);
const MISSIONS = [
  {game:'Valorant', goal:'Reach Radiant before the episode ends', desc:'Immortal 3, 78 RR. Need a consistent duo, VOD review together twice a week.', diff:5, by:'Vex', rep:'4.9'},
  {game:'Minecraft', goal:'Hardcore Ender Dragon, zero deaths', desc:'Third attempt. Looking for one calm player who knows bastion routes.', diff:4, by:'Blocksmith', rep:'5.0'},
  {game:'Destiny 2', goal:'Teach 5 new players their first raid', desc:'Sherpa run, all encounters explained. Bring patience.', diff:2, by:'Warden', rep:'4.8'},
  {game:'FIFA', goal:'Grind Ultimate Team weekend objectives', desc:'Pro Clubs sessions Tue/Thu. Need a CDM who actually defends.', diff:3, by:'Tekkers', rep:'4.7'},
  {game:'Fortnite', goal:'Zero Build duo for an Unreal push', desc:'Currently Elite. High-ground specialist wanted, comms in English or Hindi.', diff:4, by:'Skyfall', rep:'4.9'},
  {game:'Apex Legends', goal:'Finish Battle Pass before season ends', desc:'12 levels left, 9 days. Casual grind, funny people preferred.', diff:1, by:'Loba_Main', rep:'4.6'},
  {game:'League of Legends', goal:'Climb out of Gold, duo bot lane', desc:'ADC main seeking enchanter support. Long-term duo if we click.', diff:3, by:'Riftline', rep:'4.8'},
  {game:'Rocket League', goal:'Learn air dribbles in custom training', desc:'Coach-style session. I hit GC last split, happy to trade for 1s coaching.', diff:2, by:'Aerialist', rep:'5.0'},
  {game:'CS2', goal:'Build a roster for weekend cup', desc:'Prize pool ₹50,000. Need AWPer + lurker, scrims Thu/Fri night IST.', diff:5, by:'ClutchKing', rep:'4.9'}
];
const SWIPES = [
  {n:'Nyx', h:'Immortal 1', game:'Valorant', compat:97, bars:[['Schedule',94],['Comms',91],['Goals',98],['Playstyle',96]], tags:['Smokes main','Plays late']},
  {n:'Draco', h:'Faceit level 8', game:'CS2', compat:93, bars:[['Schedule',88],['Comms',95],['Goals',90],['Playstyle',89]], tags:['IGL','English and Hindi']},
  {n:'Miru', h:'Diamond', game:'Apex Legends', compat:91, bars:[['Schedule',96],['Comms',84],['Goals',88],['Playstyle',94]], tags:['Support main','Weekends']},
  {n:'Blocksmith', h:'2,400 hours', game:'Minecraft', compat:89, bars:[['Schedule',82],['Comms',92],['Goals',95],['Playstyle',85]], tags:['Builder','Hardcore']},
  {n:'Aerialist', h:'Grand Champion', game:'Rocket League', compat:87, bars:[['Schedule',90],['Comms',80],['Goals',86],['Playstyle',91]], tags:['Coach','Speedrunner']}
];
/* sample events sit relative to today so they never read as already over */
const TOURS = [
  {in:5, game:'Valorant', name:'Mumbai Ascension Cup', need:'2 rosters recruiting, Immortal and up', prize:'₹1,00,000'},
  {in:11, game:'CS2', name:'Night Market Invitational', need:'AWPers wanted, Faceit 7 and up', prize:'₹50,000'},
  {in:18, game:'Rocket League', name:'Aerial Season Finals 3v3', need:'Open qualifier, all ranks', prize:'₹30,000'},
  {in:26, game:'Fortnite', name:'Zero Build Rumble', need:'Duos, Elite and up recommended', prize:'₹75,000'}
].map(t=>{ const d=new Date(Date.now()+t.in*864e5);
  return Object.assign(t,{d:String(d.getDate()), m:d.toLocaleString('en',{month:'short'})}); });
const FRIENDS = [
  {n:'Vex', s:'In a match, Valorant', d:'game'}, {n:'Warden', s:'In a lobby, Destiny 2', d:'game'},
  {n:'Tekkers', s:'Online', d:'on'}, {n:'Skyfall', s:'Online', d:'on'}, {n:'Riftline', s:'Last seen 2h ago', d:'off'}
];
const QUESTS = [
  {id:'q1', name:'Join a lobby', xp:40},
  {id:'q2', name:'Endorse someone you played with', xp:25},
  {id:'q3', name:'Press ready in a lobby', xp:25},
  {id:'q4', name:'Invite a player who fits you 90% or more', xp:20}
];
const ACH = [
  {id:'first', nm:'First link', ds:'Join PLAYRA'},
  {id:'clutch', nm:'First clutch', ds:'Get a whole squad to ready'},
  {id:'squad', nm:'Squad leader', ds:'Register a squad for a tournament'},
  {id:'regular', nm:'Regular', ds:'Ready up with teammates in 10 squads'},
  {id:'crew', nm:'Big crew', ds:'Ready up with 25 different players'},
  {id:'liked', nm:'Well liked', ds:'Get 5 endorsements from teammates'}
];
const ENDORSE = ['Communication','Clutch','Leadership','Patient','Funny','Teacher','Reliable','No toxicity'];
const REPORT_REASONS = ['Harassment','Toxicity / slurs','Spam','Fake profile','Cheating claims','Other'];

/* ================= HELPERS ================= */
const $ = id => document.getElementById(id);
const el = (h) => { const t=document.createElement('template'); t.innerHTML=h.trim(); return t.content.firstChild; };
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
/* Minimal client-side moderation. Not a substitute for a real moderation
   pipeline (see DEPLOYMENT_ROADMAP.md re: Perspective API) — this just
   stops the obvious stuff before it ever reaches the database. */
const BLOCKLIST = ['fuck','shit','bitch','nigger','faggot','cunt','asshole','whore','slut','retard','rape'];
const hasBlockedWord = text => new RegExp(`\\b(${BLOCKLIST.join('|')})\\b`,'i').test(text);  // whole words, same as the database, so "grape" is fine
function toast(title, desc='', cls=''){
  const t = el(`<div class="toast ${cls}"><b>${esc(title)}</b>${desc?`<span>${esc(desc)}</span>`:''}</div>`);
  const box = $('toasts');
  while(box.children.length>2) box.firstChild.remove();
  box.appendChild(t); Sfx.ping();
  setTimeout(()=>{ t.classList.add('out'); setTimeout(()=>t.remove(),250); }, 4200);
}
/* Avatars are stored as emoji keys in existing profiles; the keys stay, the
   picture shown for them is a photo. Unknown keys fall back to an initial. */
const AVATARS = {'⚡':['bolt','Lightning'],'🐺':['wolf','Wolf'],'👾':['arcade','Arcade'],'🦅':['eagle','Eagle'],
  '🔮':['nebula','Nebula'],'🐉':['lizard','Lizard'],'🎯':['dart','Dartboard'],'🛰️':['orbit','Astronaut']};
const avInner = (key,name) => AVATARS[key] ? `<img src="${photo('av-'+AVATARS[key][0])}" alt="">` : esc((name||'?')[0].toUpperCase());
const av = (key,name) => `<span class="av">${avInner(key,name)}</span>`;
const isSignedIn = () => !!(Backend.enabled && Backend.currentUser());
const seatsHtml = p => `<div class="seats">${Array.from({length:p.slots},(_,k)=>
  k<p.filled ? '<span class="seat"></span>' : '<button class="seat take" aria-label="Join this lobby" title="Join this lobby"></button>').join('')}</div>`;
const openSeats = p => Math.max(0, p.slots-p.filled);
const plural = (n,w) => `${n} ${n===1?w:w.replace(/y$/,'ie')+'s'}`;
/* Signed in, the database pays XP when it sees the deed and this only adopts
   the totals it hands back, so call it once the deed is saved. Deeds it cannot
   see, like opening a game page, pay guests only.
   Guest mode has no server to ask, so it keeps the original local maths. */
function levelUp(){ window.Stage?.pass?.print(); toast(`Level ${S.level}`, 'Your gamer card is updated'); Sfx.lvl(); }
function addXP(n, why, key){
  const signedIn = Backend.enabled && Backend.currentUser();
  if(!signedIn){
    S.xp += n; toast(why, `+${n} XP`); Sfx.xp();
    while(S.xp >= S.xpNeed){ S.xp -= S.xpNeed; S.level++; S.xpNeed = Math.round(S.xpNeed*1.35); levelUp(); }
    renderXP(); saveState();
    return;
  }
  const before = S.level;
  Backend.awardXp(n, why, key).then(row=>{
    row?.achievements?.forEach(id=>unlockAch(id, ACH.find(a=>a.id===id)?.nm||''));
    if(!row || (row.xp === S.xp && row.level === S.level)) return;  // nothing new was paid
    S.level = row.level; S.xp = row.xp; S.xpNeed = row.xp_need;
    toast(why, `+${n} XP`); Sfx.xp();
    if(S.level > before) levelUp();
    renderXP();
  });
}
function renderXP(){
  $('xpFill').style.transform = `scaleX(${Math.min(1, S.xp/S.xpNeed)})`;
  $('xpNow').textContent=S.xp; $('xpNeed').textContent=S.xpNeed;
  $('lvlNum').textContent=S.level; $('gcLvl').textContent=S.level;
}
function unlockAch(id, nm){
  if(S.achievements.has(id)) return;
  S.achievements.add(id);
  toast('Achievement unlocked', nm); renderAch();
  if(!isSignedIn()) saveState();   // signed in, the database unlocks it on its own
}

/* ================= NAV ================= */
const VIEW_KEYS=['dash','missions','hubs','discover','tours','profile'], NAV_KEYS=['dash','discover','tours','profile'];
const viewInUrl = () => { const v=location.hash.slice(1); return VIEW_KEYS.includes(v) ? v : ''; };
function go(v, push=true){
  // each view is a step in the browser's history, so Back moves inside the app and a refresh stays put
  if(viewInUrl()!==v) history[push?'pushState':'replaceState'](null,'','#'+v);
  document.querySelectorAll('.view').forEach(x=>x.classList.remove('on'));
  const view = $('view-'+v), was = VIEW_KEYS.indexOf(document.documentElement.dataset.view), dir = Math.sign(VIEW_KEYS.indexOf(v)-was);
  if(was>=0 && dir) Sfx.whoosh(.45);
  document.documentElement.style.setProperty('--dir', was<0 ? 0 : dir);
  // restart the entrance choreography even when re-entering the same view
  view.classList.remove('on'); void view.offsetWidth; view.classList.add('on');
  document.documentElement.dataset.view = v; glow();
  if(v==='discover') window.Stage?.peek?.($('deck').lastElementChild);
  document.querySelector('.subnav').hidden = !['dash','missions','hubs'].includes(v);
  document.querySelectorAll('.nav-btn,.subnav button').forEach(b=>{
    const on = b.dataset.view===v || (b.matches('.nav-btn') && b.dataset.view==='dash' && ['missions','hubs'].includes(v));
    b.classList.toggle('active', on);
    // aria-current is how assistive tech knows which view you are on;
    // the .active class alone conveys nothing to a screen reader
    if(on) b.setAttribute('aria-current','page'); else b.removeAttribute('aria-current');
  });
  Backend.track?.('view_changed', {view:v});
  window.scrollTo({top:0, behavior:'instant'});
}
document.querySelectorAll('.nav-btn,.subnav button').forEach(b=>b.addEventListener('click',()=>go(b.dataset.view)));
addEventListener('popstate', ()=>{
  if(!$('app').classList.contains('on') || !viewInUrl()) return;
  const open=[...document.querySelectorAll('.overlay.on')].pop(); if(open) dismiss(open.id);
  go(viewInUrl(), false);
});

/* ================= HOTKEYS =================
   1–4 jump between views, Esc closes the top overlay — standard game-UI
   muscle memory. Disabled while typing or during onboarding. */
document.addEventListener('keydown', e=>{
  if(e.key==='Escape'){
    const open=[...document.querySelectorAll('.overlay.on')].pop();
    if(open) dismiss(open.id);
    return;
  }
  if(e.target.matches('input,textarea,select') || e.metaKey || e.ctrlKey || e.altKey) return;
  if(!$('app').classList.contains('on') || document.querySelector('.overlay.on')) return;
  if(/^[1-4]$/.test(e.key)) go(NAV_KEYS[+e.key-1]);
  if($('view-discover').classList.contains('on')){
    if(e.key==='ArrowLeft') swipe(-1);
    if(e.key==='ArrowRight') swipe(1);
  }
});

/* ================= LANDING =================
   The sentence in the hero is a working search over the board. What you pick
   carries into your gamer card and the seat you click is held through sign-up. */
let pendingSeat = null;
const GOAL_PHRASE = {'Rank Push':'push my rank','Boss Kills':'kill a boss','Raid Groups':'run a raid','Tournament Roster':'join a roster',
  'Teach Beginners':'teach beginners','Make Friends':'make friends','Content Grind':'grind content','Trophy Hunt':'hunt trophies'};
function setupLanding(){
  $('ldGoal').innerHTML = Object.entries(GOAL_PHRASE).map(([k,v])=>`<option value="${k}">${v}</option>`).join('');
  $('ldGame').innerHTML = '<option value="">any game</option>' + GAMES.map(g=>`<option>${g.n}</option>`).join('');
  $('ldGoal').onchange = renderLanding;
  $('ldGame').onchange = ()=>{ renderLanding(); if($('ldGame').value) window.Stage?.wall?.toName($('ldGame').value,true); };
  setupHero();
  GAMES.forEach(g=>$('ldGames').appendChild(gameTile(g, ()=>{
    pickLandingGame(g.n);
  })));
  renderLanding();
  Backend.track?.('landing_view', {});
}
/* The headline is true until someone sits down. */
function seatsRow(box, filled, open){
  $(box).innerHTML = Object.keys(AVATARS).slice(1,1+filled).map(k=>`<span class="big-seat">${avInner(k)}</span>`).join('')
    + (open ? `<button class="big-seat open" aria-label="Take the open seat"><span>${open}</span></button>` : '');
}
function setTitle(a,b){ $('ldTitle').innerHTML=[a,b].map(t=>`<span class="ln"><span>${esc(t)}</span></span>`).join(''); }
function setupHero(){
  seatsRow('heroSeats',4,'You');
  $('heroSeats').querySelector('button').onclick=e=>{
    const b=e.currentTarget; if(b.classList.contains('taken')) return;
    b.classList.add('taken'); b.innerHTML=avInner(S.avatar,S.name); Sfx.seat();
    setTitle('Your squad','is ready to go');
    setTimeout(startFromLanding, 900);
  };
  $('ldWall').addEventListener('front', e=>{
    const g=e.detail; if(!$('app').classList.contains('on')) glow(g.name);
    const n=LFG.filter(p=>p.game===g.name && openSeats(p)).length;
    $('ldWallName').textContent=g.name; $('ldWallInfo').textContent = n ? plural(n,'open lobby') : `${g.kind}. Start the first lobby`;
    $('ldPick').textContent = n ? 'See the lobbies' : 'Start a lobby'; $('ldPick').onclick=()=>{ pickLandingGame(g.name); if(!n) startFromLanding(); };
  });
  $('ldPrev').onclick=()=>window.Stage?.wall?.by(-1); $('ldNext').onclick=()=>window.Stage?.wall?.by(1);
  let typing; $('ldName').value = S.onboarded ? S.name : '';
  $('ldName').oninput=()=>{ clearTimeout(typing); typing=setTimeout(()=>window.Stage?.landingPass?.print(),120); };
  $('ldClaim').onclick=startFromLanding;
  $('ldName').onkeydown=e=>{ if(e.key==='Enter') $('ldClaim').click(); };
}
function pickLandingGame(name){
  $('ldGame').value=name; renderLanding(); $('ldBoardTitle').scrollIntoView({block:'center'});
}
/* what gets printed on the 3D pass */
function passData(where){
  const land = where==='landing' && !S.onboarded, games = land && $('ldGame').value ? [$('ldGame').value] : S.games;
  const goal = land ? $('ldGoal').value : S.goals[0];
  return { name: (land ? $('ldName').value.trim() : S.name) || 'Your name', art: gameBy(games[0]).art,
    avatar: AVATARS[S.avatar] ? photo('pass-'+AVATARS[S.avatar][0]) : '',
    lines: [games.slice(0,3).join(', '), GOAL_PHRASE[goal] ? 'Here to '+GOAL_PHRASE[goal] : '', land ? '' : 'Level '+S.level].filter(Boolean),
    filled: land ? 4 : Math.min(5, Math.max(1, S.level)) };
}
function renderLanding(){
  if(!$('ldGoal').options.length) return;
  const goal=$('ldGoal').value, game=$('ldGame').value;
  $('askPic').src = photo(game ? gameBy(game).art : 'arena');
  window.Stage?.landingPass?.print();
  const score = p => (p.game===game?2:0) + (p.goal===goal?1:0);
  const top = LFG.filter(p=>openSeats(p)).sort((a,b)=>score(b)-score(a) || a.expiresAt-b.expiresAt).slice(0,3);
  $('ldResults').innerHTML='';
  top.forEach(p=>{ const r=postRow(p, seat=>{ Sfx.seat(); pendingSeat=seat; startFromLanding(); }); $('ldResults').appendChild(r); });
  const exact = top.filter(p=>(!game||p.game===game) && p.goal===goal).length;
  $('ldNote').textContent = !top.length ? 'No lobbies open right now. Start one above and players can join you'
    : (exact ? `${plural(exact,'lobby')} with your exact goal, soonest first` : 'No exact match yet. These are the closest')
      + (top.some(p=>!p.id) ? ' (sample posts)' : '');
}
function startFromLanding(){
  if(!S.onboarded){
    S.goals=[$('ldGoal').value];
    if($('ldGame').value) S.games=[$('ldGame').value];
    saveState();
  }
  // with a backend configured, Discord is the only way in
  if($('enterBtn').style.display==='none'){
    try{ if(pendingSeat?.id) sessionStorage.setItem('playra_seat', pendingSeat.id); }catch(e){}   // survives the trip to Discord
    $('discordBtn').click();
  } else enterApp();
}
const tileInfo = g => { const n = LFG.filter(p=>p.game===g.n && openSeats(p)).length; return n ? plural(n,'open lobby') : g.kind; };
function gameTile(g, onclick){
  const t = el(`<button class="game-tile" data-game="${g.n}"><img src="${photo(g.art)}" alt="" loading="lazy" width="900" height="600">
    <span><b>${g.n}</b><small>${tileInfo(g)}</small></span></button>`);
  t.onclick = onclick; return t;
}

/* ================= METRICS DASHBOARD (admins) =================
   The numbers an investor or acquirer asks for first: active users,
   activation funnel, and content volume. Admin-gated server-side by
   admin_metrics(), so the hidden button is convenience, not security. */
const METRIC_LABELS = {
  total_accounts:'Total accounts', onboarded:'Completed onboarding',
  dau:'Daily active', wau:'Weekly active', mau:'Monthly active',
  lfg_posts:'LFG posts', missions:'Missions posted',
  squads_formed:'Squads formed', endorsements:'Endorsements given',
  open_reports:'Open reports'
};
const FUNNEL_ORDER = [
  ['landing_view','Landed'], ['signin_started','Started sign-in'],
  ['onboard_age_confirmed','Confirmed age'], ['onboard_completed','Completed profile'],
  ['lfg_posted','Posted LFG'], ['squad_joined','Joined a squad']
];
async function openMetrics(){
  openOv('metricsOv');
  $('metricsBody').innerHTML = '<div class="empty"><b>Loading metrics…</b></div>';
  const m = await Backend.fetchMetrics(30);
  if(!m){
    $('metricsBody').innerHTML = '<div class="empty"><b>Admin only</b>This account cannot read metrics.</div>';
    return;
  }
  const tiles = Object.entries(METRIC_LABELS).map(([k,label])=>
    `<div><b>${Number(m[k]||0).toLocaleString()}</b><span>${esc(label)}</span></div>`).join('');
  const f = m.funnel || {};
  const top = FUNNEL_ORDER[0] && f[FUNNEL_ORDER[0][0]] ? f[FUNNEL_ORDER[0][0]] : 0;
  const funnel = FUNNEL_ORDER.map(([key,label])=>{
    const n = f[key] || 0;
    const pct = top ? Math.round(n/top*100) : 0;
    return `<div class="bar" style="--v:${pct}%;grid-template-columns:160px 1fr 96px"><span>${esc(label)}</span><i></i><em>${n} (${pct}%)</em></div>`;
  }).join('');
  $('metricsBody').innerHTML = `<div class="tiles">${tiles}</div>
    <h3>Activation funnel, last ${m.window_days} days</h3>${funnel}`;
}

/* ================= MODERATION QUEUE (admins) =================
   The button is hidden for non-admins, but that is only cosmetic: both
   admin_report_queue() and set_ban() check is_admin server-side, so a
   non-admin who calls them anyway just gets FORBIDDEN. */
async function openModQueue(){
  openOv('modOv');
  $('modQueue').innerHTML = '<div class="empty"><b>Loading queue…</b></div>';
  const rows = await Backend.fetchReportQueue();
  if(!rows.length){
    $('modQueue').innerHTML = '<div class="empty"><b>Queue is clear</b>No open reports.</div>';
    return;
  }
  $('modQueue').innerHTML = '';
  rows.forEach(r=>{
    const banned = r.reported_banned_until && new Date(r.reported_banned_until) > new Date();
    const c = el(`<div class="row rec">
      ${av('', r.reported_name)}
      <div>
        <div class="row-title">${esc(r.reported_name||'Unknown')}${banned?' (banned)':''}</div>
        <div class="row-meta">${esc(r.reason)}. ${plural(r.reports_against,'report')} in total, this one by ${esc(r.reporter_name||'unknown')}</div>
        <div class="row-meta">${esc(r.context||'')}</div>
      </div>
      <div class="row-act">
        <button class="btn sm ghost danger ban7">Ban 7 days</button>
        <button class="btn sm ghost unban" style="${banned?'':'display:none'}">Lift ban</button>
      </div></div>`);
    c.querySelector('.ban7').onclick = async ()=>{
      if(await Backend.banUser(r.reported_id, 7)){ toast('Banned', `${r.reported_name}, for 7 days`); openModQueue(); }
      else toast('Could not ban','Admin only','err');
    };
    c.querySelector('.unban').onclick = async ()=>{
      if(await Backend.banUser(r.reported_id, null)){ toast('Ban lifted', r.reported_name); openModQueue(); }
    };
    $('modQueue').appendChild(c);
  });
}

/* ================= DATA RIGHTS ================= */
async function downloadMyData(){
  const data = await Backend.exportMyData();
  if(!data) return toast('Export failed','Try again in a moment','err');
  const blob = new Blob([JSON.stringify(data,null,2)], {type:'application/json'});
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `playra-data-${new Date().toISOString().slice(0,10)}.json`;
  a.click(); URL.revokeObjectURL(a.href);
  toast('Data exported','Downloaded as JSON');
}
async function confirmDeleteAccount(){
  if(!confirm('Delete your PLAYRA account?\n\nThis permanently removes your profile, posts, missions, squad history and endorsements. It cannot be undone.')) return;
  if(prompt('Type DELETE to confirm') !== 'DELETE') return toast('Cancelled','Account not deleted');
  const gone = await Backend.deleteMyAccount();
  if(gone===true){
    try{ localStorage.removeItem(STORAGE_KEY); }catch(e){}
    alert('Your account has been deleted.');
    location.reload();
  } else toast('Could not delete', gone==='banned' ? 'Your account is suspended. Contact us from the privacy page' : 'Try again in a moment','err');
}

/* ================= SOCIAL GRAPH =================
   SQUADMATES gates the endorse button (the database enforces the same rule,
   this just avoids offering an action that would be rejected). BLOCKED
   filters people out of every feed. Both are refreshed on sign-in and
   whenever they change. */
let PEOPLE = [], peopleSeen = false;
let SQUADMATES = new Set();
let BLOCKED = new Set();
async function refreshPeople(){
  const list = await Backend.fetchPeople(); if(!list) return;
  const was = Object.fromEntries(PEOPLE.map(p=>[p.id,p.state]));
  PEOPLE = list; SQUADMATES = new Set(list.filter(p=>p.played).map(p=>p.id));
  invited.clear(); list.filter(p=>p.state==='sent'||p.state==='match').forEach(p=>invited.add(p.id));
  if(peopleSeen) list.forEach(p=>{
    if(p.state==='asked' && was[p.id]!=='asked'){ toast(`${p.name} wants to team up`, 'Answer on the Players page'); Sfx.invite(); }
    if(p.state==='match' && was[p.id]==='sent'){ toast(`${p.name} said yes`, p.discord ? `Add @${p.discord} on Discord` : ''); Sfx.invite(); }
  });
  peopleSeen = true;
  const asked = list.filter(p=>p.state==='asked').length; $('askBadge').hidden=!asked; $('askBadge').textContent=asked;
  renderRecs(); renderFriends();
}
async function answer(p, yes){
  if(!await Backend.answerInvite(p.id, yes)) toast('Could not answer','Try again in a moment','err');
  refreshPeople();
}
async function unblock(p){
  if(!await Backend.unblockUser(p.id)) return toast('Could not unblock','Try again in a moment','err');
  BLOCKED.delete(p.id); refreshPeople(); loadPlayers(); catchUp();
}
async function refreshBlocks(){
  if(!(Backend.enabled && Backend.currentUser())) return;
  BLOCKED = await Backend.fetchBlocks();
  dropBlocked();
}
function dropBlocked(){
  const ok = p => !BLOCKED.has(p.id), seen = DECK.slice(0,deckIdx).filter(ok).length;
  DECK = DECK.filter(ok); deckIdx = seen;
  LFG = LFG.filter(p=>!BLOCKED.has(p.userId));
  renderRecs(); renderLfgFilters(); renderLfg(); renderMissions(); renderDeck();
}
async function blockAndRefresh(id, name){
  if(!await Backend.blockUser(id)) return toast('Could not block','Try again in a moment','err');
  BLOCKED.add(id);
  toast(`${name} is blocked`, 'Undo it on your gamer card'); refreshPeople();
  REAL_PROFILES = REAL_PROFILES.filter(p=>p.id!==id);
  dropBlocked();
}

/* ================= ERROR REPORTING =================
   Without this the only signal that production is broken is a user
   complaining. Failures here are swallowed by design. */
addEventListener('error', e=>{
  Backend.reportClientError?.(e.message, e.error?.stack || '', location.href);
});
addEventListener('unhandledrejection', e=>{
  Backend.reportClientError?.('unhandledrejection: '+(e.reason?.message||e.reason), e.reason?.stack||'', location.href);
});

/* ================= REAL MATCHMAKING ================= */
let REAL_PROFILES = [];
const jac = (x,y) => { x=x||[]; y=y||[]; if(!x.length||!y.length) return 0; const sy=new Set(y); const inter=x.filter(v=>sy.has(v)).length; return inter/new Set([...x,...y]).size; };
function computeCompat(mine, other){
  const score = jac(mine.games,other.games)*0.4 + jac(mine.goals,other.goals)*0.3 + jac(mine.langs,other.langs)*0.15 + jac(mine.styles,other.styles)*0.15;
  return Math.max(38, Math.round(score*100));
}
const pct = (a,b) => Math.round(jac(a,b)*100);
function profileToSwipeCard(p){
  return {
    n:p.name||'Player', h:'Level '+(p.level||1), avatar:p.avatar, game:(p.games&&p.games[0])||'Valorant',
    compat:computeCompat(S,p),
    bars:[['Games',pct(S.games,p.games)],['Languages',pct(S.langs,p.langs)],['Goals',pct(S.goals,p.goals)],['Playstyle',pct(S.styles,p.styles)]],
    tags:[...(p.styles||[]).slice(0,2),...(p.langs||[]).slice(0,1)], id:p.id, mood:MOODS[p.mood_idx]
  };
}

/* ================= RENDER: TONIGHT ================= */
const invited = new Set();
function renderRecs(){
  $('recGrid').innerHTML='';
  const real = REAL_PROFILES.filter(p=>!BLOCKED.has(p.id)).map(profileToSwipeCard);
  const list = (real.length || Backend.enabled ? real : SWIPES).slice().sort((a,b)=>b.compat-a.compat).slice(0,12);
  list.forEach(r=>{
    const why = r.bars.slice().sort((a,b)=>b[1]-a[1])[0];
    const sent = invited.has(r.id||r.n);
    const row = el(`<div class="row rec">
      ${av(r.avatar, r.n)}
      <div><div class="row-title">${esc(r.n)}</div>
        <div class="row-meta">${esc([r.game,r.h,r.mood].filter(Boolean).join(', '))}</div>
        <div class="row-meta">${r.compat}% fit, closest on ${why[0].toLowerCase()}</div></div>
      <div class="btn-row">
        <button class="btn sm ghost endorse-btn" style="${r.id && SQUADMATES.has(r.id)?'':'display:none'}">Endorse</button>
        <button class="btn sm ghost block-btn" style="${r.id?'':'display:none'}">Block</button>
        <button class="btn sm ghost report-btn" style="${r.id?'':'display:none'}">Report</button>
        <button class="btn sm ghost invite-btn" ${sent?'disabled':''}>${sent?'Invited':'Invite'}</button>
      </div></div>`);
    row.querySelector('.invite-btn').onclick=()=>inviteRec(r);
    // the database enforces "endorse only squadmates" too; this keeps the UI honest
    row.querySelector('.endorse-btn').onclick=()=>openEndorsePicker(r.id, r.n);
    row.querySelector('.block-btn').onclick=()=>blockAndRefresh(r.id, r.n);
    row.querySelector('.report-btn').onclick=()=>openReportPicker(r.id, r.n, 'Reported from Command Center recs');
    $('recGrid').appendChild(row);
  });
  $('recPanel').hidden = !list.length;
}
async function inviteRec(r){
  if(invited.has(r.id||r.n)) return;   // undo and swipe again is still one invite
  invited.add(r.id||r.n); renderRecs();
  if(r.id && isSignedIn()){
    const ok = await Backend.sendInvite(r.id);
    if(ok!==true){ invited.delete(r.id); renderRecs(); return toast('Invite not sent', ok==='rate_limited'?'That is all for today, try again tomorrow':'Try again in a moment','err'); }
    toast(`Invited ${r.n}`, 'If they say yes, you swap Discord handles'); refreshPeople();
  }
  addXP(XP_EVENTS.invite, `Invited ${r.n}`); if(r.compat>=90) completeQuest('q4');
}
function renderFriends(){
  if(isSignedIn()) return renderPeople();
  $('friendList').innerHTML = FRIENDS.map(f=>`<div class="line">${av('',f.n)}<div><b>${f.n}</b><small>${f.s}</small></div></div>`).join('');
}
function renderPeople(){
  const line = (p, small, ...btns) => {
    const r = el(`<div class="line person">${av(p.avatar,p.name)}<div><b>${esc(p.name)}</b><small>${esc(small)}</small></div><div class="btn-row end"></div></div>`);
    btns.filter(Boolean).forEach(([label,fn])=>{ const b=el(`<button class="btn sm ghost">${esc(label)}</button>`); b.onclick=fn; r.lastElementChild.appendChild(b); });
    return r;
  };
  const endorse = p => p.played && ['Endorse', ()=>openEndorsePicker(p.id,p.name)];
  const order = ['asked','match','played','sent'];
  const squad = PEOPLE.filter(p=>order.includes(p.state)).sort((a,b)=>order.indexOf(a.state)-order.indexOf(b.state));
  $('friendList').replaceChildren(...squad.map(p=>
      p.state==='asked' ? line(p, 'Wants to team up. Yes swaps Discord handles', ['Yes',()=>answer(p,true)], ['No',()=>answer(p,false)])
    : p.state==='match' ? line(p, p.discord ? '@'+p.discord : 'No Discord handle', endorse(p), p.discord && ['Copy', ()=>copyHandle(p.discord)])
    : p.state==='sent'  ? line(p, 'Invited, no answer yet')
    : line(p, `Played together, ${MOODS[p.mood_idx]||''}`, endorse(p))));
  $('friendPanel').hidden = !squad.length;
  const out = PEOPLE.filter(p=>p.state==='blocked');
  $('blockList').replaceChildren(...out.map(p=>line(p,'Blocked',['Unblock',()=>unblock(p)])));
}
const copyHandle = h => navigator.clipboard?.writeText(h).then(()=>toast('Copied','@'+h));
const CHECK = '<svg viewBox="0 0 24 24"><path d="M5 13l4 4L19 7"/></svg>';
/* Goals start over at 00:00 UTC for everyone, the same day the database pays by. */
const utcDay = () => new Date().toISOString().slice(0,10);
const nextUtcDay = () => new Date().setUTCHours(24,0,0,0);
function renderQuests(){
  if(S.quests.day!==utcDay()) S.quests={day:utcDay()};
  $('questRow').innerHTML = QUESTS.map(q=>`<div class="line ${S.quests[q.id]?'done':''}" id="quest-${q.id}">
    <span class="box">${CHECK}</span><span>${q.name}</span><span class="end">${S.quests[q.id]?'Done':q.xp+' XP'}</span></div>`).join('');
  $('questCnt').innerHTML = `${QUESTS.filter(q=>S.quests[q.id]).length} of ${QUESTS.length}, resets in <span class="cd" data-expires="${nextUtcDay()}"></span>`;
  tickCountdown($('questCnt').lastChild);
}
/* The game you picked, filling the screen, with the lobby in it that starts first. */
let heroGame = '';
function renderHero(){
  const soon = LFG.filter(openSeats).sort((a,b)=>a.expiresAt-b.expiresAt), mine = LFG.find(isMySeat);
  const g = gameBy(heroGame || (mine||soon[0])?.game || S.games[0]);
  const p = mine?.game===g.n ? mine : soon.find(x=>x.game===g.n) || null;
  document.querySelectorAll('#playGames .game-tile').forEach(t=>t.setAttribute('aria-pressed', t.dataset.game===g.n));
  const d=$('tlDetail'), key=`${g.n}|${!!seatHeld()}|${p ? `${p.id||p.title}|${p.filled}|${isMySeat(p)}` : ''}`;
  if(d.dataset.key===key) return;      // same game, same seats: leave it alone
  const swap = d.dataset.key?.split('|')[0]!==g.n;
  d.dataset.key=key;
  if(swap){ const k=$('playGames'), t=k.querySelector('[aria-pressed=true]'); if(t) k.scrollTo({left:t.offsetLeft-(k.clientWidth-t.offsetWidth)/2, behavior:'smooth'}); $('lobbyImg').src=photo(g.art); if(document.documentElement.dataset.view==='dash') glow(); window.Stage?.lobby?.show(g.art); }
  d.innerHTML = p ? `<div class="lobby-card ${swap?'in':''}"><p class="lobby-game">${esc(p.game)} <span class="cd" data-expires="${p.expiresAt||''}"></span></p>
      <h2>${esc(p.title)}</h2><p class="row-meta">${esc([...p.tags,p.author?`by ${p.author}`:''].filter(Boolean).join(', '))}</p>
      <div class="lobby-act">${seatsHtml(p)}<button class="btn lg take">${joinLabel(p)}</button><button class="btn lg ghost make">Create your own</button></div></div>`
    : `<div class="lobby-card ${swap?'in':''}"><p class="lobby-game">${g.kind}</p><h2 class="name">${g.n}</h2>
      <p class="row-meta">Nobody has an open lobby for this game yet.</p>
      <div class="lobby-act"><button class="btn lg make">Create a lobby</button><button class="btn lg ghost" onclick="shareSite()">Invite a friend</button></div></div>`;
  d.querySelectorAll('.take').forEach(b=>b.onclick=()=>joinSquad(p));
  const make=d.querySelector('.make'); make.hidden=!!seatHeld(); make.onclick=()=>{ postGameSel=g.n; openPost(); };
  if(p) tickCountdown(d.querySelector('.cd'));
}
function completeQuest(id){
  renderQuests();   // a new day may have started since
  if(S.quests[id]) return; S.quests[id]=true;
  const q=QUESTS.find(x=>x.id===id); renderQuests(); saveState(); addXP(q.xp,`Goal done: ${q.name}`,`quest:${id}`);
}
function renderTourMini(){
  const src = tourList();
  $('tourMini').innerHTML = src.length ? src.slice(0,3).map(t=>`<button class="line" onclick="go('tours')">
    <span><b>${esc(t.name)}</b><small>${esc(t.game)}</small></span><span class="end">${esc(t.d)} ${esc(t.m)}</span></button>`).join('')
    : '<p class="muted">Nothing scheduled</p>';
}

/* ================= LFG ================= */
let lfgFilter='All';
function filterChips(box, items, sel, pick){
  $(box).innerHTML=''; $(box).hidden = !items.length;
  ['All',...new Set(items.map(p=>p.game))].forEach(c=>{
    const n = c==='All' ? items.length : items.filter(p=>p.game===c).length;
    const b=el(`<button class="chip ${c===sel?'sel':''}" aria-pressed="${c===sel}">${esc(c)}<span class="chip-n">${n}</span></button>`);
    b.onclick=()=>pick(c);
    $(box).appendChild(b);
  });
}
function renderLfgFilters(){ filterChips('lfgFilters', LFG, lfgFilter, c=>{lfgFilter=c;renderLfgFilters();renderLfg();}); }
/* one row, used on the landing page, the timeline, the board and the game pages */
function postRow(p, take=joinSquad){
  const open = openSeats(p);
  const meta = [p.game, ...p.tags, p.author?`by ${p.author}`:''].filter(Boolean);
  const row = el(`<article class="row tilt" style="--tint:${gameBy(p.game).tint}">
    <img class="thumb" src="${photo(gameBy(p.game).art)}" alt="" width="96" height="64">
    <div><div class="row-title">${esc(p.title)}</div><div class="row-meta">${esc(meta.join(', '))}</div></div>
    <div class="row-seats">${seatsHtml(p)}<span>${open?plural(open,'seat')+' open':'Full'}</span></div>
    <div class="row-act"><span class="cd" data-expires="${p.expiresAt||''}"></span>
      <button class="btn sm ghost take" ${open||isMySeat(p)?'':'disabled'}>${joinLabel(p)}</button></div></article>`);
  row.querySelectorAll('.take').forEach(b=>b.onclick=()=>take(p));
  tickCountdown(row.querySelector('.cd'));
  return row;
}
const LFG_SORT = { soon:(a,b)=>a.expiresAt-b.expiresAt, full:(a,b)=>openSeats(a)-openSeats(b), open:(a,b)=>openSeats(b)-openSeats(a) };
function renderLfg(){
  const q = $('lfgSearch').value.trim().toLowerCase();
  const items = LFG.filter(p=>(lfgFilter==='All'||p.game===lfgFilter) && (!q || [p.title,p.game,p.goal,...p.tags].join(' ').toLowerCase().includes(q)))
    .sort(LFG_SORT[$('lfgSort').value]);
  $('lfgList').innerHTML='';
  if(!items.length){
    const e=el('<div class="empty"><b>No lobby matches that</b>Create one and let players come to you.<br><button class="btn">Create a lobby</button></div>');
    e.querySelector('.btn').onclick=openPost; $('lfgList').appendChild(e);
  }
  items.forEach(p=>$('lfgList').appendChild(postRow(p)));
  $('lfgSection').hidden = !LFG.length; $('lfgBadge').hidden = !LFG.length; $('lfgBadge').textContent = LFG.length;
  renderHero(); renderLanding();
  document.querySelectorAll('.game-tile').forEach(t=>t.querySelector('small').textContent=tileInfo(gameBy(t.dataset.game)));
  if(hubSel) renderHub(gameBy(hubSel));
}
$('lfgSearch').oninput = $('lfgSort').onchange = ()=>renderLfg();
function updateLfgPost(post){
  if(mySeat?.id && mySeat.id===post.id){
    const closed = seatHeld() && !post.mine && post.expiresAt<=Date.now();
    Object.assign(mySeat, post); showSeat();
    if(closed){ if(roomPost?.id===post.id) closeRoom(); setSeat(null); toast('Lobby closed','The host left, so you can join another one'); }
  }
  const i = LFG.findIndex(x=>x.id && x.id===post.id);
  if(i<0) return;
  LFG[i] = Object.assign(LFG[i], post);
  renderLfg();
}
/* ---- your seat: one squad at a time, held until you leave or the lobby starts ----
   For live squads the database has the last word, this is only the quick answer. */
let mySeat = null;
const isLive = p => !!(p.id && Backend.enabled && Backend.currentUser());
const seatHeld = () => mySeat && mySeat.expiresAt > Date.now() ? mySeat : null;
function setSeat(p){ mySeat = p; if(p) heroGame = p.game; showSeat(); renderLfg(); }
const isMySeat = p => !!seatHeld() && (p===mySeat || !!(p.id && p.id===mySeat.id));
const joinLabel = p => isMySeat(p) ? 'Open your lobby' : openSeats(p) ? 'Join' : 'Full';
function showSeat(){
  const p = seatHeld(), b = $('seatPill'); b.hidden = !p; if(!p) return;
  b.querySelector('b').textContent = p.title;
  const cd = b.querySelector('.cd'); cd.dataset.expires = p.expiresAt; tickCountdown(cd);
}
$('seatPill').onclick = () => { if(seatHeld()) openRoom(mySeat); };
/* true when you already sit somewhere: shows you that room instead */
function seatTaken(p){
  const held = seatHeld(); if(!held) return false;
  openRoom(held);
  if(held !== p && !(held.id && held.id === p?.id)) toast('You are already in a lobby', `Leave “${held.title}” first`, 'err');
  return true;
}
async function joinSquad(p){
  if(seatTaken(p)) return;
  Sfx.seat();
  if(isLive(p)){
    const updated = await Backend.joinLfgPost(p.id);
    if(updated==='seated'){ setSeat(await Backend.fetchMySeat()); if(seatTaken(p)) return; }
    if(updated==='refused'){ LFG = LFG.filter(x=>x.id!==p.id); renderLfg(); return toast('That lobby is not open to you','Pick another one','err'); }
    if(!updated?.id) return toast('That seat just went','Pick another lobby','err');
    updateLfgPost(updated); Object.assign(p, updated);
  } else {
    if(!openSeats(p)) return toast('That lobby is full','Pick another one','err');
    p.filled++; renderLfg();
  }
  takeSeat(p);
}
function takeSeat(p){
  setSeat(p); openRoom(p);
  Backend.track?.('squad_joined', {game:p.game, live:isLive(p)});
  addXP(XP_EVENTS.join,'Joined a lobby'); completeQuest('q1');
}
/* live countdowns — derived from each post's absolute expiry, so
   re-renders can't reset them; expired posts are pruned from the feed */
function tickCountdown(c){
  const exp = +c.dataset.expires; if(!exp) return;
  const s = Math.max(0, Math.round((exp-Date.now())/1000));
  const h = Math.floor(s/3600), mm = Math.floor(s%3600/60), ss = String(s%60).padStart(2,'0');
  c.textContent = h ? `${h}:${String(mm).padStart(2,'0')}:${ss}` : `${mm}:${ss}`;
  c.classList.toggle('crit', s<300);
}
setInterval(()=>{
  document.querySelectorAll('.cd[data-expires]').forEach(tickCountdown);
  if(mySeat && !seatHeld()) setSeat(null);
  if(S.quests.day!==utcDay()) renderQuests();
  const live = LFG.filter(p=>!p.expiresAt || p.expiresAt > Date.now());
  if(live.length !== LFG.length){
    LFG = live;
    if(lfgFilter!=='All' && !LFG.some(p=>p.game===lfgFilter)) lfgFilter='All';
    renderLfgFilters(); renderLfg();
  }
},1000);

/* ================= MISSIONS =================
   Real rows from the missions table when a backend is configured; the
   hardcoded MISSIONS array is now only the guest-mode / empty-feed sample. */
let LIVE_MISSIONS = [];
const seenMissionIds = new Set();
function missionList(){
  const live = LIVE_MISSIONS.filter(m=>!BLOCKED.has(m.userId));
  return Backend.enabled ? live : [...live, ...MISSIONS];
}
let missionFilter='All';
function missionCard(m){
  const c=el(`<article class="mission-card tilt" style="--tint:${gameBy(m.game).tint}">
    <div class="m-pic"><img src="${photo(gameBy(m.game).art)}" alt="" loading="lazy"><div class="top"><span>${esc(m.game)}</span><span>Difficulty ${m.diff} of 5</span></div>
    <div class="m-goal">${esc(m.goal)}</div></div>
    <div class="m-desc">${esc(m.desc||'')}</div>
    <div class="foot"><span>Posted by ${esc(m.by||'a player')}</span><button class="btn sm ghost">${m.mine?'Close mission':'Join mission'}</button></div></article>`);
  c.querySelector('.btn').onclick=async ()=>{
    if(m.mine){
      if(m.id && !await Backend.closeMission(m.id)) return toast('Could not close it','Try again in a moment','err');
      dropMission(m); return toast('Mission closed', m.goal);
    }
    if(seatTaken()) return;
    if(m.id){   // a real mission needs a real squad: put its goal on the board
      if(!await Backend.acceptMission(m.id)) return toast('Could not join','Try again in a moment','err');
      addXP(XP_EVENTS.join, 'Joined a mission', `mission:${m.id}`);
      postGameSel=m.game; $('postGoal').value=m.goal; openPost();
      return toast('Mission joined','Post it with a start time to fill the squad');
    }
    addXP(XP_EVENTS.join, 'Joined a mission');
    takeSeat({game:m.game,title:m.goal,slots:4,filled:3,expiresAt:Date.now()+300000});
  };
  return c;
}
// starting points for the form, shown while there are few real missions
const IDEAS = [
  ['Valorant','Climb one full rank this month','Same squad, a few evenings a week, and a look back at the losses.'],
  ['Minecraft','Beat the Ender Dragon from a fresh world','New survival world, shared base, everyone at the final fight.'],
  ['CS2','Build a five for Premier','Fixed roles, two practice nights, then play the season together.'],
  ['Destiny 2','Get a first raid clear','New raiders welcome. Learn one encounter at a time.'],
  ['Rocket League','Find a doubles partner and reach Diamond','Regular games and some free play on rotations.'],
  ['Apex Legends','Win ten games as a fixed trio','Same three players until it is done.'],
];
function renderMissions(){
  const list = missionList();
  if(missionFilter!=='All' && !list.some(m=>m.game===missionFilter)) missionFilter='All';
  filterChips('missionFilters', list, missionFilter, c=>{missionFilter=c;renderMissions();});
  $('missionGrid').innerHTML='';
  $('ideaSection').hidden = list.length>=3; $('ideaGrid').innerHTML='';
  IDEAS.forEach(([game,goal,desc])=>{
    const c=el(`<article class="mission-card tilt" style="--tint:${gameBy(game).tint}"><div class="m-pic"><img src="${photo(gameBy(game).art)}" alt="" loading="lazy"><div class="top"><span>${game}</span></div><div class="m-goal">${goal}</div></div>
      <div class="m-desc">${desc}</div><div class="foot"><button class="btn sm ghost">Use this idea</button></div></article>`);
    c.querySelector('.btn').onclick=()=>{ missionGameSel=game; $('mpGoal').value=goal; $('mpDesc').value=desc; openMissionPost(); };
    $('ideaGrid').appendChild(c);
  });
  list.filter(m=>missionFilter==='All'||m.game===missionFilter).forEach(m=>$('missionGrid').appendChild(missionCard(m)));
}
function addMission(m){
  if(m.id){ if(seenMissionIds.has(m.id)) return; seenMissionIds.add(m.id); }
  LIVE_MISSIONS.unshift(m); renderMissions();
}
function dropMission(m){ LIVE_MISSIONS = LIVE_MISSIONS.filter(x=>x!==m && !(m.id && x.id===m.id)); renderMissions(); }
/* ---- mission composer ---- */
let missionGameSel = 'Valorant', missionDiffSel = 3;
function openMissionPost(){
  $('mpGame').innerHTML=''; $('mpDiff').innerHTML='';
  GAMES.forEach(g=>{
    const c=el(`<button class="chip ${g.n===missionGameSel?'sel':''}">${esc(g.n)}</button>`);
    c.onclick=()=>{missionGameSel=g.n;openMissionPost();}; $('mpGame').appendChild(c);
  });
  [1,2,3,4,5].forEach(d=>{
    const c=el(`<button class="chip ${d===missionDiffSel?'sel':''}" aria-label="Difficulty ${d} of 5">${d}</button>`);
    c.onclick=()=>{missionDiffSel=d;openMissionPost();}; $('mpDiff').appendChild(c);
  });
  openOv('missionOv');
}
let missionPosting = false;
async function submitMission(){
  const goal = $('mpGoal').value.trim();
  const desc = $('mpDesc').value.trim();
  if(goal.length < 6) return toast('Goal too short','Say what you are trying to accomplish','err');
  if(hasBlockedWord(goal) || hasBlockedWord(desc)) return toast('Blocked language','Keep it clean','err');
  if(missionPosting) return;
  missionPosting = true;
  const btn = $('mpSubmit'); btn.disabled = true;
  try{
    if(Backend.enabled && Backend.currentUser()){
      const res = await Backend.insertMission({ game:missionGameSel, goal, description:desc,
                                                difficulty:missionDiffSel });
      if(res === 'rate_limited') return toast('Slow down','Wait a minute, then post again','err');
      if(res === 'blocked')      return toast('Blocked language','Keep it clean','err');
      if(!res)                   return toast('Could not post','Try again in a moment','err');
      addMission(res);
    } else {
      addMission({ game:missionGameSel, goal, desc, diff:missionDiffSel, by:S.name, mine:true });
    }
    $('mpGoal').value=''; $('mpDesc').value='';
    closeOv('missionOv');
    Backend.track?.('mission_posted', {game:missionGameSel, difficulty:missionDiffSel});
    toast('Mission posted', goal);
    addXP(XP_EVENTS.post, 'Posted a mission');
  } finally {
    missionPosting = false; btn.disabled = false;
  }
}

/* ================= GAMES ================= */
let hubSel='';
$('hubWall').addEventListener('front', e=>{ if(e.detail.name!==hubSel) selectHub(gameBy(e.detail.name)); });
function renderHubs(){
  $('playGames').innerHTML='';
  [...GAMES].sort((a,b)=>S.games.includes(b.n)-S.games.includes(a.n)).forEach(g=>$('playGames').appendChild(gameTile(g, ()=>{ heroGame=g.n; Sfx.whoosh(.45); renderHero(); })));
  renderHero();
  $('hubGrid').innerHTML='';
  GAMES.forEach(g=>$('hubGrid').appendChild(gameTile(g, ()=>{
    selectHub(g); addXPOnce('hub_'+g.n, XP_EVENTS.hub, `Opened ${g.n}`);
  })));
  selectHub(gameBy(S.games[0]));
}
function pickHub(name){ const g=gameBy(name); selectHub(g); addXPOnce('hub_'+g.n, XP_EVENTS.hub, `Opened ${g.n}`); $('hubDetail').scrollIntoView({behavior:'smooth',block:'nearest'}); }
function selectHub(g){
  hubSel=g.n; if(document.documentElement.dataset.view==='hubs') glow(); window.Stage?.hubs?.toName(g.n,true);
  document.querySelectorAll('#hubGrid .game-tile').forEach(t=>t.setAttribute('aria-pressed', t.dataset.game===g.n));
  $('hubPhoto').src=photo(g.art); renderHub(g);
}
function renderHub(g){
  const posts=LFG.filter(p=>p.game===g.n), ms=missionList().filter(m=>m.game===g.n), ts=tourList().filter(t=>t.game===g.n);
  const d=$('hubDetail');
  d.innerHTML=`<div class="hub-top"><div><h2>${g.n}</h2>
    <p>${plural(posts.length,'lobby')}, ${plural(ms.length,'mission')}, ${plural(ts.length,'tournament')}</p></div>
    <button class="btn">Create a lobby</button></div><div class="rows"></div>`;
  d.querySelector('.btn').onclick=()=>{ postGameSel=g.n; openPost(); };
  const rows=d.querySelector('.rows');
  posts.forEach(p=>rows.appendChild(postRow(p)));
  ts.forEach(t=>rows.appendChild(tourRow(t)));
  ms.forEach(m=>rows.appendChild(missionCard(m)));
  if(!rows.children.length) rows.innerHTML=`<p class="muted">Nobody is playing ${g.n} here yet. Create the first lobby and players can join you.</p>`;
}
const xpOnce = new Set();
function addXPOnce(key,n,why){ if(xpOnce.has(key))return; xpOnce.add(key); addXP(n,why); }

/* ================= TOURNAMENTS ================= */
let LIVE_TOURS = [];
/* ---- tournament composer (admin only) ----
   The button is hidden for non-admins, but that is cosmetic only: the
   "admins manage tournaments" RLS policy is what actually enforces it, so
   a non-admin who calls this anyway just gets a rejected insert. */
let tourGameSel = 'Valorant';
function openTourPost(){
  $('tpGame').innerHTML='';
  GAMES.forEach(g=>{
    const c=el(`<button class="chip ${g.n===tourGameSel?'sel':''}">${esc(g.n)}</button>`);
    c.onclick=()=>{tourGameSel=g.n;openTourPost();}; $('tpGame').appendChild(c);
  });
  if(!$('tpDate').value){
    const d=new Date(Date.now()+7*86400000);
    $('tpDate').value = d.toISOString().slice(0,10);
  }
  openOv('tourOv');
}
async function submitTournament(){
  const name = $('tpName').value.trim();
  const date = $('tpDate').value;
  if(name.length < 4) return toast('Name too short','Give the event a real name','err');
  if(!date)           return toast('Pick a date','When does it start?','err');
  if(hasBlockedWord(name)) return toast('Blocked language','Keep it clean','err');
  const btn = $('tpSubmit'); btn.disabled = true;
  try{
    const row = await Backend.createTournament({
      game: tourGameSel, name,
      requirements: $('tpNeed').value.trim(),
      prize: $('tpPrize').value.trim(),
      startsAt: new Date(date+'T18:00:00').toISOString()
    });
    if(!row) return toast('Could not publish','Admin only, check your account','err');
    LIVE_TOURS = [...LIVE_TOURS, row].sort((a,b)=>a.at-b.at);
    renderTours(); renderTourMini();
    $('tpName').value=''; $('tpNeed').value=''; $('tpPrize').value='';
    closeOv('tourOv');
    toast('Tournament published', name);
  } finally { btn.disabled = false; }
}
const tourList = () => LIVE_TOURS.length ? LIVE_TOURS : (Backend.enabled ? [] : TOURS);
const registered = new Set();
function tourRow(t){
  const key=t.id||t.name, on=registered.has(key);
  const c=el(`<article class="row tour tilt" style="--tint:${gameBy(t.game).tint}">
    <img class="tour-bg" src="${photo(gameBy(t.game).art)}" alt="" loading="lazy"><div class="tour-date"><b>${esc(t.d)}</b><span>${esc(t.m)}</span></div>
    <div><div class="row-title">${esc(t.name)}</div><div class="row-meta">${on?'You are registered. ':''}${esc(t.game)}. ${esc(t.need)}</div></div>
    <div class="row-seats"><span class="prize">${esc(t.prize)}</span><span>Prize pool</span></div>
    <div class="row-act"><button class="btn sm ghost">${on?'Withdraw':'Register'}</button></div></article>`);
  c.querySelector('.btn').onclick=async e=>{
    e.target.disabled=true;
    if(t.id && !await Backend.registerTournament(t.id, !on)){
      e.target.disabled=false; return toast(on?'Could not withdraw':'Could not register','Try again in a moment','err');
    }
    if(on) registered.delete(key); else registered.add(key);
    c.replaceWith(tourRow(t));
    if(on) return toast('You are out', t.name);
    Backend.track?.('tournament_registered', {game:t.game});
    addXPOnce('tour_'+key, XP_EVENTS.register, `Registered for ${t.name}`);
    unlockAch('squad','Squad leader');
  };
  return c;
}
function renderTours(){
  $('tourList').innerHTML='';
  const list = tourList();
  if(!list.length) $('tourList').innerHTML = '<div class="empty"><b>No tournaments scheduled</b>New events show up here when an organiser publishes them.</div>';
  list.forEach(t=>$('tourList').appendChild(tourRow(t)));
  $('tourPhoto').src=photo(gameBy(list[0]?.game||'Apex Legends').art);   // the next one fills the page
}

/* ================= PROFILE ================= */
const barHtml = (label,v,n) => `<div class="bar" style="--v:${v}%"><span>${esc(label)}</span><i></i><em>${n}</em></div>`;
function renderProfile(){
  $('gcPhoto').src=photo(gameBy(S.games[1]||S.games[0]).art);
  $('gcName').textContent=S.name;
  $('gcHandle').innerHTML=`Level <span id="gcLvl">${S.level}</span>`;
  $('gcAv').innerHTML=avInner(S.avatar,S.name);
  $('gcTags').innerHTML = [['Games',S.games],['Plays',S.styles],['Speaks',S.langs],['Wants to',S.goals]]
    .map(([k,v])=>`<div><dt>${k}</dt><dd>${esc((v||[]).join(', ')||'Not set')}</dd></div>`).join('');
  $('sampleNote').style.display = Backend.enabled ? 'none' : '';
  $('endorseList').innerHTML = isSignedIn()
    ? '<div class="empty"><b>No endorsements yet</b>They appear after squadmates endorse you.</div>'
    : '<div class="empty"><b>No endorsements yet</b>Play a session, then your squadmates can vouch for you.</div>';
  renderAch(); window.Stage?.pass?.print();
  if(isSignedIn()){
    Backend.fetchEndorsementCounts(Backend.currentUser().id).then(counts=>{
      const entries = Object.entries(counts);
      if(!entries.length) return;
      const max = Math.max(...entries.map(e=>e[1]));
      $('endorseList').innerHTML = entries.sort((a,b)=>b[1]-a[1]).map(([t,n])=>barHtml(t, Math.round(n/max*100), n)).join('');
    });
  }
}
function openEndorsePicker(targetId, targetName){
  $('endorseTarget').textContent = targetName;
  $('endorseTraits').innerHTML='';
  ENDORSE.forEach(trait=>{
    const c=el(`<button class="chip">${esc(trait)}</button>`);
    c.onclick=async ()=>{
      const ok = await Backend.insertEndorsement(targetId, trait);
      if(ok) Backend.track?.('endorsement_given', {trait});
      if(ok){ toast('Endorsement sent',`${trait}, for ${targetName}`); completeQuest('q2'); closeOv('endorseOv'); }
      else toast('Could not send','Try again in a moment','err');
    };
    $('endorseTraits').appendChild(c);
  });
  openOv('endorseOv');
}
function openReportPicker(targetId, targetName, context){
  $('reportTarget').textContent = targetName;
  $('reportReasons').innerHTML='';
  REPORT_REASONS.forEach(reason=>{
    const c=el(`<button class="chip">${esc(reason)}</button>`);
    c.onclick=async ()=>{
      const ok = await Backend.insertReport(targetId, reason, context||'');
      if(ok){ toast('Report filed',`We will review ${targetName}`); closeOv('reportOv'); }
      else toast('Could not send','Try again in a moment','err');
    };
    $('reportReasons').appendChild(c);
  });
  openOv('reportOv');
}
function renderAch(){
  $('achGrid').innerHTML = ACH.map(a=>`<div class="line ${S.achievements.has(a.id)?'':'muted'}">
    <div><b>${a.nm}</b><small>${a.ds}</small></div><span class="end">${S.achievements.has(a.id)?'Unlocked':'Locked'}</span></div>`).join('');
  $('achCnt').textContent = `${ACH.filter(a=>S.achievements.has(a.id)).length} of ${ACH.length}`;
}

/* ================= SWIPE DECK ================= */
let deckIdx=0;
let DECK = Backend.enabled ? [] : SWIPES;
function renderDeck(){
  const d=$('deck'); d.innerHTML='';
  const rest = DECK.slice(deckIdx, deckIdx+3);
  $('btnUndo').disabled = !deckIdx;
  $('btnSkip').disabled = $('btnInvite').disabled = !rest.length;
  $('swipeActions').hidden = !DECK.length; d.classList.toggle('none', !rest.length);
  if(!rest.length){ d.appendChild(el(DECK.length
    ? '<div class="empty"><b>That is everyone for now</b>Go through them again, or check back later.<br><button class="btn" onclick="deckIdx=0;renderDeck()">Start over</button></div>'
    : `<div class="solo"><div class="swipe-card" style="--tint:${gameBy(S.games[0]).tint}"><img class="swipe-pic" src="${photo(gameBy(S.games[0]).art)}" alt="">
        <div class="sc-in"><div class="sc-head"><div><b>${esc(S.name)}</b><span>${esc([S.games[0],'Level '+S.level,MOODS[moodIdx]].filter(Boolean).join(', '))}</span></div></div>
        <div class="sc-tags">${esc([...S.styles,...S.langs].join(', '))}</div></div></div>
        <div><h3>No players to show yet</h3><p>This is your card. Friends see it when they sign in, and theirs show up here for you to invite.</p>
        <button class="btn lg" onclick="shareSite()">Invite a friend</button></div></div>`)); return; }
  rest.reverse().forEach((p,i)=>{
    const pos = rest.length-1-i; // 0 = top
    const card=el(`<div class="swipe-card ${pos===1?'behind':pos===2?'behind2':''}" ${pos?'aria-hidden="true"':''} style="--tint:${gameBy(p.game).tint}">
      <div class="stamp invite">Invite</div><div class="stamp skip">Skip</div>
      <img class="swipe-pic" src="${photo(gameBy(p.game).art)}" alt="" draggable="false">
      <div class="sc-in">
        <div class="sc-head"><div><b>${esc(p.n)}</b><span>${esc([p.game,p.h,p.mood].filter(Boolean).join(', '))}</span></div><div class="pct">${p.compat}% fit</div></div>
        <div>${p.bars.map(b=>barHtml(b[0],b[1],b[1])).join('')}</div>
        <div class="sc-tags">${esc(p.tags.join(', '))}</div></div></div>`);
    d.appendChild(card);
    if(pos===0) bindDrag(card,p);
  });
  if(document.documentElement.dataset.view==='discover'){ glow(); window.Stage?.peek?.(d.lastElementChild); }
}
function bindDrag(card,p){
  let sx=0, dx=0, dragging=false;
  const start=e=>{dragging=true;sx=(e.touches?e.touches[0]:e).clientX;card.style.transition='none';};
  const move=e=>{ if(!dragging)return; dx=((e.touches?e.touches[0]:e).clientX)-sx;
    card.style.transform=`perspective(1100px) translateX(${dx}px) rotateY(${dx*.09}deg) rotate(${dx*.04}deg)`;
    card.querySelector('.stamp.invite').style.opacity=Math.max(0,dx/90);
    card.querySelector('.stamp.skip').style.opacity=Math.max(0,-dx/90); };
  const end=()=>{ if(!dragging)return; dragging=false;
    if(dx>110) swipe(1,p,card); else if(dx<-110) swipe(-1,p,card);
    else{ card.style.transition='transform .3s'; card.style.transform=''; card.querySelectorAll('.stamp').forEach(s=>s.style.opacity=0);} dx=0; };
  card.addEventListener('pointerdown',e=>{card.setPointerCapture(e.pointerId);start(e);});
  card.addEventListener('pointermove',move);
  card.addEventListener('pointerup',end); card.addEventListener('pointercancel',end);
}
let swiping=false;
function swipe(dir,p,card){
  if(swiping) return;   // a second key press mid-flight would skip a player unseen
  card = card||$('deck').querySelector('.swipe-card:not(.behind):not(.behind2)');
  if(!card) return;
  p = p||DECK[deckIdx];
  swiping=true;
  card.style.transition='transform .3s cubic-bezier(.22,1,.36,1), opacity .3s';
  card.style.transform=`perspective(1100px) translate3d(${dir*620}px,-20px,140px) rotateY(${dir*48}deg) rotate(${dir*16}deg)`; card.style.opacity=0;
  if(dir>0){
    Sfx.invite(); inviteRec(p);
  }
  else Sfx.skip();
  setTimeout(()=>{deckIdx++;swiping=false;renderDeck();},260);
}
$('btnSkip').onclick=()=>swipe(-1);
$('btnInvite').onclick=()=>swipe(1);
$('btnUndo').onclick=()=>{ if(deckIdx && !swiping){ deckIdx--; renderDeck(); } };

/* ================= SQUAD ROOM =================
   Live posts (backend + signed in) show the seats the database holds, and it
   hands a Discord handle over only between two players who both pressed ready.
   Demo posts keep the simulated flow. */
let roomPost=null, roomTimer=null, roomIsLive=false, roomLocked=false;
function memberCard(m, isSelf){
  const card = el(`<div class="rm ${m.ready?'ready':''}">${av(m.avatar, m.name)}
    <div class="rm-n"></div><div class="rm-s">${m.ready?'Ready':'Not ready'}</div>
    <button class="rm-d" style="display:none"></button>
    <button class="rm-report" style="display:none">Report</button></div>`);
  card.querySelector('.rm-n').textContent = (m.name||'Player') + (isSelf?' (you)':'');
  if(!isSelf){
    const rBtn = card.querySelector('.rm-report');
    rBtn.style.display='';
    rBtn.onclick=()=>openReportPicker(m.key, m.name||'Player', 'Reported from squad room');
  }
  return card;
}
function renderRoomMembers(members, selfKey){
  const wrap = $('roomMembers'); wrap.innerHTML='';
  const allReady = members.length>=2 && members.every(m=>m.ready);
  members.forEach(m=>{
    const card = memberCard(m, m.key===selfKey);
    if(m.discord){
      const d = card.querySelector('.rm-d');
      d.style.display=''; d.textContent='@'+m.discord;
      d.title='Click to copy';
      d.onclick=()=>copyHandle(m.discord);
    }
    wrap.appendChild(card);
    if(m.key===selfKey) readyShown(m.ready);
  });
  if(members.length<2) wrap.appendChild(el(`<div class="rm waiting"><div class="rm-n">Open seat</div><div class="rm-s">Waiting for a player</div></div>`));
  if(allReady && !roomLocked){
    roomLocked = roomPost.locked = true; refreshPeople(); rush(members.length, 'Discord handles are unlocked');
    unlockAch('clutch','First Clutch');
  }
}
function readyShown(on){ $('readyBtn').disabled=on; $('readyBtn').textContent = on ? 'Ready' : "I'm ready"; }
function openRoom(p){
  roomIsLive = isLive(p);
  roomLocked = !!p.locked; roomPost = p;
  $('leaveBtn').textContent = p.mine ? 'Close lobby' : 'Leave lobby';
  $('roomTitle').textContent=p.title;
  $('roomSub').textContent = roomIsLive
    ? `${p.game}. Press ready to swap Discord handles with everyone else who has.`
    : `${p.game}. This is a sample room, the other players ready up on their own.`;
  readyShown(!!p.ready); openOv('roomOv');
  if(roomIsLive){
    $('roomMembers').innerHTML='<div class="rm waiting"><div class="rm-n">Connecting</div></div>';
    Backend.joinRoom(p.id, renderRoomMembers); refreshPeople();
  } else {
    const names=['Vex','Nyx','Draco', S.name];
    const on = i => i<2 || p.locked || (i===3 && p.ready);
    $('roomMembers').innerHTML = names.map((n,i)=>`<div class="rm ${on(i)?'ready':''}" id="rm-${i}">
      ${av(i===3?S.avatar:'', n)}<div class="rm-n">${esc(n)}${i===3?' (you)':''}</div><div class="rm-s">${on(i)?'Ready':'Not ready'}</div></div>`).join('');
  }
  // count to the lobby's real start; missions have none, so they get five minutes
  let s = p.expiresAt ? Math.round((p.expiresAt-Date.now())/1000) : 300; clearInterval(roomTimer);
  $('roomCd').textContent=`${String(Math.floor(s/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`;
  roomTimer=setInterval(()=>{ s=Math.max(0,s-1);
    $('roomCd').textContent=`${String(Math.floor(s/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`;
    if(!s) clearInterval(roomTimer); },1000);
}
$('readyBtn').onclick=async ()=>{
  readyShown(true); Sfx.ready();
  if(roomIsLive && !await Backend.setRoomReady(roomPost.id)){
    readyShown(false);
    return toast('Could not ready up','Try again in a moment','err');
  }
  completeQuest('q3');
  if(roomIsLive) return;
  const ready = id => { const m=$(id); m.classList.add('ready'); m.querySelector('.rm-s').textContent='Ready'; Sfx.ready(); };
  const mine = roomPost; mine.ready = true;
  ready('rm-3');
  setTimeout(()=>{ if(mySeat===mine) ready('rm-2'); },900);
  setTimeout(()=>{ if(mySeat!==mine) return;   // left before the squad locked
    mine.locked=true; const n=mine.filled||4, g=mine.game; closeRoom(); rush(n, `${g}, see you in the lobby`); unlockAch('clutch','First clutch'); },2100);
};
/* the payoff: every seat fills, one thud each, then it gets out of the way */
let rushTimer;
function rush(n, sub){
  $('rushTitle').textContent='Squad locked in'; $('rushSub').textContent=sub; seatsRow('rushSeats',Math.min(5,Math.max(2,n)),'');
  const r=$('rush'); r.classList.remove('on'); void r.offsetWidth; r.classList.add('on'); Sfx.launch(); window.Stage?.rush?.go();
  clearTimeout(rushTimer); rushTimer=setTimeout(()=>r.classList.remove('on'), 3400);
}
$('rush').onclick=()=>$('rush').classList.remove('on');
/* closing the room only hides it, the pill at the bottom brings you back */
function closeRoom(){
  clearInterval(roomTimer);
  if(roomIsLive) Backend.closeRoom();
  roomPost=null; roomIsLive=false; closeOv('roomOv');
}
$('leaveBtn').onclick = async ()=>{
  const p = roomPost; if(!p) return;
  if(roomIsLive){
    $('leaveBtn').disabled=true; const left = await Backend.leaveSquad(p.id); $('leaveBtn').disabled=false;
    if(!left) return toast('Could not leave','Try again in a moment','err');
  } else p.filled--;
  p.ready = p.locked = false;
  if(p.mine) LFG = LFG.filter(x=>x!==p && !(p.id && x.id===p.id));
  if(mySeat===p) setSeat(null);
  if(roomPost===p) closeRoom();
  renderLfg();
};

/* ================= POST MODAL ================= */
let postGameSel='Valorant', postExpSel='1 hr', postSize=5, postMic=true;
function openPost(){
  if(seatTaken()) return;
  ['postGame','postExp','postSize','postMic'].forEach(id=>$(id).innerHTML='');
  GAMES.forEach(g=>{
    const c=el(`<button class="chip ${g.n===postGameSel?'sel':''}">${g.n}</button>`);
    c.onclick=()=>{postGameSel=g.n;openPost();}; $('postGame').appendChild(c);
  });
  ['15 min','30 min','1 hr','3 hr'].forEach(x=>{
    const c=el(`<button class="chip ${x===postExpSel?'sel':''}">${x}</button>`);
    c.onclick=()=>{postExpSel=x;openPost();}; $('postExp').appendChild(c);
  });
  [2,3,4,5,6].forEach(n=>{
    const c=el(`<button class="chip ${n===postSize?'sel':''}" aria-label="${n} players in total">${n}</button>`);
    c.onclick=()=>{postSize=n;openPost();}; $('postSize').appendChild(c);
  });
  [[true,'Mic required'],[false,'Mic optional']].forEach(([v,label])=>{
    const c=el(`<button class="chip ${v===postMic?'sel':''}">${label}</button>`);
    c.onclick=()=>{postMic=v;openPost();}; $('postMic').appendChild(c);
  });
  openOv('postOv');
}
const seenLfgIds = new Set();
function addLfgPost(post){
  if(BLOCKED.has(post.userId)) return;
  if(post.id){ if(seenLfgIds.has(post.id)) return; seenLfgIds.add(post.id); }
  LFG.unshift(post);
  renderLfgFilters(); renderLfg();
}
let postSending=false;
$('postSend').onclick=async ()=>{
  if(postSending) return;
  const goal=$('postGoal').value.trim();
  if(!goal){ toast('Say what you want to do','For example: ranked, need two','err'); return; }
  if(hasBlockedWord(goal)){ toast('Post blocked','Reword the goal and try again','err'); return; }
  const tags = [postMic?'Mic required':'Mic optional'];
  const mins = {'15 min':15,'30 min':30,'1 hr':60,'3 hr':180}[postExpSel];
  const posted=()=>{ $('postGoal').value=''; closeOv('postOv'); go('dash'); Backend.track?.('lfg_posted', {game:postGameSel, window:postExpSel}); };
  if(Backend.enabled && Backend.currentUser()){
    postSending=true; $('postSend').disabled=true;
    const saved = await Backend.insertLfgPost({game:postGameSel,title:goal,tags,slots:postSize,mins});
    postSending=false; $('postSend').disabled=false;
    if(saved==='rate_limited'){ toast('Slow down','Too many posts, wait a minute and try again','err'); return; }
    if(saved==='blocked'){ toast('Post blocked','The server rejected this title','err'); return; }
    if(saved==='seated'){ closeOv('postOv'); setSeat(await Backend.fetchMySeat()); seatTaken(); return; }
    if(saved){ posted(); addLfgPost(saved); setSeat(LFG.find(p=>p.id===saved.id)); addXP(XP_EVENTS.post,'Created a lobby'); return; }
    toast('Could not post','Check your connection and try again','err'); return;
  }
  posted();
  addLfgPost({game:postGameSel,title:goal,tags:['Posted by you',...tags],slots:postSize,filled:1,mins,expiresAt:Date.now()+mins*60000,mine:true});
  setSeat(LFG[0]);
  addXP(XP_EVENTS.post,'Created a lobby');
};

/* ================= OVERLAYS ================= */
/* ================= MODAL FOCUS MANAGEMENT =================
   A dialog you can Tab out of is a real accessibility failure: keyboard and
   screen-reader users end up interacting with the page behind the overlay
   with no way to tell. These keep focus inside the open dialog and return it
   to whatever opened it on close. */
const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select,textarea,[tabindex]:not([tabindex="-1"])';
let lastFocused = null;
function trapFocus(e){
  const ov = document.querySelector('.overlay.on');
  if(!ov || e.key !== 'Tab') return;
  const items = [...ov.querySelectorAll(FOCUSABLE)].filter(n=>n.offsetParent !== null);
  if(!items.length) return;
  const first = items[0], last = items[items.length-1];
  if(e.shiftKey && document.activeElement === first){ e.preventDefault(); last.focus(); }
  else if(!e.shiftKey && document.activeElement === last){ e.preventDefault(); first.focus(); }
}
document.addEventListener('keydown', trapFocus);

function openOv(id){
  const ov = $(id);
  // pickers re-open themselves to redraw; that must not lose the real opener
  if(!ov.classList.contains('on')) lastFocused = document.activeElement;
  ov.classList.add('on'); Sfx.open();
  // move focus into the dialog so the next Tab stays inside it
  const target = ov.querySelector(FOCUSABLE);
  if(target) setTimeout(()=>target.focus(), 60);
}
const dismiss = id => id==='roomOv' ? closeRoom() : id==='onboardOv' ? cancelEdit() : closeOv(id);
function closeOv(id){
  $(id).classList.remove('on');
  // hand focus back to whatever opened this, so keyboard users don't get
  // dumped at the top of the document
  if(lastFocused && document.contains(lastFocused)){ lastFocused.focus(); lastFocused = null; }
}
document.querySelectorAll('.overlay').forEach(o=>o.addEventListener('click',e=>{ if(e.target===o && o.id!=='onboardOv') dismiss(o.id); }));

/* ================= ONBOARDING ================= */
const OB = { step:1, avatars:Object.keys(AVATARS),
  games:['Valorant','CS2','Minecraft','Fortnite','League of Legends','Apex Legends','Rocket League','FIFA','Destiny 2'],
  langs:['English','Hindi','Marathi','Tamil','Spanish','Japanese'],
  styles:['Competitive','Casual','Chill','IGL','Entry Fragger','Support Main','Sniper','Tank','Healer','Speedrunner','Achievement Hunter','Content Creator','Coach'],
  goals:['Rank Push','Boss Kills','Raid Groups','Tournament Roster','Teach Beginners','Make Friends','Content Grind','Trophy Hunt'] };
function pickCloud(id, opts, selArr, max=4){
  $(id).innerHTML='';
  opts.forEach(o=>{
    const c=el(`<button class="chip ${selArr.includes(o)?'sel':''}">${o}</button>`);
    c.onclick=()=>{ const i=selArr.indexOf(o);
      if(i>-1) selArr.splice(i,1); else { if(selArr.length>=max) selArr.shift(); selArr.push(o); }
      pickCloud(id,opts,selArr,max); };
    $(id).appendChild(c);
  });
}
const CARD = ['name','avatar','games','langs','styles','goals','discord','ageBracket'];
function onboardOpen(edit=false){
  OB.before = edit ? structuredClone(Object.fromEntries(CARD.map(k=>[k,S[k]]))) : null;   // what Cancel puts back
  OB.step=1; obShow();
  $('obName').value = $('ldName').value.trim() && !edit ? $('ldName').value.trim() : edit || S.needsAge || isSignedIn() ? S.name.slice(0,16) : '';
  $('onboardOvT').textContent = edit ? 'Edit your card' : S.needsAge ? 'One quick question' : 'Make your gamer card';
  document.querySelector('#onboardOv .steps').hidden = !!S.needsAge;
  $('obDiscord').value = S.discord || '';
  $('obDiscord').readOnly = S.discordVerified;
  $('obDiscord').classList.toggle('verified', S.discordVerified);
  $('obDiscordNote').textContent = S.discordVerified
    ? '(verified by your Discord sign-in)'
    : '(only squadmates who are ready too will see it)';
  $('avPick').innerHTML='';
  OB.avatars.forEach(a=>{
    const d=el(`<button class="av ${a===S.avatar?'sel':''}" aria-label="${AVATARS[a][1]}" aria-pressed="${a===S.avatar}">${avInner(a)}</button>`);
    d.onclick=()=>{S.avatar=a; $('avPick').querySelectorAll('.av').forEach(x=>{x.classList.toggle('sel',x===d);x.setAttribute('aria-pressed',x===d);});};
    $('avPick').appendChild(d);
  });
  // age assurance: a self-declared bracket, mirrored by a server-side trigger
  // that refuses under_13 outright, so deleting this UI does not get you in
  $('ageLabel').hidden = $('agePick').hidden = !!(edit && S.ageBracket);   // answered once, the database keeps the first answer
  $('agePick').innerHTML='';
  [['13_17','13–17'],['18_plus','18 or older']].forEach(([val,label])=>{
    const c=el(`<button class="chip ${S.ageBracket===val?'sel':''}" role="radio" aria-checked="${S.ageBracket===val}">${label}</button>`);
    c.onclick=()=>{ S.ageBracket=val; $('agePick').querySelectorAll('.chip').forEach(x=>{x.classList.toggle('sel',x===c);x.setAttribute('aria-checked',x===c);}); };
    $('agePick').appendChild(c);
  });
  pickCloud('gamePick',OB.games,S.games,4);
  pickCloud('langPick',OB.langs,S.langs,3);
  pickCloud('stylePick',OB.styles,S.styles,4);
  pickCloud('goalPick',OB.goals,S.goals,3);
  openOv('onboardOv');
}
function obShow(){
  [1,2,3].forEach(i=>{ $('obStep'+i).style.display = OB.step===i?'block':'none'; $('st'+i).classList.toggle('on', OB.step>=i); });
  $('obBack').style.visibility = OB.step>1||OB.before?'visible':'hidden'; $('obBack').textContent = OB.step>1?'Back':'Cancel';
  $('obNext').textContent = OB.step===3||S.needsAge?'Save and play':'Continue';
}
function cancelEdit(){ if(!OB.before) return; Object.assign(S, OB.before); closeOv('onboardOv'); }
$('obBack').onclick=()=>{ if(OB.step===1) return cancelEdit(); OB.step--; obShow(); };
$('obNext').onclick=()=>{
  if(OB.step===1){
    const n=$('obName').value.trim();
    if(n){
      if(hasBlockedWord(n)){ toast('Callsign blocked','Pick something else','err'); return; }
      S.name=n;
    }
    if(!S.discordVerified) S.discord = $('obDiscord').value.trim().replace(/^@/,'').slice(0,37);
    if(!S.ageBracket){ toast('Confirm your age','Required before you can continue','err'); return; }
    S.termsVersion = TERMS_VERSION;
    Backend.track?.('onboard_age_confirmed', {bracket:S.ageBracket});
  }
  if(OB.step<3 && !S.needsAge){ OB.step++; obShow(); return; }
  S.onboarded = true; S.needsAge = false;
  Backend.track?.('onboard_completed', {games:S.games.length, goals:S.goals.length});
  closeOv('onboardOv'); renderProfile(); renderRecs();
  toast('Card saved', `You are playing as ${S.name}`);
  renderHubs(); renderDeck();
  unlockAch('first','First Link');
  saveState();
  if(isSignedIn()) syncProfileNow().then(()=>{ loadPlayers(); takePendingSeat(); });   // who you can meet depends on the saved card
  else takePendingSeat();
};

/* ================= MOOD ================= */
const MOODS=['Grinding','Tilted','Casual','Tournament'];
let moodIdx=0;
$('moodBtn').onclick=()=>{
  moodIdx=(moodIdx+1)%MOODS.length;
  $('moodTxt').textContent=MOODS[moodIdx];
  saveState();
};

/* ================= SOUND TOGGLE ================= */
const SOUND_BTNS=['soundBtn','landSound'];
function showSound(){ SOUND_BTNS.forEach(id=>{ const b=$(id); b.classList.toggle('muted',!Sfx.on); b.setAttribute('aria-pressed',Sfx.on); b.title=Sfx.on?'Sound on':'Sound off'; }); }
SOUND_BTNS.forEach(id=>$(id).onclick=()=>{ Sfx.toggle(); showSound(); }); showSound();

/* ================= TOUCH AND LIGHT =================
   Cards lean toward the pointer and catch a neutral light where it is. */
document.addEventListener('pointermove', e=>{
  if(e.pointerType==='touch') return;
  const c=e.target.closest?.('.tilt,.row,.btn'); if(!c) return;
  const r=c.getBoundingClientRect(), x=(e.clientX-r.left)/r.width, y=(e.clientY-r.top)/r.height;
  c.style.setProperty('--mx',x*100+'%'); c.style.setProperty('--my',y*100+'%');
  // a wide row turns less, or its far end would swing out of the page
  const k=Math.min(1,440/r.width);
  if(c.classList.contains('tilt')){ c.style.setProperty('--rx',((.5-y)*10).toFixed(2)+'deg'); c.style.setProperty('--ry',((x-.5)*14*k).toFixed(2)+'deg'); }
},{passive:true});
document.addEventListener('pointerover', e=>{ const t=e.target.closest?.('.tilt')?.style.getPropertyValue('--tint'); if(t) document.documentElement.style.setProperty('--glow',t); });
document.addEventListener('pointerout', e=>{ const c=e.target.closest?.('.tilt'); if(c && !c.contains(e.relatedTarget)){ c.style.setProperty('--rx','0deg'); c.style.setProperty('--ry','0deg'); } });
// the 3D arrives after the page; hand it whatever is already on screen
addEventListener('stage', ()=>{ const S3=window.Stage; const pick=document.querySelector('#playGames [aria-pressed=true]'); if(pick) S3.lobby?.show(gameBy(pick.dataset.game).art); if(document.documentElement.dataset.view==='discover') S3.peek?.($('deck').lastElementChild); if($('ldGame').value) S3.wall?.toName($('ldGame').value,true); S3.hubs?.toName(hubSel||S.games[0],true); S3.landingPass?.print(); S3.pass?.print(); });

/* ================= ENTER ================= */
addEventListener('scroll', ()=>document.documentElement.classList.toggle('scrolled', scrollY>40), {passive:true});
function takePendingSeat(){ const p=pendingSeat; pendingSeat=null; if(p) joinSquad(p); }
function enterApp(quiet=false){
  const dive = quiet ? 0 : window.Stage?.dive() || 0;
  if(dive) Sfx.dive();
  $('landing').classList.add('gone'); $('landing').classList.toggle('dive', !!dive);
  $('app').classList.add('on'); go(viewInUrl()||'dash', false);
  setTimeout(()=>{ $('landing').style.display='none'; }, quiet ? 0 : dive+500);
  window.scrollTo(0,0);
  if(S.onboarded) takePendingSeat(); else setTimeout(()=>onboardOpen(false), dive*.6);
}
$('enterBtn').onclick=startFromLanding;

/* ================= AUTH / BACKEND ================= */
let straightIn = false;
$('discordBtn').onclick=()=>{ try{ sessionStorage.setItem('playra_login','1'); }catch(e){} Backend.track?.('signin_started',{}); Backend.signInWithDiscord(); };
async function doSignOut(){
  try{ localStorage.removeItem(STORAGE_KEY); }catch(e){}
  await Backend.signOut();
  location.reload();
}
$('signOutBtn').onclick=doSignOut;
function extractDiscordHandle(user){
  const m = user?.user_metadata || {};
  // the username people can add, not global_name, which is only a display name
  const handle = m.full_name || m.preferred_username || m.name || m.user_name;
  return handle ? String(handle).trim().replace(/^@/,'').slice(0,37) : '';
}
function applyProfileRow(row){
  S.name=row.name; S.avatar=row.avatar; S.games=row.games||[]; S.langs=row.langs||[];
  S.styles=row.styles||[]; S.goals=row.goals||[]; S.level=row.level; S.xp=row.xp; S.xpNeed=row.xp_need;
  S.quests=row.quests||{}; S.achievements=new Set(row.achievements&&row.achievements.length?row.achievements:['first']);
  S.onboarded=!!(row.onboarded && row.age_bracket);   // accounts from before the age question still have to answer it
  S.needsAge=!!(row.onboarded && !row.age_bracket);   // and only that
  S.discord=row.discord_handle||''; moodIdx = row.mood_idx||0;
  S.ageBracket=row.age_bracket||''; S.termsVersion=row.terms_version||'';
}

/* ================= INIT ================= */
function loadPlayers(){
  return Backend.fetchProfiles().then(profiles=>{
    REAL_PROFILES = profiles;
    DECK = profiles.length || Backend.enabled ? profiles.map(profileToSwipeCard) : SWIPES;
    deckIdx = 0; dropBlocked();
  });
}
/* A phone that slept missed every live update, so look again when it wakes. */
async function catchUp(){
  const posts = await Backend.fetchLfgPosts(); if(!posts) return;
  posts.reverse().forEach(p=>LFG.some(x=>x.id===p.id) ? updateLfgPost(p) : (seenLfgIds.delete(p.id), addLfgPost(p)));
  const gone = p => p.id && !posts.some(x=>x.id===p.id);
  if(posts.length<40){   // a full page may simply not reach the older ones
    if(mySeat && !mySeat.mine && gone(mySeat)) updateLfgPost({id:mySeat.id, expiresAt:1});
    LFG = LFG.filter(p=>!gone(p)); renderLfgFilters(); renderLfg();
  }
}
document.addEventListener('visibilitychange', ()=>{ if(!document.hidden && Backend.enabled){ catchUp(); if(isSignedIn()) refreshPeople(); } });
async function initApp(){
  loadState();

  if(Backend.enabled){
    // a refresh inside the app, or coming back from Discord, skips the front page
    let known=false; try{ known=Object.keys(localStorage).some(k=>/^sb-.*-auth-token$/.test(k)); }catch(e){}
    try{ straightIn = !!viewInUrl() || !!sessionStorage.getItem('playra_login'); sessionStorage.removeItem('playra_login'); }catch(e){}
    if(known && straightIn){ $('landing').style.visibility='hidden'; setTimeout(()=>$('landing').style.visibility='', 5000); }
    await Backend.init(); if(!Backend.currentUser()) $('landing').style.visibility='';
    const user = Backend.currentUser();
    if(user){
      let row = await Backend.loadProfile(user.id);
      if(row===undefined) row = await Backend.loadProfile(user.id);   // one retry for a dropped connection
      if(row===undefined){ profileUnread = S.onboarded = true; toast('Could not load your gamer card','Reload the page to try again','err'); }
      if(row) applyProfileRow(row);
      else S.name = user.user_metadata?.full_name || user.user_metadata?.name || S.name;
      // Always trust the live OAuth identity over anything stored — self-typed
      // handles (or stale ones from before this was verified) get overwritten
      // on every sign-in, so the reveal in squad rooms is never a lie.
      const verified = extractDiscordHandle(user);
      if(verified){ S.discord = verified; S.discordVerified = true; }
      $('signOutBtn').style.display='inline-block';
      $('enterBtn').style.display='inline-flex';
      $('dataRights').style.display='block';
      if(row && row.is_admin){
        $('modBtn').style.display='inline-flex';
        $('metricsBtn').style.display='inline-flex';
        $('newTourBtn').style.display='inline-flex';
      }
      // social graph + real content, all in parallel — none of these block
      // each other and every one fails soft to an empty list
      refreshBlocks(); refreshPeople(); Backend.subscribeInvites(refreshPeople);
      Backend.fetchMissions().then(ms=>{
        ms.forEach(m=>seenMissionIds.add(m.id));
        LIVE_MISSIONS = ms; renderMissions();
      });
      Backend.subscribeMissions(addMission, m=>{ if(m.closed) dropMission(m); });
      Promise.all([Backend.fetchTournaments(), Backend.fetchMyTournaments()]).then(([ts,mine])=>{ LIVE_TOURS = ts; mine.forEach(id=>registered.add(id)); renderTours(); renderTourMini(); });
    } else {
      // Discord is the only way in when a backend exists — no guest
      // shortcut, so a Gamer Card always maps to a real signed-in account
      $('discordBtn').style.display='inline-flex';
      $('enterBtn').style.display='none';
    }
    // the OAuth callback can deliver the session after getSession() resolves;
    // keep the auth UI honest whenever it lands
    Backend.onAuthChange(sess=>{
      const signedIn = !!(sess && sess.user);
      $('signOutBtn').style.display = signedIn ? 'inline-block' : 'none';
      $('discordBtn').style.display = signedIn ? 'none' : 'inline-flex';
      $('enterBtn').style.display = signedIn ? 'inline-flex' : 'none';
      if(sess?.user?.id !== user?.id) location.reload();   // signed in or out late, or in another tab: start over with the right account
    });
    Backend.fetchLfgPosts().then(posts=>{
      posts?.reverse().forEach(addLfgPost);
      if(!isSignedIn()) return;
      let id; try{ id=sessionStorage.getItem('playra_seat'); sessionStorage.removeItem('playra_seat'); }catch(e){}
      pendingSeat = (id && LFG.find(p=>p.id===id)) || pendingSeat;
      if(S.onboarded) takePendingSeat();
    });
    if(Backend.currentUser()) Backend.fetchMySeat().then(p=>{ if(p) setSeat(LFG.find(x=>x.id===p.id) || p); });
    Backend.subscribeLfg(post=>{
      addLfgPost(post);
      if(post.author && !post.mine && !BLOCKED.has(post.userId)) toast(`New ${post.game} lobby`, post.title);
    }, updateLfgPost);
    Backend.joinPresence(S.name, count=>{
      $('presenceBadge').style.display='inline-flex';
      $('presenceCount').textContent = count;
    });
    loadPlayers();
  }

  renderXP(); renderRecs(); renderFriends(); renderQuests(); renderTourMini();
  renderLfgFilters(); renderLfg(); renderMissions(); renderHubs(); renderTours(); renderProfile(); renderDeck(); setupLanding();
  $('moodTxt').textContent=MOODS[moodIdx];
  if(isSignedIn() && straightIn) enterApp(true);
}
async function shareSite(){
  const url = location.href.split(/[?#]/)[0];
  if(navigator.share && matchMedia('(pointer:coarse)').matches) return navigator.share({title:'PLAYRA', text:'Play with me on PLAYRA', url}).catch(()=>{});
  try{ await navigator.clipboard.writeText(url); toast('Link copied','Send it to a friend'); }catch(e){ prompt('Copy this link', url); }
}
initApp();

if('serviceWorker' in navigator){
  window.addEventListener('load', ()=>{ navigator.serviceWorker.register('sw.js').catch(()=>{}); });
}
