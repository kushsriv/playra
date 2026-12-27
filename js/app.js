/* ================= SOUND ENGINE (synthesized, tiny, tasteful) ================= */
const Sfx = (() => {
  let ctx = null, on = true;
  const ensure = () => { if(!ctx) ctx = new (window.AudioContext||window.webkitAudioContext)(); if(ctx.state==='suspended') ctx.resume(); };
  const env = (g,t,a=.005,d=.12,v=.06)=>{g.gain.setValueAtTime(0,t);g.gain.linearRampToValueAtTime(v,t+a);g.gain.exponentialRampToValueAtTime(.0001,t+a+d);};
  const tone = (f,type='sine',d=.12,v=.06,slide=0)=>{ if(!on) return; ensure(); const t=ctx.currentTime,o=ctx.createOscillator(),g=ctx.createGain();
    o.type=type;o.frequency.setValueAtTime(f,t); if(slide)o.frequency.exponentialRampToValueAtTime(Math.max(40,f+slide),t+d);
    env(g,t,.005,d,v);o.connect(g).connect(ctx.destination);o.start(t);o.stop(t+d+.05); };
  return {
    toggle(){ on=!on; return on; },
    get on(){ return on; },
    open(){ tone(300,'sine',.16,.04,500); },
    ping(){ tone(1650,'sine',.14,.05); setTimeout(()=>tone(2100,'sine',.16,.04),90); },
    xp(){ tone(660,'triangle',.1,.05); setTimeout(()=>tone(880,'triangle',.12,.05),80); },
    lvl(){ [523,659,784,1046].forEach((f,i)=>setTimeout(()=>tone(f,'triangle',.22,.06),i*110)); },
    ready(){ tone(880,'square',.08,.04); setTimeout(()=>tone(1320,'square',.12,.04),90); },
    launch(){ [392,523,659,784,1046,1318].forEach((f,i)=>setTimeout(()=>tone(f,'sawtooth',.18,.035),i*80)); },
    skip(){ tone(300,'sawtooth',.1,.03,-140); },
    invite(){ tone(740,'sine',.1,.05); setTimeout(()=>tone(1180,'sine',.14,.05),90); }
  };
})();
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
let profileSyncTimer=null;
function syncProfileNow(){
  if(profileSyncTimer){ clearTimeout(profileSyncTimer); profileSyncTimer=null; }
  if(Backend.enabled && Backend.currentUser()){
    S.moodIdx = typeof moodIdx==='number'?moodIdx:0;
    Backend.saveProfile(S);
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
  {n:'Valorant', kind:'Tactical shooter', art:'valorant'},
  {n:'Minecraft', kind:'Sandbox', art:'minecraft'},
  {n:'CS2', kind:'Tactical shooter', art:'cs2'},
  {n:'Fortnite', kind:'Battle royale', art:'fortnite'},
  {n:'League of Legends', kind:'MOBA', art:'lol'},
  {n:'Rocket League', kind:'Car football', art:'rocket'},
  {n:'Apex Legends', kind:'Battle royale', art:'apex'},
  {n:'FIFA', kind:'Football', art:'fifa'},
  {n:'Destiny 2', kind:'Looter shooter', art:'destiny'}
];
/* Photographs that suggest each game's world, never publisher key art: that
   art is licensed to the publisher, and hot-linking it would leak viewers' IPs
   to a third party. Sources are in assets/photos/CREDITS.txt. */
const photo = n => `assets/photos/${n}.webp`;
const gameBy = n => GAMES.find(g=>g.n===n) || GAMES[0];

let LFG = [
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
  {id:'q1', name:'Take a seat in one squad', xp:40},
  {id:'q2', name:'Endorse a teammate after a session', xp:25},
  {id:'q3', name:'Complete a ready check', xp:25},
  {id:'q4', name:'Invite a duo who fits 90% or more', xp:20}
];
const ACH = [
  {id:'first', nm:'First link', ds:'Join PLAYRA'},
  {id:'clutch', nm:'First clutch', ds:'Get a whole squad to ready'},
  {id:'owl', nm:'Night owl', ds:'Play 10 sessions after 1 am'},
  {id:'squad', nm:'Squad leader', ds:'Register a squad for a tournament'},
  {id:'clean', nm:'No toxicity', ds:'Finish 50 clean sessions'},
  {id:'mentor', nm:'Mentor', ds:'Teach 10 beginners'},
  {id:'hundo', nm:'100 friends', ds:'Squad up with 100 players'},
  {id:'trophy', nm:'Tournament winner', ds:'Win a tournament'}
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
const hasBlockedWord = text => { const low=String(text).toLowerCase(); return BLOCKLIST.some(w=>low.includes(w)); };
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
  k<p.filled ? '<span class="seat"></span>' : '<button class="seat take" aria-label="Take this open seat" title="Take this seat"></button>').join('')}</div>`;
const openSeats = p => Math.max(0, p.slots-p.filled);
const plural = (n,w) => `${n} ${w}${n===1?'':'s'}`;
/* XP is server-authoritative whenever a backend is configured: the client
   asks award_xp() for the award and adopts whatever level/xp it hands back,
   rather than keeping its own running total (which anyone could edit in
   devtools). `key` makes an award one-shot — replays are no-ops server-side.
   Guest mode has no server to ask, so it keeps the original local maths. */
function levelUp(){ toast(`Level ${S.level}`, 'Your gamer card is updated'); Sfx.lvl(); }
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
    if(!row) return;              // rejected (cap, ban, replayed key) — stay quiet
    if(row.xp === S.xp && row.level === S.level) return;  // already awarded
    S.level = row.level; S.xp = row.xp; S.xpNeed = row.xp_need;
    toast(why, `+${n} XP`); Sfx.xp();
    if(S.level > before) levelUp();
    renderXP();
  });
}
function renderXP(){
  $('xpFill').style.transform = `scaleX(${Math.min(1, S.xp/S.xpNeed)})`;
  $('xpNow').textContent=S.xp; $('xpNeed').textContent=S.xpNeed;
  $('lvlNum').textContent=S.level; $('sideLvl').textContent=S.level; $('gcLvl').textContent=S.level;
}
function unlockAch(id, nm){
  if(S.achievements.has(id)) return;
  S.achievements.add(id);
  toast('Achievement unlocked', nm); renderAch();
  // achievements are server-owned too; saveProfile no longer carries them
  if(Backend.enabled && Backend.currentUser()) Backend.unlockAchievement(id);
  else saveState();
}

/* ================= NAV ================= */
const VIEW_NAMES = {dash:'Tonight', lfg:'Open seats', missions:'Missions', discover:'Find a duo', hubs:'Games', tours:'Tournaments', profile:'Gamer card'};
function go(v){
  document.querySelectorAll('.view').forEach(x=>x.classList.remove('on'));
  const view = $('view-'+v);
  // restart the entrance choreography even when re-entering the same view
  view.classList.remove('on'); void view.offsetWidth; view.classList.add('on');
  document.documentElement.dataset.view = v;
  document.querySelectorAll('.nav-btn').forEach(b=>{
    const on = b.dataset.view===v;
    b.classList.toggle('active', on);
    // aria-current is how assistive tech knows which view you are on;
    // the .active class alone conveys nothing to a screen reader
    if(on) b.setAttribute('aria-current','page'); else b.removeAttribute('aria-current');
  });
  Backend.track?.('view_changed', {view:v});
  $('crumbName').textContent = VIEW_NAMES[v];
  window.scrollTo({top:0, behavior:'instant'});
}
document.querySelectorAll('.nav-btn').forEach(b=>b.addEventListener('click',()=>go(b.dataset.view)));

/* ================= HOTKEYS =================
   1–7 jump between views, Esc closes the top overlay — standard game-UI
   muscle memory. Disabled while typing or during onboarding. */
const VIEW_KEYS=['dash','lfg','missions','discover','hubs','tours','profile'];
document.querySelectorAll('.nav-btn').forEach((b,i)=>{
  if(i<VIEW_KEYS.length) b.insertAdjacentHTML('beforeend', `<span class="kbd">${i+1}</span>`);
});
document.addEventListener('keydown', e=>{
  if(e.key==='Escape'){
    const open=[...document.querySelectorAll('.overlay.on')].pop();
    if(open && open.id!=='onboardOv') dismiss(open.id);
    return;
  }
  if(e.target.matches('input,textarea,select') || e.metaKey || e.ctrlKey || e.altKey) return;
  if(!$('app').classList.contains('on') || document.querySelector('.overlay.on')) return;
  if(/^[1-7]$/.test(e.key)) go(VIEW_KEYS[+e.key-1]);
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
  $('ldGoal').onchange = $('ldGame').onchange = renderLanding;
  GAMES.forEach(g=>$('ldGames').appendChild(gameTile(g, ()=>{
    $('ldGame').value = g.n; renderLanding();
    $('ldBoardTitle').scrollIntoView({block:'center'});
  })));
  renderLanding();
  Backend.track?.('landing_view', {});
}
function renderLanding(){
  if(!$('ldGoal').options.length) return;
  const goal=$('ldGoal').value, game=$('ldGame').value;
  const score = p => (p.game===game?2:0) + (p.goal===goal?1:0);
  const top = LFG.filter(p=>openSeats(p)).sort((a,b)=>score(b)-score(a) || a.expiresAt-b.expiresAt).slice(0,3);
  $('ldResults').innerHTML='';
  top.forEach(p=>$('ldResults').appendChild(postRow(p, seat=>{ pendingSeat=seat; startFromLanding(); })));
  const exact = top.filter(p=>(!game||p.game===game) && p.goal===goal).length;
  $('ldNote').textContent = !top.length ? 'No open seats right now. Post your goal and fill your own.'
    : (exact ? `${plural(exact,'squad')} with your exact goal, soonest first` : 'No exact match yet. These are the closest')
      + (top.some(p=>!p.id) ? ' (sample posts)' : '');
}
function startFromLanding(){
  if(!S.onboarded){
    S.goals=[$('ldGoal').value];
    if($('ldGame').value) S.games=[$('ldGame').value];
    saveState();
  }
  // with a backend configured, Discord is the only way in
  if($('enterBtn').style.display==='none') $('discordBtn').click(); else enterApp();
}
function gameTile(g, onclick){
  const n = LFG.filter(p=>p.game===g.n && openSeats(p)).length;
  const t = el(`<button class="game-tile" data-game="${g.n}"><img src="${photo(g.art)}" alt="" loading="lazy" width="900" height="600">
    <span><b>${g.n}</b><small>${n ? plural(n,'squad')+' with open seats' : g.kind}</small></span></button>`);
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
  if(await Backend.deleteMyAccount()){
    try{ localStorage.removeItem(STORAGE_KEY); }catch(e){}
    alert('Your account has been deleted.');
    location.reload();
  } else toast('Could not delete','Try again in a moment','err');
}

/* ================= SOCIAL GRAPH =================
   SQUADMATES gates the endorse button (the database enforces the same rule,
   this just avoids offering an action that would be rejected). BLOCKED
   filters people out of every feed. Both are refreshed on sign-in and
   whenever they change. */
let SQUADMATES = new Set();
let BLOCKED = new Set();
async function refreshSquadmates(){
  if(!(Backend.enabled && Backend.currentUser())) return;
  SQUADMATES = await Backend.fetchSquadmateIds();
  renderRecs();
}
async function refreshBlocks(){
  if(!(Backend.enabled && Backend.currentUser())) return;
  BLOCKED = await Backend.fetchBlocks();
  renderRecs(); renderLfg();
}
async function blockAndRefresh(id, name){
  if(!await Backend.blockUser(id)) return toast('Could not block','Try again in a moment','err');
  BLOCKED.add(id);
  toast(`${name} is blocked`, 'You will not see them on the board');
  REAL_PROFILES = REAL_PROFILES.filter(p=>p.id!==id);
  renderRecs(); renderLfg(); renderDeck();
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
    tags:[...(p.styles||[]).slice(0,2),...(p.langs||[]).slice(0,1)], id:p.id
  };
}

/* ================= RENDER: TONIGHT ================= */
const invited = new Set();
function renderRecs(){
  $('recGrid').innerHTML='';
  const real = REAL_PROFILES.filter(p=>!BLOCKED.has(p.id)).map(profileToSwipeCard);
  const list = (real.length ? real : SWIPES).slice().sort((a,b)=>b.compat-a.compat).slice(0,4);
  list.forEach(r=>{
    const why = r.bars.slice().sort((a,b)=>b[1]-a[1])[0];
    const sent = invited.has(r.id||r.n);
    const row = el(`<div class="row rec">
      ${av(r.avatar, r.n)}
      <div><div class="row-title">${esc(r.n)}</div>
        <div class="row-meta">${esc(r.game)}, ${esc(r.h)}</div>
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
}
function inviteRec(r){
  invited.add(r.id||r.n); renderRecs();
  addXP(XP_EVENTS.invite, `Invited ${r.n}`); if(r.compat>=90) completeQuest('q4');
}
function renderFriends(){
  // there is no friends table yet, so a signed-in account never sees sample friends
  $('friendPanel').style.display = isSignedIn() ? 'none' : '';
  $('friendList').innerHTML = FRIENDS.map(f=>`<div class="line">${av('',f.n)}<div><b>${f.n}</b><small>${f.s}</small></div></div>`).join('');
}
const CHECK = '<svg viewBox="0 0 24 24"><path d="M5 13l4 4L19 7"/></svg>';
function renderQuests(){
  $('questRow').innerHTML = QUESTS.map(q=>`<div class="line ${S.quests[q.id]?'done':''}" id="quest-${q.id}">
    <span class="box">${CHECK}</span><span>${q.name}</span><span class="end">${S.quests[q.id]?'Done':q.xp+' XP'}</span></div>`).join('');
  $('questCnt').textContent = `${QUESTS.filter(q=>S.quests[q.id]).length} of ${QUESTS.length}`;
}
/* The next hour, with every lobby placed at the minute it starts. */
let tlSel = null;
function renderTimeline(){
  const now = Date.now();
  const soon = LFG.filter(p=>openSeats(p) && p.expiresAt-now<=36e5).sort((a,b)=>a.expiresAt-b.expiresAt).slice(0,9);
  const seats = soon.reduce((n,p)=>n+openSeats(p),0);
  $('tonightSub').textContent = soon.length ? `${plural(seats,'open seat')} in ${plural(soon.length,'squad')} starting within the hour` : 'Nothing starts in the next hour yet';
  const had = document.activeElement?.closest?.('.tl-post')?.dataset.i;
  $('timeline').innerHTML='';
  if(!soon.includes(tlSel)) tlSel = soon[0]||null;
  soon.forEach((p,i)=>{
    const b = el(`<button class="tl-post" data-i="${i}" aria-pressed="${p===tlSel}" style="--p:${Math.max(0,(p.expiresAt-now)/36e3).toFixed(1)};top:${4+i%3*66}px">
      <span><b>${esc(p.game)}</b><small>${Math.max(1,Math.round((p.expiresAt-now)/6e4))} min, ${openSeats(p)} open</small></span></button>`);
    b.onclick=()=>{ tlSel=p; renderTimeline(); };
    $('timeline').appendChild(b);
  });
  if(had) $('timeline').children[had]?.focus();
  $('tlDetail').innerHTML='';
  if(tlSel) $('tlDetail').appendChild(postRow(tlSel));
  else $('tlDetail').appendChild(el('<div class="empty"><b>No lobbies yet</b>Post your goal and be the first on the board.</div>'));
}
setInterval(()=>{ if($('view-dash').classList.contains('on') && !document.hidden) renderTimeline(); }, 30000);
function completeQuest(id){
  if(S.quests[id]) return; S.quests[id]=true;
  const q=QUESTS.find(x=>x.id===id); renderQuests(); addXP(q.xp,`Goal done: ${q.name}`);
}
function renderTourMini(){
  const src = LIVE_TOURS.length ? LIVE_TOURS
            : (Backend.enabled && Backend.currentUser() ? [] : TOURS);
  $('tourMini').innerHTML = src.length ? src.slice(0,3).map(t=>`<button class="line" onclick="go('tours')">
    <span><b>${esc(t.name)}</b><small>${esc(t.game)}</small></span><span class="end">${esc(t.d)} ${esc(t.m)}</span></button>`).join('')
    : '<p class="muted">Nothing scheduled</p>';
}

/* ================= LFG ================= */
let lfgFilter='All';
function filterChips(box, items, sel, pick){
  $(box).innerHTML='';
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
  const meta = [p.game, ...p.tags, p.author?`by ${p.author}`:'', isSignedIn()&&!p.id?'sample post':''].filter(Boolean);
  const row = el(`<article class="row">
    <img class="thumb" src="${photo(gameBy(p.game).art)}" alt="" width="96" height="64">
    <div><div class="row-title">${esc(p.title)}</div><div class="row-meta">${esc(meta.join(', '))}</div></div>
    <div class="row-seats">${seatsHtml(p)}<span>${open?plural(open,'seat')+' open':'Full'}</span></div>
    <div class="row-act"><span class="cd" data-expires="${p.expiresAt||''}"></span>
      <button class="btn sm ghost take" ${open?'':'disabled'}>${open?'Take a seat':'Full'}</button></div></article>`);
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
    const e=el('<div class="empty"><b>No squad matches that</b>Post your goal and let them come to you.<br><button class="btn">Post your goal</button></div>');
    e.querySelector('.btn').onclick=openPost; $('lfgList').appendChild(e);
  }
  items.forEach(p=>$('lfgList').appendChild(postRow(p)));
  $('lfgBadge').textContent = LFG.length;
  renderTimeline(); renderLanding();
}
$('lfgSearch').oninput = $('lfgSort').onchange = ()=>renderLfg();
function updateLfgPost(post){
  const i = LFG.findIndex(x=>x.id && x.id===post.id);
  if(i<0) return;
  LFG[i] = Object.assign(LFG[i], post);
  renderLfg();
}
async function joinSquad(p){
  if(p.id && Backend.enabled && Backend.currentUser()){
    const updated = await Backend.joinLfgPost(p.id);
    if(updated) updateLfgPost(updated);
    else { toast('That seat just went','Pick another squad','err'); return; }
  } else {
    if(!openSeats(p)) return toast('That squad is full','Pick another one','err');
    p.filled++; renderLfg();
  }
  openRoom(p);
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
  return live.length ? live : (Backend.enabled && Backend.currentUser() ? live : MISSIONS);
}
let missionFilter='All';
function missionCard(m){
  const c=el(`<article class="panel mission-card">
    <div class="top"><span>${esc(m.game)}</span><span>Difficulty ${m.diff} of 5</span></div>
    <div class="m-goal">${esc(m.goal)}</div>
    <div class="m-desc">${esc(m.desc||'')}</div>
    <div class="foot"><span>Posted by ${esc(m.by||'a player')}</span><button class="btn sm ghost">Join mission</button></div></article>`);
  c.querySelector('.btn').onclick=()=>{
    if(m.id) Backend.acceptMission(m.id);
    addXP(XP_EVENTS.join, 'Joined a mission', m.id?`mission:${m.id}`:undefined);
    openRoom({game:m.game,title:m.goal,slots:4,filled:2});
  };
  return c;
}
function renderMissions(){
  const list = missionList();
  if(missionFilter!=='All' && !list.some(m=>m.game===missionFilter)) missionFilter='All';
  filterChips('missionFilters', list, missionFilter, c=>{missionFilter=c;renderMissions();});
  $('missionGrid').innerHTML='';
  if(!list.length) $('missionGrid').innerHTML = '<div class="empty" style="grid-column:1/-1"><b>No missions yet</b>Post the first one and let the right players find you.</div>';
  list.filter(m=>missionFilter==='All'||m.game===missionFilter).forEach(m=>$('missionGrid').appendChild(missionCard(m)));
}
function addMission(m){
  if(m.id){ if(seenMissionIds.has(m.id)) return; seenMissionIds.add(m.id); }
  LIVE_MISSIONS.unshift(m); renderMissions();
}
/* ---- mission composer ---- */
let missionGameSel = 'Valorant', missionDiffSel = 3;
function openMissionPost(){
  $('mpGame').innerHTML=''; $('mpDiff').innerHTML='';
  GAMES.slice(0,6).forEach(g=>{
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
                                                difficulty:missionDiffSel, authorName:S.name });
      if(res === 'rate_limited') return toast('Slow down','Wait a minute, then post again','err');
      if(res === 'blocked')      return toast('Blocked language','Keep it clean','err');
      if(!res)                   return toast('Could not post','Try again in a moment','err');
      addMission(res);
    } else {
      addMission({ game:missionGameSel, goal, desc, diff:missionDiffSel, by:S.name, rep:'—' });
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
function renderHubs(){
  $('hubGrid').innerHTML='';
  GAMES.forEach(g=>$('hubGrid').appendChild(gameTile(g, ()=>{
    selectHub(g); addXPOnce('hub_'+g.n, XP_EVENTS.hub, `Opened ${g.n}`);
  })));
  selectHub(gameBy(S.games[0]));
}
function selectHub(g){
  document.querySelectorAll('#hubGrid .game-tile').forEach(t=>t.setAttribute('aria-pressed', t.dataset.game===g.n));
  const posts=LFG.filter(p=>p.game===g.n), ms=missionList().filter(m=>m.game===g.n), ts=tourList().filter(t=>t.game===g.n);
  const d=$('hubDetail');
  d.innerHTML=`<div class="hub-top"><img src="${photo(g.art)}" alt=""><div><h2>${g.n}</h2>
    <p>${plural(posts.length,'squad')}, ${plural(ms.length,'mission')}, ${plural(ts.length,'tournament')}</p></div>
    <button class="btn">Post for ${g.n}</button></div><div class="rows"></div>`;
  d.querySelector('.btn').onclick=()=>{ postGameSel=g.n; openPost(); };
  const rows=d.querySelector('.rows');
  posts.forEach(p=>rows.appendChild(postRow(p)));
  ts.forEach(t=>rows.appendChild(tourRow(t)));
  ms.forEach(m=>rows.appendChild(missionCard(m)));
  if(!rows.children.length) rows.innerHTML=`<div class="empty"><b>Nobody is playing ${g.n} here yet</b>Post a goal and hold the first seat.</div>`;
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
  GAMES.slice(0,6).forEach(g=>{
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
    LIVE_TOURS = [...LIVE_TOURS, row].sort((a,b)=>(a.m+a.d).localeCompare(b.m+b.d));
    renderTours(); renderTourMini();
    $('tpName').value=''; $('tpNeed').value=''; $('tpPrize').value='';
    closeOv('tourOv');
    toast('Tournament published', name);
  } finally { btn.disabled = false; }
}
const tourList = () => LIVE_TOURS.length ? LIVE_TOURS : (isSignedIn() ? [] : TOURS);
const registered = new Set();
function tourRow(t){
  const key=t.id||t.name, on=registered.has(key);
  const c=el(`<article class="row">
    <div class="tour-date"><b>${esc(t.d)}</b><span>${esc(t.m)}</span></div>
    <div><div class="row-title">${esc(t.name)}</div><div class="row-meta">${esc(t.game)}. ${esc(t.need)}</div></div>
    <div class="row-seats"><span class="prize">${esc(t.prize)}</span><span>Prize pool</span></div>
    <div class="row-act"><button class="btn sm ghost" ${on?'disabled':''}>${on?'Registered':'Register'}</button></div></article>`);
  c.querySelector('.btn').onclick=async e=>{
    e.target.disabled=true;
    if(t.id && !await Backend.registerTournament(t.id)){
      e.target.disabled=false; return toast('Could not register','Try again in a moment','err');
    }
    registered.add(key); e.target.textContent='Registered';
    Backend.track?.('tournament_registered', {game:t.game});
    addXP(XP_EVENTS.register, `Registered for ${t.name}`, t.id?`tour:${t.id}`:'tour_'+t.name);
    unlockAch('squad','Squad leader');
  };
  return c;
}
function renderTours(){
  $('tourList').innerHTML='';
  const list = tourList();
  if(!list.length) $('tourList').innerHTML = '<div class="empty"><b>No tournaments scheduled</b>New events show up here when an organiser publishes them.</div>';
  list.forEach(t=>$('tourList').appendChild(tourRow(t)));
}

/* ================= PROFILE ================= */
const barHtml = (label,v,n) => `<div class="bar" style="--v:${v}%"><span>${esc(label)}</span><i></i><em>${n}</em></div>`;
function renderProfile(){
  $('gcName').textContent=S.name; $('sideName').textContent=S.name;
  $('gcHandle').innerHTML=`@${esc(S.name.toLowerCase().replace(/\s/g,''))}, level <span id="gcLvl">${S.level}</span>`;
  ['sideAv','gcAv'].forEach(id=>$(id).innerHTML=avInner(S.avatar,S.name));
  $('gcTags').innerHTML = [['Games',S.games],['Plays',S.styles],['Speaks',S.langs],['Wants to',S.goals]]
    .map(([k,v])=>`<div><dt>${k}</dt><dd>${esc((v||[]).join(', ')||'Not set')}</dd></div>`).join('');
  $('sampleNote').style.display = isSignedIn() ? 'none' : '';
  $('endorseList').innerHTML = isSignedIn()
    ? '<div class="empty"><b>No endorsements yet</b>They appear after squadmates endorse you.</div>'
    : '<div class="empty"><b>No endorsements yet</b>Play a session, then your squadmates can vouch for you.</div>';
  renderAch();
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
let DECK = SWIPES;
function renderDeck(){
  const d=$('deck'); d.innerHTML='';
  const rest = DECK.slice(deckIdx, deckIdx+3);
  $('btnUndo').disabled = !deckIdx;
  $('btnSkip').disabled = $('btnInvite').disabled = !rest.length;
  if(!rest.length){ d.appendChild(el('<div class="empty"><b>That is everyone for now</b>Go through them again, or check back later.<br><button class="btn" onclick="deckIdx=0;renderDeck()">Start over</button></div>')); return; }
  rest.reverse().forEach((p,i)=>{
    const pos = rest.length-1-i; // 0 = top
    const card=el(`<div class="swipe-card ${pos===1?'behind':pos===2?'behind2':''}" ${pos?'aria-hidden="true"':''}>
      <div class="stamp invite">Invite</div><div class="stamp skip">Skip</div>
      <img src="${photo(gameBy(p.game).art)}" alt="" draggable="false">
      <div class="sc-in">
        <div class="sc-head"><div><b>${esc(p.n)}</b><span>${esc(p.game)}, ${esc(p.h)}</span></div><div class="pct">${p.compat}% fit</div></div>
        <div>${p.bars.map(b=>barHtml(b[0],b[1],b[1])).join('')}</div>
        <div class="sc-tags">${esc(p.tags.join(', '))}</div></div></div>`);
    d.appendChild(card);
    if(pos===0) bindDrag(card,p);
  });
}
function bindDrag(card,p){
  let sx=0, dx=0, dragging=false;
  const start=e=>{dragging=true;sx=(e.touches?e.touches[0]:e).clientX;card.style.transition='none';};
  const move=e=>{ if(!dragging)return; dx=((e.touches?e.touches[0]:e).clientX)-sx;
    card.style.transform=`translateX(${dx}px) rotate(${dx*.05}deg)`;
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
  card.style.transform=`translateX(${dir*560}px) rotate(${dir*22}deg)`; card.style.opacity=0;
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
   Live posts (backend + signed in) get a real realtime room: presence
   shows who's actually here, READY re-tracks your state to everyone,
   and Discord handles are revealed only once the whole squad is ready —
   that's the handoff. Demo posts keep the simulated flow. */
let roomPost=null, roomTimer=null, roomIsLive=false, roomLocked=false;
function memberCard(m, isSelf){
  const card = el(`<div class="rm ${m.ready?'ready':''}">${av(m.avatar, m.name)}
    <div class="rm-n"></div><div class="rm-s">${m.ready?'Ready':'Not ready'}</div>
    <button class="rm-d" style="display:none"></button>
    <button class="rm-report" style="display:none">Report</button></div>`);
  card.querySelector('.rm-n').textContent = (m.name||'Player') + (isSelf?' (you)':'');
  if(!isSelf && !String(m.key||'').startsWith('guest-')){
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
    if(allReady && m.discord){
      const d = card.querySelector('.rm-d');
      d.style.display=''; d.textContent='@'+m.discord;
      d.title='Click to copy';
      d.onclick=()=>{ navigator.clipboard?.writeText(m.discord).then(()=>toast('Copied','@'+m.discord)); };
    }
    wrap.appendChild(card);
  });
  if(members.length<2) wrap.appendChild(el(`<div class="rm waiting"><div class="rm-n">Open seat</div><div class="rm-s">Waiting for a player</div></div>`));
  if(allReady && !roomLocked){
    roomLocked = true; Sfx.launch();
    toast('Everyone is ready','Discord handles are unlocked, add each other');
    unlockAch('clutch','First Clutch');
  }
}
function openRoom(p){
  roomIsLive = !!(p.id && Backend.enabled && Backend.currentUser());
  roomLocked = false; roomPost = p;
  $('roomTitle').textContent=p.title;
  $('roomSub').textContent = roomIsLive
    ? `${p.game}. Once everyone is ready, Discord handles unlock so you can connect.`
    : `${p.game}. This is a sample room, the other players ready up on their own.`;
  $('readyBtn').disabled=false; $('readyBtn').textContent="I'm ready";
  openOv('roomOv'); Backend.track?.('squad_joined', {game:p.game, live:roomIsLive});
  addXP(XP_EVENTS.join,'Took a seat'); completeQuest('q1');
  if(roomIsLive){
    $('roomMembers').innerHTML='<div class="rm waiting"><div class="rm-n">Connecting</div></div>';
    Backend.joinRoom(p.id, {name:S.name, avatar:S.avatar, discord:S.discord||''}, renderRoomMembers);
    // Durable record of who actually squadded together. Realtime presence is
    // ephemeral — this row is what later lets these two endorse each other.
    Backend.joinSquadSession(p.id, S.name).then(()=>refreshSquadmates());
  } else {
    const names=['Vex','Nyx','Draco', S.name];
    $('roomMembers').innerHTML = names.map((n,i)=>`<div class="rm ${i<2?'ready':''}" id="rm-${i}">
      ${av(i===3?S.avatar:'', n)}<div class="rm-n">${esc(n)}${i===3?' (you)':''}</div><div class="rm-s">${i<2?'Ready':'Not ready'}</div></div>`).join('');
  }
  // count to the lobby's real start; missions have none, so they get five minutes
  let s = p.expiresAt ? Math.round((p.expiresAt-Date.now())/1000) : 300; clearInterval(roomTimer);
  $('roomCd').textContent=`${String(Math.floor(s/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`;
  roomTimer=setInterval(()=>{ s=Math.max(0,s-1);
    $('roomCd').textContent=`${String(Math.floor(s/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`;
    if(!s) clearInterval(roomTimer); },1000);
}
$('readyBtn').onclick=()=>{
  $('readyBtn').disabled=true; $('readyBtn').textContent='Ready'; Sfx.ready();
  completeQuest('q3');
  if(roomIsLive){ Backend.setRoomReady(); return; }
  const ready = id => { const m=$(id); m.classList.add('ready'); m.querySelector('.rm-s').textContent='Ready'; Sfx.ready(); };
  const mine = roomPost;
  ready('rm-3');
  setTimeout(()=>{ if(roomPost===mine) ready('rm-2'); },900);
  setTimeout(()=>{ if(roomPost!==mine) return;   // left before the squad locked
    roomLocked=true; Sfx.launch(); toast('Everyone is ready','See you in the lobby'); unlockAch('clutch','First clutch'); closeRoom(); },2100);
};
function closeRoom(){
  clearInterval(roomTimer);
  // sample posts: leaving before lock gives the seat back
  if(roomPost && !roomIsLive && !roomLocked && LFG.includes(roomPost)){ roomPost.filled--; renderLfg(); }
  roomPost=null;
  Backend.leaveRoom && Backend.leaveRoom(); closeOv('roomOv'); }

/* ================= POST MODAL ================= */
let postGameSel='Valorant', postExpSel='15 min';
function openPost(){
  $('postGame').innerHTML=''; $('postExp').innerHTML='';
  GAMES.slice(0,6).forEach(g=>{
    const c=el(`<button class="chip ${g.n===postGameSel?'sel':''}">${g.n}</button>`);
    c.onclick=()=>{postGameSel=g.n;openPost();}; $('postGame').appendChild(c);
  });
  ['15 min','30 min','1 hr','3 hr'].forEach(x=>{
    const c=el(`<button class="chip ${x===postExpSel?'sel':''}">${x}</button>`);
    c.onclick=()=>{postExpSel=x;openPost();}; $('postExp').appendChild(c);
  });
  openOv('postOv');
}
const seenLfgIds = new Set();
function addLfgPost(post){
  if(post.id){ if(seenLfgIds.has(post.id)) return; seenLfgIds.add(post.id); }
  LFG.unshift(post);
  renderLfgFilters(); renderLfg();
}
let postSending=false;
$('postSend').onclick=async ()=>{
  if(postSending) return;
  const goal=$('postGoal').value.trim();
  if(!goal){ toast('Add your goal','Say what you want to get done','err'); return; }
  if(hasBlockedWord(goal)){ toast('Post blocked','Reword the goal and try again','err'); return; }
  const mins = {'15 min':15,'30 min':30,'1 hr':60,'3 hr':180}[postExpSel];
  $('postGoal').value=''; closeOv('postOv'); go('lfg');
  if(Backend.enabled && Backend.currentUser()){
    postSending=true; $('postSend').disabled=true;
    const saved = await Backend.insertLfgPost({game:postGameSel,title:goal,tags:['Mic required'],slots:5,filled:1,mins,authorName:S.name});
    postSending=false; $('postSend').disabled=false;
    if(saved==='rate_limited'){ toast('Slow down','Too many posts, wait a minute and try again','err'); return; }
    if(saved==='blocked'){ toast('Post blocked','The server rejected this title','err'); return; }
    if(saved){ addLfgPost(saved); addXP(XP_EVENTS.post,'Posted a goal'); return; }
    toast('Could not post','Could not reach the server, posted locally instead','err');
  }
  addLfgPost({game:postGameSel,title:goal,tags:['Posted by you','Mic required'],slots:5,filled:1,mins,expiresAt:Date.now()+mins*60000});
  Backend.track?.('lfg_posted', {game:postGameSel, window:postExpSel});
  addXP(XP_EVENTS.post,'Posted a goal');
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
const dismiss = id => id==='roomOv' ? closeRoom() : closeOv(id);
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
function onboardOpen(edit=false){
  OB.step=1; obShow();
  $('obName').value = edit? S.name : '';
  $('obDiscord').value = S.discord || '';
  $('obDiscord').readOnly = S.discordVerified;
  $('obDiscord').classList.toggle('verified', S.discordVerified);
  $('obDiscordNote').textContent = S.discordVerified
    ? '(verified by your Discord sign-in)'
    : '(your squad sees it once everyone is ready)';
  $('avPick').innerHTML='';
  OB.avatars.forEach(a=>{
    const d=el(`<button class="av ${a===S.avatar?'sel':''}" aria-label="${AVATARS[a][1]}" aria-pressed="${a===S.avatar}">${avInner(a)}</button>`);
    d.onclick=()=>{S.avatar=a; $('avPick').querySelectorAll('.av').forEach(x=>{x.classList.toggle('sel',x===d);x.setAttribute('aria-pressed',x===d);});};
    $('avPick').appendChild(d);
  });
  // age assurance: a self-declared bracket, mirrored by a server-side trigger
  // that refuses under_13 outright, so deleting this UI does not get you in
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
  $('obBack').style.visibility = OB.step>1?'visible':'hidden';
  $('obNext').textContent = OB.step===3?'Save gamer card':'Continue';
}
$('obBack').onclick=()=>{ OB.step--; obShow(); };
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
  if(OB.step<3){ OB.step++; obShow(); return; }
  S.onboarded = true;
  Backend.track?.('onboard_completed', {games:S.games.length, goals:S.goals.length});
  closeOv('onboardOv'); renderProfile(); renderRecs();
  toast('Gamer card saved', `You are on the board as ${S.name}`);
  renderHubs(); renderDeck();
  unlockAch('first','First Link');
  saveState(); syncProfileNow();
  takePendingSeat();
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
$('soundBtn').onclick=()=>{ const on=Sfx.toggle(); $('soundBtn').classList.toggle('muted',!on); $('soundBtn').setAttribute('aria-pressed',on);
  $('soundBtn').title = on?'Sound on':'Sound off'; };

/* ================= ENTER ================= */
function takePendingSeat(){ const p=pendingSeat; pendingSeat=null; if(p) joinSquad(p); }
function enterApp(){
  $('landing').classList.add('gone');
  $('app').classList.add('on');
  window.scrollTo(0,0);
  if(S.onboarded) takePendingSeat(); else onboardOpen(false);
}
$('enterBtn').onclick=startFromLanding;

/* ================= AUTH / BACKEND ================= */
$('discordBtn').onclick=()=>{ Backend.track?.('signin_started',{}); Backend.signInWithDiscord(); };
async function doSignOut(){
  await Backend.signOut();
  try{ localStorage.removeItem(STORAGE_KEY); }catch(e){}
  location.reload();
}
$('signOutBtn').onclick=doSignOut;
$('topSignOutBtn').onclick=doSignOut;
function extractDiscordHandle(user){
  const m = user?.user_metadata || {};
  const handle = m.custom_claims?.global_name || m.full_name || m.preferred_username || m.name || m.user_name;
  return handle ? String(handle).trim().replace(/^@/,'').slice(0,37) : '';
}
function applyProfileRow(row){
  S.name=row.name; S.avatar=row.avatar; S.games=row.games||[]; S.langs=row.langs||[];
  S.styles=row.styles||[]; S.goals=row.goals||[]; S.level=row.level; S.xp=row.xp; S.xpNeed=row.xp_need;
  S.quests=row.quests||{}; S.achievements=new Set(row.achievements&&row.achievements.length?row.achievements:['first']);
  S.onboarded=!!row.onboarded; S.discord=row.discord_handle||''; moodIdx = row.mood_idx||0;
  S.ageBracket=row.age_bracket||''; S.termsVersion=row.terms_version||'';
}

/* ================= INIT ================= */
async function initApp(){
  loadState();

  if(Backend.enabled){
    await Backend.init();
    const user = Backend.currentUser();
    if(user){
      const row = await Backend.loadProfile(user.id);
      if(row) applyProfileRow(row);
      else S.name = user.user_metadata?.full_name || user.user_metadata?.name || S.name;
      // Always trust the live OAuth identity over anything stored — self-typed
      // handles (or stale ones from before this was verified) get overwritten
      // on every sign-in, so the reveal in squad rooms is never a lie.
      const verified = extractDiscordHandle(user);
      if(verified){ S.discord = verified; S.discordVerified = true; }
      $('signOutBtn').style.display='inline-block';
      $('topSignOutBtn').style.display='inline-flex';
      $('enterBtn').style.display='inline-flex';
      $('dataRights').style.display='block';
      if(row && row.is_admin){
        $('modBtn').style.display='inline-flex';
        $('metricsBtn').style.display='inline-flex';
        $('newTourBtn').style.display='inline-flex';
      }
      // social graph + real content, all in parallel — none of these block
      // each other and every one fails soft to an empty list
      refreshBlocks(); refreshSquadmates();
      Backend.fetchMissions().then(ms=>{
        ms.forEach(m=>seenMissionIds.add(m.id));
        LIVE_MISSIONS = ms; renderMissions();
      });
      Backend.subscribeMissions(addMission);
      Backend.fetchTournaments().then(ts=>{ LIVE_TOURS = ts; renderTours(); renderTourMini(); });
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
      $('topSignOutBtn').style.display = signedIn ? 'inline-flex' : 'none';
      $('discordBtn').style.display = signedIn ? 'none' : 'inline-flex';
      $('enterBtn').style.display = signedIn ? 'inline-flex' : 'none';
    });
    Backend.fetchLfgPosts().then(posts=>{ posts.reverse().forEach(addLfgPost); });
    Backend.subscribeLfg(post=>{
      addLfgPost(post);
      if(post.author && post.author!==S.name) toast(`New ${post.game} squad`, post.title);
    }, updateLfgPost);
    Backend.joinPresence(S.name, count=>{
      $('presenceBadge').style.display='inline-flex';
      $('presenceCount').textContent = count;
    });
    Backend.fetchProfiles(user ? user.id : null).then(profiles=>{
      REAL_PROFILES = profiles;
      DECK = profiles.length ? profiles.map(profileToSwipeCard) : SWIPES;
      deckIdx = 0;
      renderRecs(); renderDeck();
    });
  }

  renderXP(); renderRecs(); renderFriends(); renderQuests(); renderTourMini();
  renderLfgFilters(); renderLfg(); renderMissions(); renderHubs(); renderTours(); renderProfile(); renderDeck(); setupLanding();
  $('moodTxt').textContent=MOODS[moodIdx];
}
initApp();

if('serviceWorker' in navigator){
  window.addEventListener('load', ()=>{ navigator.serviceWorker.register('sw.js').catch(()=>{}); });
}
