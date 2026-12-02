import { StrictMode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { TailModeView, TailFinalView } from './tail-mode-view.tsx';
import { ConnectionStatus, FinalPodium, GameHelp, GameModePicker, ModePreview, RulesCard, Scoreboard } from './game-ui.tsx';
import { CATEGORY_PREFIX_HINTS } from './category-hints.ts';
import { GAME_MODE_CONTENT, GAME_MODES, roomRuleSummary } from './game-content.ts';
import { GameTutorial } from './game-tutorial.tsx';
import { HomeScreen } from './home-screen.tsx';
import { useHomeViewport } from './home-viewport.ts';
import { PartyModeView, PartyRoundReview } from './party-mode-view.tsx';
import type { Game, GameSettings, Player, PublicRoom } from './game-types.ts';
import { checkPartyAnswer } from '../amplify/functions/game/party-modes.ts';
import { createRoot } from 'react-dom/client';
import { Amplify } from 'aws-amplify';
import { generateClient } from 'aws-amplify/data';
import './style.css';
import './tail-mode.css';
import './home-screen.css';
import { GameAudio, readAudioMuted, writeAudioMuted, type AudioScene } from './audio.ts';
import { validRoundAnswer,normalizeAnswer,tailWordStatus } from '../amplify/functions/game/logic.ts';
import {checkAnswerFeedback,type AnswerFeedback} from './answer-feedback.ts';
import {nicknameValidationMessage} from '../amplify/functions/game/moderation.ts';
import { letterCaption } from './letters.ts';
import { synonymExamplesForRound } from './word-insights.ts';
import { encodeGamePayload } from './rooms';
import {createRoomSettingsSaver,type RoomSettingsSaver,type RoomSettingSaveStatus} from './room-settings-saver.ts';
import {
  CURRENT_BUILD_ID,BUILD_CHECK_INTERVAL_MS,LAST_UPDATE_KEY,
  parseDeployedBuild,isNewerBuild,safeToAutoUpdate,buildRefreshUrl,
  requestedBuild,shouldAutoRefresh,successfulRefreshUrl
} from './auto-update.ts';

const LABELS: Record<string,string> = {
  animal:'สัตว์', sport:'กีฬา', job:'อาชีพ', verb:'คำกริยา', fruit:'ผลไม้',
  vegetable:'ผัก', food:'อาหาร', drink:'เครื่องดื่ม', province:'จังหวัด/รัฐทั่วโลก', country:'ประเทศ',
  city:'เมือง', music:'เครื่องดนตรี', body:'อวัยวะ', clothing:'เครื่องแต่งกาย',
  vehicle:'ยานพาหนะ', device:'เครื่องใช้ไฟฟ้า', school:'ของใช้ในโรงเรียน', plant:'พืช',
  flower:'ดอกไม้', tree:'ต้นไม้', object:'สิ่งของ', color:'สี', cartoon:'ตัวการ์ตูน',
  film:'ภาพยนตร์', person:'ชื่อคน', adjective:'คำคุณศัพท์', science:'วิทยาศาสตร์',
  technology:'เทคโนโลยี', place:'สถานที่', festival:'เทศกาล', toy:'ของเล่น', fish:'ปลา',
  insect:'แมลง', bird:'นก', dessert:'ขนม', nature:'ธรรมชาติ', furniture:'เฟอร์นิเจอร์',
  material:'วัสดุ', health:'สุขภาพ', tool:'เครื่องมือ', fiction:'ตัวละครในนิยาย', transport:'การเดินทาง'
};
const SYMBOLS: Record<string,string> = {
  animal:'🐾', sport:'🏆', job:'💼', verb:'✎', fruit:'🍋', vegetable:'🥬', food:'🥣', drink:'🥤',
  province:'📍', country:'🌎', city:'🏙', music:'♫', body:'♥', clothing:'👕', vehicle:'🚘',
  device:'⚡', school:'✏', plant:'🌿', flower:'✿', tree:'🌳', object:'◈', color:'🎨', cartoon:'✦',
  film:'▣', person:'♟', adjective:'✳', science:'⚗', technology:'⌘', place:'⌂',
  festival:'🎏', toy:'✦', fish:'🐟', insect:'🐝', bird:'🕊', dessert:'🍩', nature:'☘',
  furniture:'▤', material:'⬡', health:'✚', tool:'⚒', fiction:'📖', transport:'➤'
};
const DEFAULT_SETTINGS:GameSettings={rounds:3,categories:5,seconds:45,mode:'bingo'};
const MODE_DEFAULT_SECONDS:Record<NonNullable<GameSettings['mode']>,number>={
  letter:40,category:40,tail:30,bingo:45,forbidden:30,detective:20,matching:20,challenge:40
};
function modeLabel(mode?:GameSettings['mode']){return GAME_MODE_CONTENT[mode || 'letter']?.label || 'พยัญชนะ';}
const TIME_OPTIONS=[20,30,40,45,50,60,75,90,120];
type SettingKey=keyof GameSettings;
const SETTINGS_CHOICES:{field:SettingKey;label:string;unit:string;options:number[]}[]=[
  {field:'rounds',label:'จำนวนรอบ',unit:'รอบ',options:Array.from({length:10},(_,i)=>i+1)},
  {field:'categories',label:'หมวดต่อรอบ',unit:'หมวด',options:Array.from({length:6},(_,i)=>i+3)},
  {field:'seconds',label:'เวลาตอบ',unit:'วินาที',options:TIME_OPTIONS}
];
function settingsEqual(a:GameSettings,b:GameSettings){
  return a.rounds===b.rounds && a.categories===b.categories && a.seconds===b.seconds && (a.mode||'letter')===(b.mode||'letter');
}
type Api = any;
function unpack(value:unknown):any {
  if(typeof value === 'string') { try { return JSON.parse(value); } catch { return value; } }
  return value;
}
/** Ignore public-directory polls whose visible content has not changed. */
function sameRoomListings(before:readonly PublicRoom[],after:readonly PublicRoom[]):boolean {
  return before.length===after.length && before.every((room,i)=>{
    const next=after[i];
    return room.roomId===next.roomId && room.hostName===next.hostName &&
      room.playerCount===next.playerCount && room.createdAt===next.createdAt &&
      room.settings.rounds===next.settings.rounds &&
      room.settings.categories===next.settings.categories &&
      room.settings.seconds===next.settings.seconds &&
      room.settings.mode===next.settings.mode;
  });
}
function remainingForAutosave(game:Game,now:number){
  return Math.max(0,Math.ceil((game.deadline-now)/1000));
}
function secondsUntil(when:number, now:number){return Math.max(0,Math.ceil((when-now)/1000));}
function timeLabel(s:number){return `${Math.floor(s/60).toString().padStart(2,'0')}:${(s%60).toString().padStart(2,'0')}`;}
function SoundIcon({muted}:{muted:boolean}){return <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4V5Z"/>{muted?<path d="m16 9 5 6m0-6-5 6"/>:<><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/></>}</svg>}
function SynonymLearn({letter,categories}:{letter:string;categories:readonly string[]}) {
  const examples=synonymExamplesForRound(letter,categories);
  if(!examples.length)return null;
  return <section className="synonym-learn" aria-label="คำไวพจน์น่ารู้">
    <h3>คำไวพจน์น่ารู้</h3>
    <p>ตัวอย่างคำที่ตอบได้ในหมวดและพยัญชนะของรอบนี้ แต่ละคำสะกดต่างกันนับคะแนนแยกกัน</p>
    <ul>{examples.map(example=><li key={example.category+':'+example.word}>
      <strong>{example.word}</strong> <span>({LABELS[example.category]})</span>
      <span>หมายถึง {example.meaning} · คำที่มีความหมายใกล้กัน: {example.related.join(' · ')}</span>
    </li>)}</ul>
  </section>;
}

function App(){
  const [client,setClient] = useState<Api|null>(null);
  const [status,setStatus] = useState<'loading'|'ready'|'error'>('loading');
  const [error,setError] = useState('');
  const [name,setName] = useState(()=>localStorage.getItem('khamwai-name')||'');
  const [mode,setMode]=useState<'create'|'join'>('join');
  const [rooms,setRooms]=useState<PublicRoom[]>([]);
  const [roomsLoading,setRoomsLoading]=useState(true);
  const [roomsError,setRoomsError]=useState('');
  const [draftSettings,setDraftSettings]=useState<GameSettings>({...DEFAULT_SETTINGS});
  const draftSettingsRef=useRef<GameSettings>({...DEFAULT_SETTINGS});
  const roomSettingsSaverRef=useRef<{roomId:string;saver:RoomSettingsSaver<GameSettings>}|null>(null);
  const [roomSettingsStatus,setRoomSettingsStatus]=useState<RoomSettingSaveStatus>('idle');
  const [game,setGame] = useState<Game|null>(null);
  const [pendingBuild,setPendingBuild]=useState<string|null>(null);
  const pendingBuildRef=useRef<string|null>(null);
  const navigatingToBuildRef=useRef(false);
  const [updateStatus,setUpdateStatus]=useState<'idle'|'navigating'|'retry'|'blocked'|'error'|'updated'>('idle');
  const updateNavigationTimerRef=useRef<number|null>(null);
  const updateRetryRef=useRef(0);
  const attemptedBuildRef=useRef<string|null>(null);
  const leavingRef=useRef(false);
  const [me,setMe] = useState('');
  const [answers,setAnswers] = useState<Record<string,string>>({});
  const [tailTyped,setTailTyped]=useState('');
  const [tailFeedback,setTailFeedback]=useState('');
  const [tailSending,setTailSending]=useState(false);
  const tailSendRef=useRef(false);
  const tailTurnKeyRef=useRef('');
  const [draftStatus,setDraftStatus] = useState<'idle'|'saving'|'saved'|'error'>('idle');
  const [working,setWorking] = useState(false);
  const [now,setNow] = useState(Date.now());
  const [help,setHelp] = useState(false);
  const [exitConfirm,setExitConfirm] = useState(false);
  const [choicePopup,setChoicePopup] = useState<SettingKey|null>(null);
  const [homePanel,setHomePanel] = useState<'mode'|'rules'|null>(null);
  const homeViewport=useHomeViewport(!game);
  useLayoutEffect(()=>{
    if(!game?.roomId)return;
    // A saved-room rejoin can finish while a home chooser is open.
    // Dismiss that chooser before the room becomes interactive.
    setHomePanel(null);setChoicePopup(null);setHelp(false);
  },[game?.roomId]);
  const [audioMuted,setAudioMuted] = useState(readAudioMuted);
  const [audioNotice,setAudioNotice] = useState<{message:string;sequence:number}|null>(null);
  const audioNoticeSequenceRef=useRef(0);
  const audioRef = useRef<GameAudio|null>(null);
  const audioStateRef = useRef<{roomId:string;round:number;phase:AudioScene;remaining:number}|null>(null);
  const dialogRef = useRef<HTMLElement|null>(null);
  const openerRef = useRef<HTMLElement|null>(null);
  const current = useRef<Game|null>(null);
  const appClient = useRef<Api|null>(null);
  const roomRef = useRef('');
  const meRef = useRef('');
  const workingRef = useRef(false);
  const roundRef = useRef(0);
  const firstAnswerRef = useRef<HTMLElement|null>(null);
  const challengeBannerRef = useRef<HTMLDivElement|null>(null);
  const lastScrolledRoundRef = useRef('');
  const latestGameSyncRef=useRef(Date.now());
  const serverClockOffsetRef=useRef(0);
  const refreshGameRef=useRef<()=>void>(()=>{});
  const lastDeadlineProbeRef=useRef('');
  const roundScrollHoldRef=useRef<{key:string;restore:()=>void}|null>(null);
  const roundScrollAnimationRef=useRef<{key:string;cancel:()=>void}|null>(null);
  const answersRef = useRef<Record<string,string>>({});
  const draftVersionRef=useRef(0);
  const savedVersionRef=useRef(0);
  const draftTimerRef=useRef<ReturnType<typeof setTimeout>|null>(null);
  const draftInFlightRef=useRef(false);
  useEffect(()=>()=>{if(draftTimerRef.current)clearTimeout(draftTimerRef.current);},[]);
  // Only remove the cache-bypass URL after the intended build actually boots.
  // If a CDN returned the old bundle, keep the target so we can show a retry
  // rather than entering an automatic reload loop.
  useEffect(()=>{
    const href=window.location.href;
    const target=requestedBuild(href);
    if(!target||!CURRENT_BUILD_ID)return;
    const clean=successfulRefreshUrl(href,CURRENT_BUILD_ID);
    if(clean){
      window.history.replaceState(window.history.state,'',clean);
      setUpdateStatus('updated');
      return;
    }
    pendingBuildRef.current=target;
    setPendingBuild(target);
    setUpdateStatus('retry');
  },[]);
  useEffect(()=>{
    if(updateStatus!=='updated')return;
    const timer=window.setTimeout(()=>setUpdateStatus('idle'),3600);
    return()=>window.clearTimeout(timer);
  },[updateStatus]);
  useEffect(()=>()=>{if(updateNavigationTimerRef.current!==null)window.clearTimeout(updateNavigationTimerRef.current);},[]);
  const applyGameUpdate=useCallback((build:string,manual=false)=>{
    if(!isNewerBuild(CURRENT_BUILD_ID,build))return false;
    if(navigatingToBuildRef.current)return false;
    let savedRoom:string|null=null;
    try{savedRoom=localStorage.getItem('khamwai-active-room');}catch{/* Use in-memory room state if storage is unavailable. */}
    if(document.hidden||!safeToAutoUpdate(roomRef.current,savedRoom,
        workingRef.current||leavingRef.current||draftInFlightRef.current)){
      setUpdateStatus('blocked');
      return false;
    }
    let previousAttempt=attemptedBuildRef.current;
    try{previousAttempt=sessionStorage.getItem(LAST_UPDATE_KEY)||previousAttempt;}catch{/* The URL and in-memory guard still work. */}
    if(!manual&&!shouldAutoRefresh(window.location.href,previousAttempt,build)){
      setUpdateStatus('retry');
      return false;
    }
    attemptedBuildRef.current=build;
    try{sessionStorage.setItem(LAST_UPDATE_KEY,build);}catch{/* Safari private mode may block storage. */}
    navigatingToBuildRef.current=true;
    setUpdateStatus('navigating');
    // Manual retries use a fresh cache key, including after a failed auto attempt.
    const nonce=manual?Date.now().toString(36)+'-'+(++updateRetryRef.current):undefined;
    if(updateNavigationTimerRef.current!==null)window.clearTimeout(updateNavigationTimerRef.current);
    updateNavigationTimerRef.current=window.setTimeout(()=>{
      navigatingToBuildRef.current=false;
      updateNavigationTimerRef.current=null;
      setUpdateStatus('retry');
    },8000);
    try{
      window.location.replace(buildRefreshUrl(window.location.href,build,nonce));
      return true;
    }catch{
      if(updateNavigationTimerRef.current!==null)window.clearTimeout(updateNavigationTimerRef.current);
      updateNavigationTimerRef.current=null;
      navigatingToBuildRef.current=false;
      setUpdateStatus('error');
      return false;
    }
  },[]);
  // Check the static manifest directly, not the multiplayer game state.
  // Resume immediately after a backgrounded mobile tab is brought forward.
  useEffect(()=>{
    if(!CURRENT_BUILD_ID)return;
    let disposed=false,inFlight=false;
    const check=async()=>{
      if(disposed||inFlight||document.hidden||navigatingToBuildRef.current)return;
      inFlight=true;
      try{
        const response=await fetch('/version.json?checked='+Date.now(),{cache:'no-store'});
        if(!response.ok)return;
        const deployed=parseDeployedBuild(await response.json());
        if(!disposed&&isNewerBuild(CURRENT_BUILD_ID,deployed)){
          pendingBuildRef.current=deployed;
          setPendingBuild(deployed);
          applyGameUpdate(deployed!);
        }else if(!disposed&&deployed===CURRENT_BUILD_ID&&pendingBuildRef.current&&
                 !requestedBuild(window.location.href)){
          pendingBuildRef.current=null;
          setPendingBuild(null);
          setUpdateStatus('idle');
        }
      }catch{/* Offline clients retain the running game and retry later. */}
      finally{inFlight=false;}
    };
    void check();
    const interval=window.setInterval(()=>void check(),BUILD_CHECK_INTERVAL_MS);
    const onResume=()=>{if(!document.hidden)void check();};
    document.addEventListener('visibilitychange',onResume);
    window.addEventListener('focus',onResume);
    window.addEventListener('online',onResume);
    return()=>{
      disposed=true;window.clearInterval(interval);
      document.removeEventListener('visibilitychange',onResume);
      window.removeEventListener('focus',onResume);
      window.removeEventListener('online',onResume);
    };
  },[applyGameUpdate]);
  useEffect(()=>{
    if(!game&&pendingBuild)applyGameUpdate(pendingBuild);
  },[game,pendingBuild,working,applyGameUpdate]);
  // Keep short audio feedback outside the page flow, including repeated notices.
  useEffect(()=>{
    if(!audioNotice)return;
    const sequence=audioNotice.sequence;
    const timeout=window.setTimeout(()=>setAudioNotice(current=>current?.sequence===sequence?null:current),3200);
    return()=>window.clearTimeout(timeout);
  },[audioNotice]);
  useEffect(()=>{
    const audio = new GameAudio(audioMuted);
    audioRef.current = audio;
    const unlock = () => audio.unlock();
    const visibility = () => { audio.setHidden(document.hidden); };
    const recoverAudio = () => { if(!document.hidden)audio.recover(); };
    // One delegated listener covers every current/future UI button, including
    // dynamically rendered room cards and popups, without per-key typing noise.
    const pointerFeedback = (event:PointerEvent) => {
      const target=event.target;
      if(!(target instanceof Element))return;
      const control=target.closest('button,input,textarea,select,label.answer-item');
      if(!control || control.matches(':disabled,.sound-toggle') ||
        (control.matches('label.answer-item') && control.querySelector('input:disabled')))return;
      audio.unlock();
      const cue=control.matches('input,textarea,select,label.answer-item')?'focus':
        control.matches('.room-mode,.settings-choice-trigger,.custom-popup-option')?'select':'tap';
      audio.cue(cue);
    };
    const keyboardFeedback = (event:KeyboardEvent) => {
      if(event.repeat || (event.key!=='Enter' && event.key!==' '))return;
      const target=event.target;
      if(!(target instanceof Element) || !target.matches('button:not(:disabled):not(.sound-toggle)'))return;
      audio.unlock();
      audio.cue(target.matches('.room-mode,.settings-choice-trigger,.custom-popup-option')?'select':'tap');
    };
    document.addEventListener('pointerdown',pointerFeedback,{capture:true,passive:true});
    document.addEventListener('pointerdown',unlock,{passive:true});
    document.addEventListener('touchstart',unlock,{passive:true});
    document.addEventListener('click',unlock);
    document.addEventListener('keydown',unlock);
    document.addEventListener('keydown',keyboardFeedback);
    document.addEventListener('visibilitychange',visibility);
    window.addEventListener('focus',recoverAudio);
    window.addEventListener('pageshow',recoverAudio);
    return()=>{
      document.removeEventListener('pointerdown',pointerFeedback,true);
      document.removeEventListener('pointerdown',unlock);
      document.removeEventListener('touchstart',unlock);
      document.removeEventListener('click',unlock);
      document.removeEventListener('keydown',unlock);
      document.removeEventListener('keydown',keyboardFeedback);
      document.removeEventListener('visibilitychange',visibility);
      window.removeEventListener('focus',recoverAudio);
      window.removeEventListener('pageshow',recoverAudio);
      audio.dispose();audioRef.current=null;
    };
  },[]);
  // Trap keyboard focus in custom dialogs and allow Escape without native browser UI.
  useEffect(()=>{
    if(!exitConfirm && !choicePopup && !help && !homePanel)return;
    const dialog=dialogRef.current;
    (dialog?.querySelector<HTMLElement>('[data-initial-focus]') || dialog?.querySelector<HTMLElement>('button:not(:disabled)'))?.focus();
    const previousOverflow=document.body.style.overflow;
    document.body.style.overflow='hidden';
    const keyDown=(event:KeyboardEvent)=>{
      if(event.key==='Escape'){
        event.preventDefault();
        setExitConfirm(false);setChoicePopup(null);setHelp(false);setHomePanel(null);
        openerRef.current?.focus();
      }else if(event.key==='Tab' && dialog){
        const focusable=Array.from(dialog.querySelectorAll<HTMLElement>('button:not(:disabled)'));
        if(!focusable.length)return;
        const first=focusable[0],last=focusable[focusable.length-1];
        if(event.shiftKey && document.activeElement===first){event.preventDefault();last.focus();}
        else if(!event.shiftKey && document.activeElement===last){event.preventDefault();first.focus();}
      }
    };
    document.addEventListener('keydown',keyDown);
    return()=>{document.removeEventListener('keydown',keyDown);document.body.style.overflow=previousOverflow;};
  },[exitConfirm,choicePopup,help,homePanel]);
  // A round replaces the taller results view with a shorter answer form.
  // Reserve the previous document height in accept() *before* React commits it,
  // so Safari/Chrome cannot clamp or anchor the current scroll position first.
  // Animate the window from where the player actually is, not from the page top.
  useLayoutEffect(()=>{
    if(game?.phase!=='playing'){
      lastScrolledRoundRef.current='';
      return;
    }
    const key=game.roomId+':'+game.round;
    if(lastScrolledRoundRef.current===key)return;
    const releaseHold=()=>{
      const hold=roundScrollHoldRef.current;
      if(hold?.key===key){
        roundScrollHoldRef.current=null;
        hold.restore();
      }
    };
    const frame=window.requestAnimationFrame(()=>{
      const target=firstAnswerRef.current;
      const banner=challengeBannerRef.current;
      if(!target||!banner){releaseHold();return;}
      // Sticky header height varies on iPad, small phones and long categories.
      const stickyTop=Number.parseFloat(window.getComputedStyle(banner).top)||0;
      const marginTop=Math.ceil(banner.getBoundingClientRect().height+stickyTop+12);
      target.style.scrollMarginTop=marginTop+'px';
      lastScrolledRoundRef.current=key;
      if(window.matchMedia('(prefers-reduced-motion: reduce)').matches){
        target.scrollIntoView({behavior:'auto',block:'start',inline:'nearest'});
        releaseHold();
        return;
      }
      const startY=window.scrollY;
      // Clamp to the *new* page's real content, not the temporary height hold.
      // Otherwise the final frame could snap upward when that hold is removed.
      const pageBottom=document.querySelector('.app-shell')?.getBoundingClientRect().bottom;
      const naturalMaximum=Math.max(0,
        startY+(pageBottom??(document.documentElement.scrollHeight-startY))-window.innerHeight);
      const maximum=Math.min(naturalMaximum,
        Math.max(0,document.documentElement.scrollHeight-window.innerHeight));
      const destination=Math.max(0,Math.min(maximum,
        startY+target.getBoundingClientRect().top-marginTop));
      const distance=destination-startY;
      if(Math.abs(distance)<2){releaseHold();return;}
      const duration=Math.min(850,Math.max(360,Math.abs(distance)*0.5));
      let activeFrame=0;
      let startedAt:number|null=null;
      let stopped=false;
      const userInterrupt=()=>finish();
      const finish=()=>{
        if(stopped)return;
        stopped=true;
        window.cancelAnimationFrame(activeFrame);
        window.removeEventListener('wheel',userInterrupt);
        window.removeEventListener('touchstart',userInterrupt);
        window.removeEventListener('pointerdown',userInterrupt);
        window.removeEventListener('keydown',userInterrupt);
        if(roundScrollAnimationRef.current?.key===key)roundScrollAnimationRef.current=null;
        releaseHold();
      };
      const step=(timestamp:number)=>{
        if(stopped)return;
        if(startedAt===null)startedAt=timestamp;
        const t=Math.min(1,(timestamp-startedAt)/duration);
        const eased=1-Math.pow(1-t,3);
        window.scrollTo(0,startY+distance*eased);
        if(t<1)activeFrame=window.requestAnimationFrame(step);
        else finish();
      };
      roundScrollAnimationRef.current={key,cancel:finish};
      // Never fight a player who starts swiping, scrolling or typing.
      window.addEventListener('wheel',userInterrupt,{passive:true});
      window.addEventListener('touchstart',userInterrupt,{passive:true});
      window.addEventListener('pointerdown',userInterrupt,{passive:true});
      window.addEventListener('keydown',userInterrupt);
      activeFrame=window.requestAnimationFrame(step);
    });
    return()=>{
      window.cancelAnimationFrame(frame);
      if(roundScrollAnimationRef.current?.key===key)roundScrollAnimationRef.current.cancel();
      releaseHold();
    };
  },[game?.roomId,game?.round,game?.phase,game?.categories?.[0]]);
  // Update only timed screens; preserve quick ticks during the skip animation.
  useEffect(()=>{
    if(game?.phase!=='playing' && game?.phase!=='review')return;
    const tick=()=>{if(!document.hidden)setNow(Date.now()+serverClockOffsetRef.current);};
    const onVisibility=()=>{if(!document.hidden)tick();};
    tick();
    const id=window.setInterval(tick,game.phase==='playing'&&game.timeRush?250:1000);
    document.addEventListener('visibilitychange',onVisibility);
    return()=>{window.clearInterval(id);document.removeEventListener('visibilitychange',onVisibility);};
  },[game?.roomId,game?.phase,game?.timeRush?.start]);
  useEffect(()=>{
    let active=true;
    (async()=>{
      try {
        const res = await fetch('/amplify_outputs.json',{cache:'no-store'});
        if(!res.ok) throw new Error('ยังเชื่อมต่อเกมไม่ได้ กรุณาลองใหม่อีกครั้ง');
        const outputs=await res.json();
        if(!active) return;
        Amplify.configure(outputs);
        const api=(generateClient as any)();
        appClient.current=api;setClient(api);setStatus('ready');
      }catch(e){
        console.warn('Unable to initialize multiplayer',e);
        if(active){setStatus('error');setRoomsLoading(false);}
      }
    })();
    return()=>{active=false;};
  },[]);
  const accept=useCallback((state:unknown)=>{
    const next=unpack(state) as Game|null;
    if(!next || !next.roomId) return;
    if(roomRef.current && next.roomId!==roomRef.current) return;
    // Device clocks are not authoritative. Correct countdown drift whenever a
    // server snapshot arrives, including unchanged revisions from getGame.
    if(typeof next.serverNow==='number' && Number.isFinite(next.serverNow)){
      serverClockOffsetRef.current=next.serverNow-Date.now();
      setNow(Date.now()+serverClockOffsetRef.current);
    }
    if(current.current && current.current.roomId===next.roomId && next.revision<=current.current.revision) return;
    // Keep the old scroll range alive while the new round is rendered. Without
    // this, a long review disappearing causes an instant viewport jump before
    // scrollIntoView/smooth scrolling can even begin (especially on iOS).
    if(next.phase==='playing' &&
      (current.current?.phase!=='playing'||current.current?.round!==next.round)){
      roundScrollAnimationRef.current?.cancel();
      roundScrollHoldRef.current?.restore();
      const priorMinHeight=document.body.style.minHeight;
      const priorOverflowAnchor=document.documentElement.style.overflowAnchor;
      document.body.style.minHeight=Math.ceil(Math.max(
        document.body.scrollHeight,document.documentElement.scrollHeight,
        window.scrollY+window.innerHeight))+'px';
      document.documentElement.style.overflowAnchor='none';
      roundScrollHoldRef.current={
        key:next.roomId+':'+next.round,
        restore:()=>{
          document.body.style.minHeight=priorMinHeight;
          document.documentElement.style.overflowAnchor=priorOverflowAnchor;
        }
      };
    }
    const tailKey=next.settings?.mode==='tail'&&next.phase==='playing'
      ? next.roomId+':'+next.round+':'+(next.tail?.currentId||'') : '';
    if(tailKey!==tailTurnKeyRef.current){
      tailTurnKeyRef.current=tailKey;
      setTailTyped('');setTailFeedback('');
    }
    if(next.round !== roundRef.current){
      if(draftTimerRef.current)clearTimeout(draftTimerRef.current);
      draftTimerRef.current=null;
      const restored=next.party?.myAnswers||{};
      answersRef.current={...restored};draftVersionRef.current=0;savedVersionRef.current=0;
      setAnswers({...restored});setDraftStatus(Object.values(restored).some(Boolean)?'saved':'idle');roundRef.current=next.round;
    }
    if(next.phase!=='playing' && draftTimerRef.current){
      clearTimeout(draftTimerRef.current);draftTimerRef.current=null;
    }
    // Guests follow the room's settings, including the snapshot that makes
    // them the new host. Only the existing host keeps pending local edits.
    if(next.phase==='lobby' && (current.current?.phase!=='lobby' ||
      next.ownerId!==meRef.current || current.current?.ownerId!==next.ownerId)){
      draftSettingsRef.current=next.settings;
      setDraftSettings(next.settings);
      setRoomSettingsStatus('idle');
    }
    if((next.phase!=='lobby'||next.ownerId!==meRef.current)&&roomSettingsSaverRef.current?.roomId===next.roomId){
      roomSettingsSaverRef.current.saver.close();
      roomSettingsSaverRef.current=null;
    }
    if(next.party && next.phase==='playing' && draftVersionRef.current===savedVersionRef.current){
      const restored=next.party.myAnswers||{};
      answersRef.current={...restored};
      setAnswers({...restored});
    }
    current.current=next;setGame(next);
  },[]);
  const call=useCallback(async(action:string,roomId?:string, nickname?:string, values?:Record<string,string>, settings?:GameSettings)=>{
    const api=appClient.current as any;
    if(!api) throw new Error('ยังไม่พร้อมเชื่อมต่อ');
    const response=await api.mutations.gameAction({action,roomId,name:nickname,...encodeGamePayload(values,settings)}, {authMode:'identityPool'});
    if(response.errors?.length) throw new Error(response.errors.map((x:{message:string})=>x.message).join('; '));
    const event=response.data;
    if(!event?.roomId) throw new Error('เซิร์ฟเวอร์ไม่ได้ตอบกลับ');
    return { roomId:event.roomId as string, snapshot:unpack(event.snapshot) as Game };
  },[]);
  function updateRoomSetting(field:SettingKey,value:GameSettings[SettingKey]){
    const currentRoom=current.current;
    if(currentRoom?.phase==='lobby'&&workingRef.current)return;
    const next={...draftSettingsRef.current,[field]:value,
      ...(field==='mode'?{seconds:MODE_DEFAULT_SECONDS[value as NonNullable<GameSettings['mode']>]}:{})} as GameSettings;
    if(draftSettingsRef.current[field]===value)return;
    draftSettingsRef.current=next;
    setDraftSettings(next);
    if(!currentRoom||currentRoom.phase!=='lobby'||currentRoom.ownerId!==meRef.current)return;
    const roomId=currentRoom.roomId;
    if(roomSettingsSaverRef.current?.roomId!==roomId){
      roomSettingsSaverRef.current?.saver.close();
      const saver=createRoomSettingsSaver<GameSettings>(
        async value=>{
          const result=await call('settings',roomId,undefined,undefined,value);
          // Do not restore a left or started match with a late settings response.
          if(roomRef.current===roomId&&current.current?.phase==='lobby')accept(result.snapshot);
        },
        status=>{if(roomRef.current===roomId)setRoomSettingsStatus(status);}
      );
      roomSettingsSaverRef.current={roomId,saver};
    }
    roomSettingsSaverRef.current.saver.update(next);
  }
  // Recover a failed setting update automatically after reconnecting.
  useEffect(()=>{
    const retry=()=>{if(!document.hidden)roomSettingsSaverRef.current?.saver.retry();};
    window.addEventListener('online',retry);
    window.addEventListener('focus',retry);
    document.addEventListener('visibilitychange',retry);
    return()=>{
      window.removeEventListener('online',retry);
      window.removeEventListener('focus',retry);
      document.removeEventListener('visibilitychange',retry);
    };
  },[]);
  const join=async(targetRoomId?:string)=>{
    if(workingRef.current || !client)return;
    const trimmed=name.trim().slice(0,18);
    if(!trimmed){setError('ใส่ชื่อเล่นของคุณก่อนเข้าห้องนะ');document.getElementById('nickname')?.focus();return;}
    const invalidNickname=nicknameValidationMessage(trimmed);
    if(invalidNickname){setError(invalidNickname);return;}
    setError('');setWorking(true);workingRef.current=true;
    try{
      // A room is selected from the live public directory; no code or URL needed.
      const next=await call(targetRoomId?'join':'create',targetRoomId,trimmed,undefined,
        targetRoomId?undefined:draftSettings);
      localStorage.setItem('khamwai-name',trimmed);
      meRef.current=next.snapshot.you||'';setMe(meRef.current);
      roomRef.current=next.roomId;roundRef.current=0;current.current=null;
      localStorage.setItem('khamwai-active-room',next.roomId);
      accept(next.snapshot);
      setDraftSettings(next.snapshot.settings);
      audioRef.current?.cue('join');
      // Keep the browser on the one public game URL.
      if(window.location.search)history.replaceState({},'',location.pathname);
    }catch(e){setError(e instanceof Error?e.message:'เข้าร่วมเกมไม่สำเร็จ');}
    finally{setWorking(false);workingRef.current=false;}
  };
  const leave=async()=>{
    roomSettingsSaverRef.current?.saver.close();
    roomSettingsSaverRef.current=null;
    setRoomSettingsStatus('idle');
    leavingRef.current=true;
    audioRef.current?.cue('exit');
    const old=roomRef.current;
    roomRef.current=''; meRef.current='';setMe('');setGame(null);current.current=null;roundRef.current=0;setAnswers({});
    if(localStorage.getItem('khamwai-active-room')===old)localStorage.removeItem('khamwai-active-room');
    if(draftTimerRef.current)clearTimeout(draftTimerRef.current);
    draftTimerRef.current=null;answersRef.current={};draftVersionRef.current=0;savedVersionRef.current=0;setDraftStatus('idle');
    setMode('join');
    try {await call('leave',old);}catch {/* Guest expires automatically if offline. */}
    finally{
      leavingRef.current=false;
      if(pendingBuildRef.current)applyGameUpdate(pendingBuildRef.current);
    }
  };
  // The same Cognito guest credentials are reused across tabs in one browser
  // profile. Restore the room by server re-join: the same guest ID cannot
  // occupy two player slots in that room.
  useEffect(()=>{
    if(!client || roomRef.current)return;
    const saved=localStorage.getItem('khamwai-active-room');
    const nickname=localStorage.getItem('khamwai-name');
    if(!saved || !/^room-[a-f0-9]{20}$/.test(saved)||!nickname)return;
    let stopped=false;
    (async()=>{
      try{
        const result=await call('join',saved,nickname);
        if(stopped || roomRef.current)return;
        roomRef.current=result.roomId;
        meRef.current=result.snapshot.you||'';
        setMe(meRef.current);roundRef.current=0;current.current=null;
        accept(result.snapshot);setDraftSettings(result.snapshot.settings);
      }catch{
        // The saved room may have expired or this identity already left it.
        if(!stopped && localStorage.getItem('khamwai-active-room')===saved)
          localStorage.removeItem('khamwai-active-room');
      }
    })();
    return()=>{stopped=true;};
  },[client,call,accept]);
  useEffect(()=>{
    if(!client || game || mode!=='join')return;
    const api=client as any;
    let stopped=false;
    let updating=false;
    const refreshRooms=async()=>{
      if(updating || stopped || document.hidden)return;
      updating=true;
      try {
        const response=await api.queries.listRooms({}, {authMode:'identityPool'});
        if(response.errors?.length)throw new Error(response.errors.map((entry:{message:string})=>entry.message).join('; '));
        const value=unpack(response.data);
        if(!Array.isArray(value))throw new Error('รูปแบบรายการห้องไม่ถูกต้อง');
        if(!stopped){setRooms(previous=>sameRoomListings(previous,value as PublicRoom[])?previous:value as PublicRoom[]);setRoomsError('');}
      }catch(err){
        if(!stopped)setRoomsError(err instanceof Error?err.message:'โหลดรายชื่อห้องไม่สำเร็จ');
      }finally{updating=false;if(!stopped)setRoomsLoading(false);}
    };
    void refreshRooms();
    const interval=window.setInterval(()=>void refreshRooms(),3000);
    const onVisibility=()=>{if(!document.hidden)void refreshRooms();};
    document.addEventListener('visibilitychange',onVisibility);
    return()=>{stopped=true;clearInterval(interval);document.removeEventListener('visibilitychange',onVisibility);};
  },[client,game?.roomId,mode]);
  useEffect(()=>{
    if(!client||!me||!game?.roomId)return;
    const id=game.roomId;
    const api=client as any;
    let stopped=false;
    let refreshing=false;
    let heartbeatPending=false;
    let pendingNetworkRequests=0;
    let failures=0;
    let refreshTimer=0;
    // A hung mobile connection must not block all subsequent attempts forever.
    // Cap stale network requests and cancel the Amplify operation if supported.
    const refresh=async()=>{
      if(stopped || refreshing || document.hidden || !navigator.onLine ||
        pendingNetworkRequests>=2)return;
      refreshing=true;
      pendingNetworkRequests++;
      let timeout=0;
      let expired=false;
      const request=api.queries.getGame({roomId:id},{authMode:'identityPool'});
      void Promise.resolve(request).then(
        ()=>{pendingNetworkRequests--;},
        ()=>{pendingNetworkRequests--;}
      );
      try {
        const timeoutResult=new Promise<null>(resolve=>{
          timeout=window.setTimeout(()=>{
            expired=true;
            if(typeof api.cancel==='function'){
              try{api.cancel(request,'Game status request timed out');}catch{/* optional cancellation */}
            }
            resolve(null);
          },12000);
        });
        const result=await Promise.race([request,timeoutResult]);
        if(stopped||expired||!result||result.errors?.length) {
          failures++;
          return;
        }
        failures=0;
        latestGameSyncRef.current=Date.now();
        accept(result.data);
      }catch{
        failures++;
      }finally{
        window.clearTimeout(timeout);
        refreshing=false;
      }
    };
    // Modest polling while healthy; prioritize imminent/expired round changes.
    // No overlapping refreshes, and network errors use bounded backoff.
    const scheduleRefresh=()=>{
      if(stopped)return;
      const state=current.current;
      const nearBoundary=Boolean(state && (state.phase==='playing'||state.phase==='review')
        && state.deadline && state.deadline-(Date.now()+serverClockOffsetRef.current)<2500);
      const delay=!navigator.onLine?5000:
        nearBoundary?1300:failures?Math.min(9000,2700+failures*1200):2700;
      refreshTimer=window.setTimeout(async()=>{
        await refresh();
        scheduleRefresh();
      },delay);
    };
    let pulseFailures=0;
    const heartbeat=window.setInterval(async()=>{
      if(stopped || heartbeatPending || workingRef.current ||
        document.hidden || !navigator.onLine)return;
      heartbeatPending=true;
      try{
        const latest=await call('pulse',id);
        if(!stopped){pulseFailures=0;latestGameSyncRef.current=Date.now();accept(latest.snapshot);}
      }catch{
        // Pulse writes are opportunistic: read-side advancement handles deadlines.
        pulseFailures++;
        if(pulseFailures===1)console.warn('Connection interrupted; retrying game presence');
      }finally{heartbeatPending=false;}
    },12000);
    const onResume=()=>{if(!document.hidden){void refresh();}};
    refreshGameRef.current=()=>void refresh();
    void refresh();
    scheduleRefresh();
    document.addEventListener('visibilitychange',onResume);
    window.addEventListener('online',onResume);
    window.addEventListener('focus',onResume);
    return()=>{
      stopped=true;
      refreshGameRef.current=()=>{};
      window.clearTimeout(refreshTimer);
      window.clearInterval(heartbeat);
      document.removeEventListener('visibilitychange',onResume);
      window.removeEventListener('online',onResume);
      window.removeEventListener('focus',onResume);
    };
  },[client,me,game?.roomId,call,accept]);
  // Do not wait for the next background poll when a local timer reaches zero.
  // Every client recovers the current authoritative phase from the server.
  useEffect(()=>{
    if(!game || (game.phase!=='playing' && game.phase!=='review') ||
      !game.deadline || now<game.deadline)return;
    const key=game.roomId+':'+game.round+':'+game.phase+':'+game.deadline;
    if(lastDeadlineProbeRef.current===key)return;
    lastDeadlineProbeRef.current=key;
    refreshGameRef.current();
  },[game?.roomId,game?.round,game?.phase,game?.deadline,now]);
  // A single serialized queue per browser avoids late/out-of-order draft writes
  // overwriting more recent inputs. All writes remain server-time validated.
  async function flushDraft(){
    const state=current.current;
    if(!state || state.phase!=='playing' || Date.now()+serverClockOffsetRef.current>=state.deadline ||
       !roomRef.current || draftInFlightRef.current ||
       draftVersionRef.current<=savedVersionRef.current)return;
    const roomId=state.roomId,round=state.round,version=draftVersionRef.current;
    const payload={...answersRef.current};
    draftInFlightRef.current=true;
    let failed=false;
    try{
      const update=await call(state.party?'party-draft':'draft',roomId,undefined,{...payload,__round:String(round)});
      if(roomRef.current===roomId && current.current?.round===round){
        savedVersionRef.current=Math.max(savedVersionRef.current,version);
        accept(update.snapshot);
        if(draftVersionRef.current===version)setDraftStatus('saved');
      }
    }catch(e){
      failed=true;
      if(roomRef.current===roomId && current.current?.round===round){
        setDraftStatus('error');
        console.warn('Auto-save draft failed',e);
      }
    }finally{
      draftInFlightRef.current=false;
      if(roomRef.current===roomId && current.current?.round===round &&
         current.current?.phase==='playing' && Date.now()+serverClockOffsetRef.current<current.current.deadline &&
         draftVersionRef.current>savedVersionRef.current){
        if(draftTimerRef.current)clearTimeout(draftTimerRef.current);
        draftTimerRef.current=setTimeout(()=>void flushDraft(),failed?900:50);
      }
    }
  }
  function updateWord(category:string,value:string){
    const state=current.current;
    if(!state || state.phase!=='playing' || Date.now()+serverClockOffsetRef.current>=state.deadline)return;
    const previousWord=answersRef.current[category]||'';
    const wasValid=state.party?checkPartyAnswer(state.party,category,previousWord,answersRef.current).status==='accepted':validRoundAnswer(normalizeAnswer(previousWord),state.letter,category,state.topicCategory);
    const isValid=state.party?checkPartyAnswer(state.party,category,value,{...answersRef.current,[category]:value}).status==='accepted':validRoundAnswer(normalizeAnswer(value),state.letter,category,state.topicCategory);
    if(value.trim() && !wasValid && isValid)audioRef.current?.cue('answer');
    const latest={...answersRef.current,[category]:value};
    answersRef.current=latest;setAnswers(latest);draftVersionRef.current++;
    setDraftStatus('saving');
    if(draftTimerRef.current)clearTimeout(draftTimerRef.current);
    const ms=state.deadline-(Date.now()+serverClockOffsetRef.current)<=2500?0:350;
    draftTimerRef.current=setTimeout(()=>void flushDraft(),ms);
  }
  // Flush pending edits before the countdown reaches zero.
  useEffect(()=>{
    if(game?.phase==='playing' && remainingForAutosave(game,now)<=2 &&
       draftVersionRef.current>savedVersionRef.current && !draftInFlightRef.current){
      if(draftTimerRef.current)clearTimeout(draftTimerRef.current);
      draftTimerRef.current=setTimeout(()=>void flushDraft(),0);
    }
  },[game?.round,game?.phase,now]);
  async function submitTailWord(){
    const state=current.current,word=tailTyped.trim();
    if(!state||state.settings.mode!=='tail'||state.phase!=='playing'||
      state.tail?.currentId!==meRef.current||!word||tailSendRef.current||
      Date.now()+serverClockOffsetRef.current>=state.deadline)return;
    tailSendRef.current=true;setTailSending(true);setTailFeedback('');
    try{
      const result=await call('tail-submit',state.roomId,undefined,{word,__round:String(state.round)});
      accept(result.snapshot);
    }catch(e){
      setTailFeedback(e instanceof Error?e.message:'ส่งคำไม่สำเร็จ');
      refreshGameRef.current();
    }finally{
      tailSendRef.current=false;setTailSending(false);
    }
  }
  async function vote(action:'skip'|'rematch') {
    if(!roomRef.current||workingRef.current||!current.current)return;
    const state=current.current;
    if(action==='skip' && (state.phase!=='playing'||state.skipVotes?.includes(meRef.current)||state.timeRush))return;
    if(action==='rematch' && (state.phase!=='final'||state.rematchVotes?.includes(meRef.current)))return;
    workingRef.current=true;setWorking(true);setError('');
    try{
      // Flush the last edited answer before requesting a shortened timer.
      if(action==='skip' && draftVersionRef.current>savedVersionRef.current)
        await flushDraft();
      const result=await call(action,state.roomId);
      accept(result.snapshot);
    }catch(e){setError(e instanceof Error?e.message:'โหวตไม่สำเร็จ');}
    finally{workingRef.current=false;setWorking(false);}
  }
  async function setReady(ready:boolean){
    const state=current.current;
    if(!state||state.phase!=='lobby'||workingRef.current||!state.tutorialKey)return;
    if(state.ownerId===meRef.current&&!settingsEqual(state.settings,draftSettingsRef.current))return;
    workingRef.current=true;setWorking(true);setError('');
    try{
      const result=await call(ready?'ready':'unready',state.roomId,undefined,{__tutorial:state.tutorialKey},state.settings);
      if(roomRef.current===state.roomId)accept(result.snapshot);
    }catch(e){setError(e instanceof Error?e.message:'ยืนยันความพร้อมไม่สำเร็จ ลองใหม่อีกครั้ง');refreshGameRef.current();}
    finally{workingRef.current=false;setWorking(false);}
  }
  async function partyAction(action:string,values:Record<string,string>){
    const state=current.current;
    if(!state?.party||state.phase!=='playing')throw new Error('รอบนี้จบแล้ว');
    try{
      const result=await call(action,state.roomId,undefined,{__round:String(state.round),...values});
      if(roomRef.current===state.roomId)accept(result.snapshot);
    }catch(cause){refreshGameRef.current();throw cause;}
  }
  async function ownerAction(action:'start') {
    if(!game||workingRef.current||game.ownerId!==me)return;
    workingRef.current=true;setWorking(true);setError('');
    try {
      // Wait for any in-flight auto-save first. Starting the match also sends
      // the latest selection atomically, even after an offline save failure.
      if(roomSettingsSaverRef.current?.roomId===game.roomId)
        await roomSettingsSaverRef.current.saver.waitForIdle();
      if(roomRef.current!==game.roomId||current.current?.phase!=='lobby')return;
      const next=await call(action,game.roomId,undefined,undefined,draftSettingsRef.current);
      accept(next.snapshot);
    }catch(e){setError(e instanceof Error?e.message:'ดำเนินการไม่สำเร็จ');}
    finally{workingRef.current=false;setWorking(false);}
  }
  function closeCustomDialog(){
    setExitConfirm(false);setChoicePopup(null);setHelp(false);setHomePanel(null);
    openerRef.current?.focus();
  }
  function openHelp(button:HTMLButtonElement){
    openerRef.current=button;
    setHelp(true);
  }
  function openSetting(field:SettingKey,button:HTMLButtonElement){
    // The compact rules panel is replaced by the numeric picker, not stacked below it.
    // Its original opener stays mounted so closing the picker can restore focus.
    if(homePanel!=='rules')openerRef.current=button;
    setHomePanel(null);
    setChoicePopup(field);
  }
  function openHomePanel(panel:'mode'|'rules',button:HTMLButtonElement){
    openerRef.current=button;
    setHomePanel(panel);
  }
  function confirmExit(){
    setExitConfirm(false);
    void leave();
  }
  // Word checks do not depend on the timer or the latest server heartbeat.
  const answerStates=useMemo(()=>{
    const states:Record<string,AnswerFeedback>={};
    if(!game || game.phase!=='playing' || game.party)return states;
    for(const id of game.categories){
      const typed=normalizeAnswer(answers[id]);
      const category=game.topicCategory||id;
      const requestedLetter=game.topicCategory?id:game.letter;
      states[id]=checkAnswerFeedback(typed,requestedLetter,category);
    }
    return states;
  },[answers,game?.phase,game?.round,game?.letter,game?.topicCategory,game?.categories]);
  const activeChoice=SETTINGS_CHOICES.find(choice=>choice.field===choicePopup);
  function settingLabel(field:SettingKey){
    if(field==='categories'&&draftSettings.mode==='category')return 'จำนวนคำต่อรอบ';
    if(field==='seconds'&&draftSettings.mode==='tail')return 'เวลาต่อคน';
    if(field==='seconds'&&draftSettings.mode==='detective')return 'เวลาต่อเบาะแส';
    return SETTINGS_CHOICES.find(choice=>choice.field===field)?.label||'';
  }
  const activeChoiceLabel=activeChoice?settingLabel(activeChoice.field):'';
  const visibleSettingChoices=SETTINGS_CHOICES.filter(choice=>{
    if(draftSettings.mode==='tail')return choice.field==='seconds';
    if(choice.field==='categories')return !draftSettings.mode||draftSettings.mode==='letter'||draftSettings.mode==='category';
    return true;
  });
  const settingFields=visibleSettingChoices.map(choice=><div className="settings-choice-field" key={choice.field}>
      <span className="settings-choice-label">{settingLabel(choice.field)}</span>
      <button type="button" className="settings-choice-trigger" disabled={working} aria-label={`เลือก${settingLabel(choice.field)} ค่าปัจจุบัน ${draftSettings[choice.field]} ${choice.field==='categories'&&draftSettings.mode==='category'?'คำ':choice.unit}`} aria-haspopup="dialog" aria-expanded={choicePopup===choice.field}
        onClick={e=>openSetting(choice.field,e.currentTarget)}><span>{draftSettings[choice.field]} {choice.field==='categories'&&draftSettings.mode==='category'?'คำ':choice.unit}</span><span className="settings-chevron" aria-hidden="true">⌄</span></button>
    </div>);
  const settingsControls=<>
    <GameModePicker mode={draftSettings.mode} onChange={value=>updateRoomSetting('mode',value)} disabled={working}/>
    <ModePreview mode={draftSettings.mode}/>
    <div className="settings-grid">{settingFields}</div>
    {draftSettings.mode==='detective'?<p className="settings-mode-note">แต่ละรอบมีสูงสุด 3 เบาะแส เบาะแสละ {draftSettings.seconds} วินาที · ผลัดกันเป็นคนใบ้</p>:null}
  </>;
  const playing=game?.phase==='playing';
  const isTail=game?.settings.mode==='tail';
  const isParty=Boolean(game?.party);
  const readyIds=game?.readyPlayerIds||[];
  const amReady=readyIds.includes(me);
  const settingsPending=Boolean(game?.phase==='lobby'&&game.ownerId===me&&
    (roomSettingsStatus==='saving'||roomSettingsStatus==='error'||!settingsEqual(game.settings,draftSettings)));
  const everyoneReady=Boolean(game&&game.players.length>=2&&game.players.every(player=>readyIds.includes(player.id)));
  const tutorialMode=(game?.ownerId===me&&game?.phase==='lobby'?draftSettings.mode:game?.settings.mode)||'letter';
  const isOwner=Boolean(game && me===game.ownerId);
  const remaining=game&&game.deadline?secondsUntil(game.deadline,now):0;
  const awaitingRound=Boolean(game && (game.phase==='playing'||game.phase==='review') && remaining===0);
  const slowConnection=Boolean(game && now-latestGameSyncRef.current>10000);
  const rushing=Boolean(playing && game?.timeRush && now<game.timeRush.ends);
  const displayedRemaining=rushing && game?.timeRush
    ?Math.max(5,Math.ceil(game.timeRush.from-
      (game.timeRush.from-5)*(now-game.timeRush.start)/
      Math.max(1,game.timeRush.ends-game.timeRush.start)))
    :remaining;
  const skipCount=game?.skipVotes?.length||0;
  const rematchCount=game?.rematchVotes?.length||0;
  const hasSkipped=Boolean(game?.skipVotes?.includes(me));
  const hasRematched=Boolean(game?.rematchVotes?.includes(me));
  useEffect(()=>{
    const scene:AudioScene=game?.phase??'home';
    const audio=audioRef.current;
    audio?.setScene(scene,remaining);
    const previous=audioStateRef.current;
    if(previous && game && previous.roomId===game.roomId){
      if(scene==='playing' && (previous.phase!=='playing'||previous.round!==game.round)){
        audio?.cue('start');
      }else if(scene==='review' && previous.phase==='playing'){
        audio?.cue('review');
      }else if(scene==='final' && previous.phase!=='final'){
        audio?.cue('finish');
      }
      if(scene==='playing' && remaining>=1 && remaining<=5 &&
        (previous.phase!=='playing'||previous.round!==game.round||previous.remaining!==remaining)){
        audio?.countdown(remaining);
      }
      if(scene==='playing' && previous.phase==='playing' && previous.round===game.round &&
        remaining===0 && previous.remaining>0)audio?.cue('timeout');
    }
    audioStateRef.current={roomId:game?.roomId||'',round:game?.round||0,phase:scene,remaining};
  },[game?.roomId,game?.phase,game?.round,remaining]);
  function announceAudio(message:string){setAudioNotice({message,sequence:++audioNoticeSequenceRef.current});}
  function toggleAudio(){
    const next=!audioMuted;
    writeAudioMuted(next);
    setAudioMuted(next);
    announceAudio(next?'ปิดเสียงเพลงและเอฟเฟกต์แล้ว':'เปิดเสียงเพลงและเอฟเฟกต์แล้ว');
    audioRef.current?.setMuted(next);
    if(!next)audioRef.current?.cue('tap');
  }
  const invalidNicknameMessage=nicknameValidationMessage(name.trim().slice(0,18));
  const ordered:Player[]=isTail&&game?.tail
    ?game.tail.order.map(person=>({
      ...person,score:game.players.find(p=>p.id===person.id)?.score||0
    })).sort((a,b)=>
      (game.tail!.eliminated[a.id]?.place??1)-(game.tail!.eliminated[b.id]?.place??1)||
      b.score-a.score)
    :(game?.players||[]).slice().sort((a,b)=>b.score-a.score||a.name.localeCompare(b.name,'th'));
  const latest=game?.history.at(-1);
  const leaders=isTail?ordered.slice(0,1):ordered.filter(p=>p.score===ordered[0]?.score);
  const tailHint=isTail&&game?.phase==='playing'&&tailTyped.trim()
    ?tailWordStatus(tailTyped,game.letter,game.tail?.usedWords||[]):'empty';
  const tailHintText:Record<string,string>={
    'ok':'คำนี้อยู่ในพจนานุกรม · พร้อมส่ง',
    'empty':'','wrong-letter':'คำต้องขึ้นต้นด้วยพยัญชนะที่กำหนด',
    'unknown':'คำนี้ยังไม่มีในพจนานุกรมเกม',
    'dead-end':'คำนี้ไม่มีคำให้ผู้เล่นถัดไปต่อได้',
    'repeated':'คำนี้เคยใช้แล้ว · หากส่งจะถูกคัดออกทันที'
  };
  return <div className={game?'app-shell':`app-shell home-shell${homeViewport.keyboardOpen?' home-keyboard-open':''}${homeViewport.tiny?' home-viewport-tiny':''}`} style={game?undefined:homeViewport.style}>
    <header className={playing?'topbar container topbar-playing':'topbar container'}>
      <a href="/" className="logo" aria-label="คำไว หน้าหลัก" onClick={event=>{event.preventDefault();if(game){openerRef.current=event.currentTarget;setExitConfirm(true);}}}><span className="logo-mark">ค</span><span>คำ<span className="logo-accent">ไว</span><small>THAI WORD PARTY</small></span></a>
      <div className="top-actions"><ConnectionStatus status={status}/><button type="button" className="sound-toggle" aria-label={audioMuted?'เปิดเสียงเพลงและเอฟเฟกต์':'ปิดเสียงเพลงและเอฟเฟกต์'} aria-pressed={!audioMuted} title={audioMuted?'เปิดเสียง':'ปิดเสียง'} onClick={toggleAudio}><SoundIcon muted={audioMuted}/><span className="sound-button-text">{audioMuted?'เปิดเสียง':'ปิดเสียง'}</span></button><button type="button" className="ghost-btn" onClick={event=>openHelp(event.currentTarget)}><span className="help-dot" aria-hidden="true">?</span> วิธีเล่น</button></div>
    </header>
    {pendingBuild||updateStatus==='updated'?<div className="game-update-notice" role="status" aria-live="polite">
      <span className="game-update-mark" aria-hidden="true">↻</span>
      <span>{!pendingBuild?'อัปเดตเว็บแล้ว':game?'มีเวอร์ชันใหม่ · อัปเดตหลังออกจากห้อง':updateStatus==='navigating'?'กำลังโหลดเวอร์ชันใหม่…':updateStatus==='retry'?'ยังได้เวอร์ชันเดิม · ลองโหลดใหม่ได้':updateStatus==='error'?'โหลดไม่สำเร็จ · ลองใหม่ได้':updateStatus==='blocked'?'รอการเชื่อมต่อห้องเสร็จก่อน':'มีเวอร์ชันใหม่ พร้อมอัปเดต'}</span>
      {pendingBuild&&!game?<button type="button" disabled={updateStatus==='navigating'||working} onClick={()=>applyGameUpdate(pendingBuild,true)}>{updateStatus==='navigating'?'กำลังโหลด…':updateStatus==='retry'||updateStatus==='error'?'ลองใหม่':'อัปเดตตอนนี้'}</button>:null}
    </div>:null}
    <div className="audio-toast-region" aria-live="polite" aria-atomic="true">{audioNotice?<p className="audio-notice" role="status">{audioNotice.message}</p>:null}</div>
    <main className={game?'container':'container home-main'}>
      {!game ? <HomeScreen
        mode={mode} onModeChange={value=>{setMode(value);setError('');}}
        name={name} onNameChange={value=>{setName(value);setError('');}}
        invalidNicknameMessage={invalidNicknameMessage} settings={draftSettings} settingFields={settingFields}
        onOpenModes={button=>openHomePanel('mode',button)} onOpenRules={button=>openHomePanel('rules',button)}
        modesOpen={homePanel==='mode'} rulesOpen={homePanel==='rules'}
        rooms={rooms} roomsLoading={roomsLoading} roomsError={roomsError}
        status={status} working={working} error={error} onJoin={roomId=>void join(roomId)}
      /> : <div className={playing?'game-layout game-layout-playing':game.phase==='lobby'?'game-layout game-layout-owner-lobby':'game-layout'}>
        <section className="game-main">
          <div className="game-status-row"><div><span className="eyebrow tiny">{modeLabel(game.settings.mode)} <span className="gold-dot" aria-hidden="true">●</span></span><h1 className="game-heading">{game.phase==='lobby'?'ห้องของเรา พร้อมสนุกแล้ว':game.phase==='playing'?'ได้เวลาประลองคำ!':game.phase==='review'?'เฉลยคำตอบรอบนี้':'จบเกมแล้ว!'}</h1></div><button type="button" className="exit-btn" onClick={e=>{openerRef.current=e.currentTarget;setExitConfirm(true);}}>ออกจากเกม ×</button></div>
          {error?<p className="error-message" role="alert">{error}</p>:null}
          <div className="game-meta"><span className="round-marker">{isTail?(game.round?`ตาที่ ${game.round}`:isOwner?'ห้องของเรา':'ห้องของเพื่อน'):(game.round?`รอบ ${game.round} / ${game.settings.rounds}`:isOwner?'ห้องของเรา':'ห้องของเพื่อน')}</span><span className="people-marker">◉ {game.players.length} / 8 คน</span></div>
          {game.phase==='lobby'?<div className="lobby-view">
            <div className="lobby-learning-heading"><span className="lobby-learning-icon" aria-hidden="true">✦</span><div><p className="eyebrow">ก่อนเริ่มเกม</p><h2>ดูตัวอย่าง แล้วพร้อมไปด้วยกัน</h2><p>{roomRuleSummary(isOwner?draftSettings:game.settings)}</p></div></div>
            <GameTutorial mode={tutorialMode}/>
            {isOwner?<details className="lobby-room-settings"><summary>ปรับโหมดและกติกา <span>{modeLabel(draftSettings.mode)}</span></summary><div className="settings-panel lobby-settings">
              {settingsControls}
              <div className={`settings-auto-save settings-auto-save-${roomSettingsStatus}`} role="status" aria-live="polite">
                {roomSettingsStatus==='saving'?'กำลังบันทึกการตั้งค่า…':
                 roomSettingsStatus==='saved'?'✓ บันทึกการตั้งค่าแล้ว':
                 roomSettingsStatus==='error'?'ยังบันทึกไม่สำเร็จ รอเชื่อมต่อแล้วลองใหม่':
                 'เปลี่ยนกติกาแล้ว ทุกคนต้องกดพร้อมใหม่'}
              </div>
            </div></details>:<p className="lobby-host-caption">เจ้าของห้อง: <strong>{game.players.find(p=>p.id===game.ownerId)?.name||'กำลังรอ'}</strong> · หากเปลี่ยนกติกา ทุกคนจะได้ดูวิธีเล่นใหม่</p>}
            <div className="lobby-readiness" role="status" aria-live="polite"><strong>{readyIds.length} / {game.players.length} คนพร้อม</strong><p>{settingsPending?roomSettingsStatus==='error'?'ยังบันทึกกติกาไม่สำเร็จ กดลองบันทึกอีกครั้ง':'กำลังอัปเดตกติกา รอสักครู่แล้วกดพร้อมอีกครั้ง':amReady?'คุณยืนยันแล้ว รอเพื่อนดูวิธีเล่นให้ครบ':'เมื่อเข้าใจกติกาแล้ว กดปุ่มพร้อมเล่นด้านล่าง'}</p>{isOwner&&roomSettingsStatus==='error'?<button type="button" className="secondary-btn" onClick={()=>roomSettingsSaverRef.current?.saver.retry()}>ลองบันทึกอีกครั้ง</button>:null}</div>
            <div className="lobby-start-dock">
              {!amReady||settingsPending?<><p className="lobby-ready-note">ดูภาพตัวอย่างและกติกาด้านบนก่อนกดพร้อม</p><button type="button" className="primary-btn lobby-start-btn" disabled={working||settingsPending||!game.tutorialKey} onClick={()=>void setReady(true)}>{working?'กำลังยืนยัน…':settingsPending?'รอบันทึกกติกา…':'เข้าใจแล้ว พร้อมเล่น'}</button></>:
              <><p className="lobby-ready-note">{game.players.length<2?'ชวนเพื่อนอีก 1 คนเพื่อเริ่มเกม':everyoneReady?'ทุกคนเข้าใจกติกาแล้ว พร้อมเริ่ม!':`รอเพื่อนอีก ${game.players.length-readyIds.length} คนกดพร้อม`}</p>
                {isOwner?<button type="button" className="primary-btn lobby-start-btn" disabled={working||!everyoneReady} onClick={()=>void ownerAction('start')}>เริ่มเกม {game.players.length} คน</button>:<div className="guest-ready-confirmation">✓ พร้อมแล้ว รอเจ้าของห้อง</div>}
                <button type="button" className="lobby-unready" disabled={working} onClick={()=>void setReady(false)}>ยังไม่พร้อม</button>
              </>}
            </div>
          </div>:null}
          {playing?<>{game.party?<PartyModeView
              key={`${game.roomId}:${game.round}`} party={game.party} round={game.round} me={me} players={game.players}
              remaining={remaining} seconds={game.settings.seconds} answers={answers}
              onChange={updateWord} onFlush={()=>void flushDraft()} saveStatus={draftStatus}
              onAction={partyAction} bannerRef={challengeBannerRef} firstInputRef={firstAnswerRef}
            />:isTail&&game.tail?<TailModeView
              tail={game.tail} letter={game.letter} remaining={remaining}
              seconds={game.settings.seconds} me={me} typed={tailTyped}
              onTyped={value=>{setTailTyped(value);setTailFeedback('');}}
              onSubmit={()=>void submitTailWord()} pending={tailSending}
              feedback={tailFeedback} hint={tailHintText[tailHint]||''} hintValid={tailHint==='ok'}
            />:<><div className="challenge-banner" ref={challengeBannerRef}><div><div className="banner-label">{game.topicCategory?'หมวดใหญ่ประจำรอบ':'พยัญชนะประจำรอบ'}</div><div className={game.topicCategory?'letter-display category-display':'letter-display'}>{game.topicCategory?LABELS[game.topicCategory]||game.topicCategory:game.letter}</div><div className="letter-caption">{game.topicCategory?'แต่ละคำจะได้พยัญชนะต่างกัน':letterCaption(game.letter)}</div></div><div className="time-box"><span className={rushing||displayedRemaining<=5?'countdown-alert':''}>{rushing?'เร่งเวลา!':awaitingRound?(navigator.onLine?(slowConnection?'เครือข่ายช้า · กำลังตามรอบ':'กำลังซิงค์รอบถัดไป'):'ออฟไลน์ · รอเชื่อมต่อ'):displayedRemaining>0&&displayedRemaining<=5?'รีบตอบ!':'เวลาที่เหลือ'}</span><strong key={rushing?'rush':displayedRemaining} className={rushing?'rush-time':displayedRemaining<=5?'countdown-pulse':displayedRemaining<=15?'urgent':''} aria-label={`เหลือ ${displayedRemaining} วินาที`}>{displayedRemaining<=5?displayedRemaining:timeLabel(displayedRemaining)}</strong><div className={rushing||displayedRemaining<=5?'time-track critical-track':'time-track'}><div style={{width:`${Math.min(100,displayedRemaining/game.settings.seconds*100)}%`}}/></div></div></div>
            <div className="answer-head"><div><h2>ตอบให้ครบ {game.categories.length} {game.topicCategory?'คำ':'หมวด'}</h2><p>{game.topicCategory?<>ตอบคำหมวด <b>“{LABELS[game.topicCategory]||game.topicCategory}”</b> ให้ตรงพยัญชนะของแต่ละช่อง · ตรวจทันที</>:<>ทุกคำต้องขึ้นต้นด้วย <b>“{letterCaption(game.letter)}”</b> · ตรวจคำขณะพิมพ์</>}</p></div><span className="progress-tag">{game.categories.filter(id=>answers[id]?.trim()).length}/{game.categories.length} คำ</span></div>
            <div className="answer-list">{game.categories.map((id,index)=>{
              const category=game.topicCategory||id;
              const requestedLetter=game.topicCategory?id:game.letter;
              const feedback=answerStates[id]||checkAnswerFeedback('',requestedLetter,category);
              const state=feedback.status;
              const hasPrefixHint=Object.prototype.hasOwnProperty.call(CATEGORY_PREFIX_HINTS,category);
              return <label ref={index===0?element=>{firstAnswerRef.current=element;}:undefined} className={`answer-item answer-${state} ${hasPrefixHint&&(!game.topicCategory||index===0)?'answer-item-with-hint':''}`} key={`${game.round}-${id}`}>
                <span className="answer-number">{String(index+1).padStart(2,'0')}</span>
                <span className="answer-symbol">{game.topicCategory?requestedLetter:SYMBOLS[id]||'✦'}</span>
                <span className="answer-category">
                  <span className="answer-text">{game.topicCategory?letterCaption(id):LABELS[id]||id}</span>
                  {CATEGORY_PREFIX_HINTS[category]&&(!game.topicCategory||index===0)?<span className="answer-category-hint">
                    ไม่นับ “{CATEGORY_PREFIX_HINTS[category].prefix}” นำหน้า · ใช้ชื่อ{CATEGORY_PREFIX_HINTS[category].generic}ที่เฉพาะเจาะจง
                  </span>:null}
                </span>
                <span className="answer-input-wrap">
                  <input disabled={remaining===0} maxLength={48} value={answers[id]||''} autoComplete="off" autoCorrect="off" spellCheck={false}
                    aria-describedby={`answer-feedback-${index}`}
                    aria-invalid={state!=='empty'&&state!=='accepted'}
                    onChange={e=>updateWord(id,e.target.value)}
                    onBlur={()=>void flushDraft()}
                    placeholder={game.topicCategory?`คำขึ้นต้นด้วย ${letterCaption(id)}...`:'พิมพ์คำตอบ...'} aria-label={game.topicCategory?`คำหมวด${LABELS[game.topicCategory]} ขึ้นต้นด้วย ${letterCaption(id)}`:`คำตอบหมวด${LABELS[id]}`}/>
                  <span id={`answer-feedback-${index}`} className={`answer-feedback feedback-${state}`}>{feedback.message}</span>
                </span>
                <span className={state==='accepted'?'answer-check filled':state==='empty'?'answer-check':'answer-check invalid'}>{state==='accepted'?'✓':state==='empty'?'—':'!'}</span>
              </label>;
            })}</div>
            {game.players.length>1?<section className="masked-answer-panel" aria-label="คำตอบของเพื่อนระหว่างเล่น">
              <div className="masked-answer-title"><b>คำตอบของเพื่อน</b><small>เห็นแค่ความคืบหน้า · เปิดคำตอบเมื่อหมดเวลา</small></div>
              <div className="masked-answer-scroll">
                <div className="masked-answer-row masked-answer-header" style={{gridTemplateColumns:`minmax(90px,130px) repeat(${game.categories.length}, 52px)`}}>
                  <span>ผู้เล่น</span>
                  {game.categories.map(id=><span key={id} title={game.topicCategory?letterCaption(id):LABELS[id]}>{game.topicCategory?id:LABELS[id]||id}</span>)}
                </div>
                {game.players.filter(player=>player.id!==me).map(player=><div className="masked-answer-row" style={{gridTemplateColumns:`minmax(90px,130px) repeat(${game.categories.length}, 52px)`}} key={player.id}>
                  <span className="masked-answer-name" title={player.name}>{player.name}</span>
                  {game.categories.map(id=><span key={id} className={game.maskedAnswers?.[player.id]?.[id]?'mask-token mask-filled':'mask-token'} aria-label={`${player.name} ${game.topicCategory?letterCaption(id):LABELS[id]}: ${game.maskedAnswers?.[player.id]?.[id]?'มีคำตอบแล้ว':'ยังไม่ได้ตอบ'}`}>
                    {game.maskedAnswers?.[player.id]?.[id]?'✓':'—'}
                  </span>)}
                </div>)}
              </div>
            </section>:null}
            <div className={`auto-save-status autosave-${draftStatus}`} role="status" aria-live="polite">
              {draftStatus==='saving'?'กำลังบันทึกคำตอบ...':
               draftStatus==='saved'?'✓ บันทึกคำตอบแล้ว':
               draftStatus==='error'?'การเชื่อมต่อขัดข้อง กำลังลองบันทึกใหม่':
               'พิมพ์ได้เลย ระบบจะบันทึกคำตอบให้อัตโนมัติ'}
            </div>
            <p className="small-center">คำตอบที่พิมพ์จะเห็นเฉพาะคุณระหว่างเล่น · ไม่ต้องกดส่ง ระบบคิดคะแนนจากคำล่าสุดที่บันทึกสำเร็จเมื่อหมดเวลา</p>
          </>}</>:null}
          {game.phase==='review'&&latest?.party?<PartyRoundReview round={latest} me={me} remaining={remaining} lastRound={game.round>=game.settings.rounds}/>:game.phase==='review'&&latest?<div className="results-view"><div className="results-round">จบรอบที่ {latest.round}</div><h2>แต้มรอบนี้มาแล้ว!</h2><p>{latest.topicCategory?'หมวดใหญ่':'พยัญชนะ'} <strong className="gold-text">{latest.topicCategory?LABELS[latest.topicCategory]||latest.topicCategory:letterCaption(latest.letter)}</strong> · {latest.round>=game.settings.rounds?'กำลังสรุปคะแนน':remaining===0?'กำลังซิงค์รอบถัดไป':`รอบถัดไปใน ${remaining} วินาที`}</p>
            <div className="round-results">{latest.entries.slice().sort((a,b)=>b.points-a.points).map((e,i)=><div className="result-person" key={e.id}><span className="rank-bubble">{i+1}</span><span>{e.name} {e.id===me?'(คุณ)':''}</span><strong>+{e.points} คะแนน</strong></div>)}</div>
            <div className="review-grid">{latest.categories.map(id=><div className="review-category" key={id}><h3>{latest.topicCategory?letterCaption(id):SYMBOLS[id]+' '+LABELS[id]}</h3>{latest.entries.map(e=><div key={e.id}><span>{e.name}: {e.answers[id]||'—'}{e.rarityBonus?.[id]?<small className="rarity-bonus"> · คำหายาก +{e.rarityBonus[id]}</small>:null}</span><b>+{e.perCategory[id]}</b></div>)}</div>)}</div>
            {latest.topicCategory?latest.categories.slice(0,3).map(id=><SynonymLearn key={id} letter={id} categories={[latest.topicCategory!]}/>):<SynonymLearn letter={latest.letter} categories={latest.categories}/>}
          </div>:null}
          {game.phase==='final'&&isTail&&game.tail?<TailFinalView tail={game.tail} ordered={ordered} me={me}/>:null}
          {game.phase==='final'&&!isTail?<div className="final-view"><div className="final-crown">♛</div><p className="results-round">จบการแข่งขัน</p><h2>{leaders.length===1?`${leaders[0]?.name} ชนะการแข่งขัน!`:`${leaders.map(player=>player.name).join(' และ ')} ชนะร่วมกัน!`}</h2><p>จบ {game.history.length} รอบแล้ว · ทุกคนโหวตเล่นอีกครั้งเพื่อกลับล็อบบี้ห้องเดิม</p><FinalPodium players={ordered} me={me}/><details className="final-history"><summary>ย้อนดูคำศัพท์จาก {game.history.length} รอบ</summary>{game.history.map(round=><div key={round.round} className="synonym-history">
              <p>รอบ {round.round} · {round.party?modeLabel(round.party.mode):round.topicCategory?LABELS[round.topicCategory]||round.topicCategory:letterCaption(round.letter)}</p>
              {round.party?<PartyRoundReview round={round} me={me} compact/>:round.topicCategory?round.categories.slice(0,3).map(id=><SynonymLearn key={id} letter={id} categories={[round.topicCategory!]}/>):<SynonymLearn letter={round.letter} categories={round.categories}/>}
            </div>)}</details>
            <p className="small-center">เมื่อทุกคนกด “เล่นอีกครั้ง” จะกลับห้องเดิมพร้อมการตั้งค่าเดิม</p></div>:null}
        </section>
        {playing&&!isTail&&!isParty?<button type="button" className={rushing?'skip-time-floating rush-active':'skip-time-floating'}
          disabled={working||hasSkipped||Boolean(game.timeRush)||remaining<=5}
          aria-pressed={hasSkipped}
          onClick={()=>void vote('skip')}>
          <span className="skip-time-symbol" aria-hidden="true">⏩</span>
          <span>{rushing?'กำลังเร่งเวลา':game.timeRush?'เร่งเวลาแล้ว':hasSkipped?'โหวตแล้ว':'ข้ามเวลา'}</span>
          <strong>{skipCount}/{game.players.length}</strong>
        </button>:null}
        {game.phase==='final'?<button type="button" className="skip-time-floating rematch-floating"
          disabled={hasRematched||working}
          aria-pressed={hasRematched}
          onClick={()=>void vote('rematch')}>
          <span className="skip-time-symbol" aria-hidden="true">{hasRematched?'✓':'↻'}</span>
          <span>{hasRematched?'โหวตแล้ว':'เล่นอีกครั้ง'}</span>
          <strong>{rematchCount}/{game.players.length}</strong>
        </button>:null}
        <aside className="sidebar">
          <Scoreboard players={ordered} me={me} ownerId={game.ownerId} phase={game.phase} isTail={isTail} tail={game.tail} readyPlayers={readyIds}/>
          <RulesCard mode={game.settings.mode} onHelp={openHelp}/>
        </aside>
      </div>}
    </main>
    <footer className="footer container"><span>คำไว — เกมคำไทยออนไลน์</span><span>2–8 คน · {GAME_MODES.length} โหมด · สนุกด้วยกันได้ทุกที่</span></footer>
    {exitConfirm?<div className="custom-popup-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)closeCustomDialog();}}>
      <section className="custom-popup custom-popup-confirm" ref={dialogRef} role="alertdialog" aria-modal="true" aria-labelledby="exit-dialog-title" aria-describedby="exit-dialog-description">
        <span className="custom-popup-kicker">กลับหน้าหลัก</span>
        <h2 id="exit-dialog-title">ออกจากเกมหรือไม่?</h2>
        <p id="exit-dialog-description">คุณจะออกจากห้องนี้ทันที หากเกมกำลังเล่นอยู่จะไม่สามารถตอบคำในรอบนี้ต่อได้</p>
        <div className="custom-popup-actions">
          <button type="button" className="popup-cancel" data-initial-focus onClick={closeCustomDialog}>อยู่ในห้องต่อ</button>
          <button type="button" className="popup-danger" onClick={confirmExit}>ยืนยันออกเกม</button>
        </div>
      </section>
    </div>:null}
    {activeChoice?<div className="custom-popup-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)closeCustomDialog();}}>
      <section className="custom-popup custom-popup-picker" ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="settings-dialog-title">
        <div className="custom-popup-title-row"><div><span className="custom-popup-kicker">กติกาของห้อง</span><h2 id="settings-dialog-title">เลือก{activeChoiceLabel}</h2></div>
          <button type="button" className="custom-popup-close" aria-label="ปิดตัวเลือก" onClick={closeCustomDialog}>×</button>
        </div>
        <div className="custom-popup-options" role="group" aria-label={activeChoiceLabel}>
          {activeChoice.options.map(value=><button key={value} type="button" data-initial-focus={value===draftSettings[activeChoice.field]?'':undefined}
            className={value===draftSettings[activeChoice.field]?'custom-popup-option selected':'custom-popup-option'}
            aria-pressed={value===draftSettings[activeChoice.field]}
            onClick={()=>{updateRoomSetting(activeChoice.field,value);closeCustomDialog();}}>
            <span>{value} {activeChoice.field==='categories'&&draftSettings.mode==='category'?'คำ':activeChoice.unit}</span><span className="option-check" aria-hidden="true">{value===draftSettings[activeChoice.field]?'✓':''}</span>
          </button>)}
        </div>
        <p className="custom-popup-footnote">{game?'เปลี่ยนแล้วบันทึกให้อัตโนมัติ ทุกคนในห้องจะเห็นค่าเดียวกัน':'เลือกกติกาให้พร้อม แล้วกดสร้างห้องเพื่อเริ่ม'}</p>
      </section>
    </div>:null}
    {homePanel?<div className="custom-popup-backdrop" role="presentation" onMouseDown={event=>{if(event.target===event.currentTarget)closeCustomDialog();}}>
      <section className={`custom-popup ${homePanel==='mode'?'home-mode-dialog':'home-rules-dialog'}`} ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="home-dialog-title">
        <div className="custom-popup-title-row"><div><span className="custom-popup-kicker">{homePanel==='mode'?'เล่นด้วยกัน 2–8 คน':'กติกาของห้อง'}</span><h2 id="home-dialog-title">{homePanel==='mode'?'วันนี้เล่นโหมดไหนดี?':modeLabel(draftSettings.mode)}</h2></div>
          <button type="button" className="custom-popup-close" aria-label="ปิดตัวเลือก" data-initial-focus onClick={closeCustomDialog}>×</button>
        </div>
        {homePanel==='mode'?<GameModePicker mode={draftSettings.mode} onChange={value=>{updateRoomSetting('mode',value);closeCustomDialog();}} disabled={working}/>:<div className="settings-grid">{settingFields}</div>}
        <p className="custom-popup-footnote">{homePanel==='mode'?'เลือกโหมดที่ชอบ แล้วดูภาพวิธีเล่นด้วยกันในห้อง':'ปรับได้ก่อนเริ่มเกม ทุกคนจะเห็นกติกาเดียวกัน'}</p>
      </section>
    </div>:null}
    {help?<GameHelp initialMode={game?.settings.mode||draftSettings.mode} dialogRef={dialogRef} onClose={closeCustomDialog}/>:null}
  </div>;
}
createRoot(document.getElementById('root')!).render(<StrictMode><App/></StrictMode>);
