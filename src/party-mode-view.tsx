import { useEffect, useId, useMemo, useRef, useState, type RefObject } from 'react';
import { CATEGORIES, type History } from '../amplify/functions/game/logic.ts';
import { BINGO_LINES, CHALLENGE_BONUSES, checkPartyAnswer } from '../amplify/functions/game/party-modes.ts';
import type { ChallengeTarget, PartySnapshot, PartySlot } from '../amplify/functions/game/party-types.ts';
import { CATEGORY_PREFIX_HINTS } from './category-hints.ts';
import { GAME_MODE_CONTENT } from './game-content.ts';
import type { Player } from './game-types.ts';
import './party-mode.css';

const CATEGORY_NAMES: Record<string, string> = Object.fromEntries(CATEGORIES);
const categoryName = (category: string) => CATEGORY_NAMES[category] || category;
type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';
type PartyProps = {
  party: PartySnapshot;
  round: number;
  me: string;
  players: Player[];
  remaining: number;
  seconds: number;
  answers: Record<string, string>;
  onChange: (slot: string, value: string) => void;
  onFlush: () => void;
  saveStatus: SaveStatus;
  onAction: (action: string, values: Record<string, string>) => Promise<void>;
  bannerRef: RefObject<HTMLDivElement | null>;
  firstInputRef: RefObject<HTMLElement | null>;
};

function SaveNotice({ status }: { status: SaveStatus }) {
  return <div className={`party-save autosave-${status}`} role="status" aria-live="polite">
    {status === 'saving' ? 'กำลังบันทึก…' : status === 'saved' ? '✓ บันทึกคำตอบแล้ว' : status === 'error'
      ? 'ยังบันทึกไม่สำเร็จ กำลังลองเชื่อมต่อใหม่' : 'พิมพ์แล้วบันทึกอัตโนมัติ ไม่ต้องกดส่ง'}
  </div>;
}

function PartyTimer({ remaining, seconds, waitingLabel = 'กำลังสรุปผล' }: Pick<PartyProps, 'remaining' | 'seconds'> & { waitingLabel?: string }) {
  return <div className={`party-timer${remaining <= 5 ? ' is-urgent' : ''}`} aria-label={`เหลือ ${remaining} วินาที`}>
    <span>{remaining ? 'เวลาที่เหลือ' : waitingLabel}</span><strong>{remaining}<small> วิ</small></strong>
    <div className="party-timer-track"><i style={{ width: `${Math.min(100, remaining / seconds * 100)}%` }} /></div>
  </div>;
}

function InitialHint({ category }: { category: string }) {
  const hint = CATEGORY_PREFIX_HINTS[category];
  return hint ? <p className="party-initial-hint">ไม่นับ “{hint.prefix}” นำหน้า · ดูอักษรขึ้นต้นจากชื่อ{hint.generic}ที่เฉพาะเจาะจง</p> : null;
}

function WordField({ party, slot, answers, onChange, onFlush, disabled, index, firstInputRef }: {
  party: PartySnapshot; slot: PartySlot; answers: Record<string, string>;
  onChange: PartyProps['onChange']; onFlush: () => void; disabled: boolean; index: number;
  firstInputRef?: PartyProps['firstInputRef'];
}) {
  const feedback = checkPartyAnswer(party, slot.id, answers[slot.id], answers);
  const id = useId();
  return <label className={`party-word-field is-${feedback.status}`} ref={element => { if (firstInputRef) firstInputRef.current = element; }}>
    <span className="party-word-number">{index + 1}</span>
    <span className="party-word-input"><span className="party-field-label">{party.mode === 'matching' ? 'คำที่คิดว่าเพื่อนจะตอบ' : `คำที่ ${index + 1}`}</span>
      <input value={answers[slot.id] || ''} maxLength={48} disabled={disabled} data-party-slot={slot.id}
        autoComplete="off" autoCorrect="off" spellCheck={false} enterKeyHint="done"
        aria-label={party.mode === 'matching' ? 'คำที่คิดว่าเพื่อนจะตอบ' : `คำตอบที่ ${index + 1}`}
        aria-invalid={feedback.status === 'invalid'} aria-describedby={id}
        placeholder={slot.letter ? `คำขึ้นต้นด้วย ${slot.letter}` : `คำหมวด${categoryName(slot.category)}`}
        onChange={event => onChange(slot.id, event.target.value)} onBlur={onFlush} />
      <span className="party-word-feedback" id={id}>{feedback.message}</span>
    </span>
    <span className="party-word-mark" aria-hidden="true">{feedback.status === 'accepted' ? '✓' : feedback.status === 'invalid' ? '!' : '·'}</span>
  </label>;
}

/** Each mode has its own controls; only dictionary checks and saving are shared. */
export function PartyModeView(props: PartyProps) {
  const { party, remaining, seconds, answers, onChange, onFlush, firstInputRef } = props;
  const [selectedId, setSelectedId] = useState(party.slots[0]?.id || '');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const requestInFlight = useRef(false);
  const bingoInput = useRef<HTMLInputElement | null>(null);
  const filled = party.slots.filter(slot => answers[slot.id]?.trim()).length;
  const accepted = useMemo(() => new Set(party.slots.filter(slot =>
    checkPartyAnswer(party, slot.id, answers[slot.id], answers).status === 'accepted').map(slot => slot.id)), [party, answers]);
  const lines = party.mode === 'bingo' ? BINGO_LINES.filter(line => line.every(index => accepted.has(party.slots[index]?.id))) : [];
  const highlighted = new Set<number>(lines.flatMap(line => [...line]));
  const slot = party.slots.find(item => item.id === selectedId) || party.slots[0];
  const feedback = slot ? checkPartyAnswer(party, slot.id, answers[slot.id], answers) : undefined;
  const atLimit = party.mode === 'bingo' && filled >= party.maxAnswers && !answers[slot?.id]?.trim();
  const topic = party.slots[0]?.category || '';
  const content = GAME_MODE_CONTENT[party.mode];

  async function selectTarget(target: ChallengeTarget) {
    if (requestInFlight.current || !remaining || party.myTarget) return;
    requestInFlight.current = true; setPending(true); setError('');
    try { await props.onAction('challenge-target', { __round: String(props.round), target: String(target) }); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'เลือกเป้าหมายไม่สำเร็จ ลองใหม่อีกครั้ง'); }
    finally { requestInFlight.current = false; setPending(false); }
  }

  if (party.mode === 'detective' && party.detective) return <DetectiveView {...props} />;
  return <section className={`party-play party-${party.mode}`} aria-label={`เล่น${content.label}`}>
    <div className="party-banner" ref={props.bannerRef}>
      <div className="party-prompt"><span className="party-kicker">{content.label}</span>
        <h2>{party.mode === 'bingo' ? 'เลือก 5 ช่อง วางคำให้เป็นแนว' : categoryName(topic)}</h2>
        <p>{party.mode === 'bingo' ? 'ครบแนวนอน แนวตั้ง หรือแนวทแยง รับ +3 ต่อแนว' :
          party.mode === 'forbidden' ? 'ตอบ 3 คำ โดยไม่มีอักษรต้องห้ามอยู่ในคำ' :
          party.mode === 'matching' ? 'นึกคำเดียวกับเพื่อน แล้วเปิดพร้อมกัน' : 'เลือกเป้าหมาย แล้วเติมคำให้ครบก่อนหมดเวลา'}</p>
      </div>
      <PartyTimer remaining={remaining} seconds={seconds} />
    </div>

    <div className="party-start-anchor" ref={element => { firstInputRef.current = element; }} />
    {party.mode === 'bingo' ? <>
      <div className="party-section-heading"><h3>แตะช่องที่อยากตอบ</h3><span>{filled} / 5 ช่อง · {lines.length} แนว</span></div>
      <div className="bingo-board" role="group" aria-label="กระดานบิงโก 9 ช่อง">
        {party.slots.map((cell, index) => <button type="button" key={cell.id}
          className={`bingo-cell${selectedId === cell.id ? ' is-selected' : ''}${accepted.has(cell.id) ? ' is-correct' : ''}${highlighted.has(index) ? ' in-line' : ''}`}
          aria-pressed={selectedId === cell.id} data-bingo-slot={cell.id}
          aria-label={`ช่อง ${index + 1} ${categoryName(cell.category)} อักษร ${cell.letter}${answers[cell.id] ? ` คำตอบ ${answers[cell.id]}` : ' ยังไม่ตอบ'}`}
          onClick={() => {
            setSelectedId(cell.id);
            requestAnimationFrame(() => {
              const input = bingoInput.current;
              input?.focus({ preventScroll: true });
              input?.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
            });
          }}>
          <span className="bingo-category">{categoryName(cell.category)}</span><strong>{cell.letter}</strong>
          <span className="bingo-word">{answers[cell.id] || 'แตะเพื่อตอบ'}</span>
          {accepted.has(cell.id) ? <span className="bingo-valid" aria-hidden="true">✓</span> : null}
        </button>)}
      </div>
      {slot ? <div className={`bingo-editor is-${feedback?.status}`}>
        <div><label htmlFor="bingo-answer">ช่อง {party.slots.indexOf(slot) + 1} · {categoryName(slot.category)} · ขึ้นต้นด้วย <b>{slot.letter}</b></label>
          {answers[slot.id] ? <button type="button" className="party-clear" onClick={() => { onChange(slot.id, ''); bingoInput.current?.focus(); }} disabled={!remaining}>ลบคำช่องนี้</button> : null}</div>
        <input id="bingo-answer" ref={bingoInput} value={answers[slot.id] || ''} maxLength={48} data-party-slot={slot.id}
          autoComplete="off" autoCorrect="off" spellCheck={false} aria-label="คำตอบในช่องบิงโกที่เลือก"
          aria-describedby="bingo-feedback" aria-invalid={feedback?.status === 'invalid'}
          disabled={!remaining || atLimit} placeholder={atLimit ? 'ครบ 5 ช่องแล้ว' : `คำหมวด${categoryName(slot.category)} ขึ้นต้น ${slot.letter}`}
          onChange={event => onChange(slot.id, event.target.value)} onBlur={onFlush} />
        <p id="bingo-feedback">{atLimit ? 'เลือกช่องที่ตอบแล้วและลบคำออกก่อน จึงเปลี่ยนไปตอบช่องใหม่ได้' : feedback?.message}</p>
      </div> : null}
      {slot ? <InitialHint category={slot.category} /> : null}
      <p className="party-context-note">สีเขียวคือคำที่ผ่านการตรวจ แนวที่ครบจะไฮไลต์ไว้ให้ · ทุกคนได้กระดานเดียวกันและคิดคะแนนเมื่อหมดเวลา</p>
    </> : null}

    {party.mode === 'forbidden' ? <div className="forbidden-rule"><span>อักษรต้องห้าม</span><strong>{party.forbiddenLetter}</strong><p>ห้ามมี <b>“{party.forbiddenLetter}”</b> ในคำที่พิมพ์<br />ตอบคำไม่ซ้ำตัวเองได้ 3 คำ</p></div> : null}
    {party.mode === 'matching' ? <div className="matching-prompt"><span className="matching-letter">{party.slots[0]?.letter}</span><div><strong>{categoryName(topic)}ที่ขึ้นต้นด้วย {party.slots[0]?.letter}</strong><p>คำแรกที่เพื่อนน่าจะนึกถึง คือคำไหน?</p></div><span aria-hidden="true">♡</span></div> : null}
    {party.mode === 'challenge' && !party.myTarget ? <div className="challenge-targets">
      <h3>คุณคิดได้กี่คำ?</h3><p>เลือกครั้งเดียวต่อรอบ เวลาเดินต่อระหว่างเลือก</p>
      <div className="target-options" role="group" aria-label="เลือกเป้าหมายจำนวนคำ">
        {([3, 5, 7] as const).map(target => <button type="button" key={target} disabled={pending || !remaining}
          aria-label={`เลือกเป้าหมาย ${target} คำ`} onClick={() => void selectTarget(target)}>
          <span>{target === 3 ? 'ค่อย ๆ อุ่นเครื่อง' : target === 5 ? 'มั่นใจขึ้นอีกนิด' : 'จัดเต็ม!'}</span>
          <strong>{target}<small> คำ</small></strong><b>ครบรับโบนัส +{CHALLENGE_BONUSES[target]}</b>
        </button>)}
      </div>
      <p className="party-context-note">คำถูกได้คำละ +1 · ครบเป้าได้โบนัสเพิ่ม · ถ้าไม่ครบยังเก็บคะแนนคำที่ถูก</p>
    </div> : null}
    {party.mode === 'challenge' && party.myTarget ? <div className="challenge-progress" role="status">
      <div><strong>เป้าหมาย {party.myTarget} คำ</strong><span>คำถูก {accepted.size} / {party.myTarget} · โบนัสเมื่อครบ +{CHALLENGE_BONUSES[party.myTarget]}</span></div>
      <div className="challenge-progress-dots" aria-hidden="true">{Array.from({ length: party.myTarget }, (_, index) => <i className={index < accepted.size ? 'done' : ''} key={index}>✓</i>)}</div>
      <small>ยืนยันเป้าหมายแล้ว แก้คำตอบได้จนหมดเวลา</small>
    </div> : null}
    {party.mode === 'matching' ? <InitialHint category={topic} /> : null}
    {party.mode !== 'bingo' && (party.mode !== 'challenge' || party.myTarget) ? <div className="party-word-list">
      {party.slots.slice(0, party.mode === 'challenge' ? party.myTarget : party.slots.length).map((cell, index) => <WordField key={cell.id}
        party={party} slot={cell} index={index} answers={answers} onChange={onChange} onFlush={onFlush}
        disabled={!remaining} />)}
    </div> : null}
    {error ? <p className="error-message" role="alert">{error}</p> : null}
    {party.mode !== 'challenge' || party.myTarget ? <SaveNotice status={props.saveStatus} /> : null}
    <p className="party-privacy-note">คำตอบเห็นเฉพาะคุณระหว่างเล่น · เปิดคำตอบพร้อมคะแนนเมื่อจบรอบ</p>
  </section>;
}

function DetectiveView({ party, round, me, players, remaining, seconds, onAction, bannerRef, firstInputRef }: PartyProps) {
  const detective = party.detective!;
  const cluer = detective.clueGiverId === me;
  const [typed, setTyped] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const currentClue = detective.clues.find(clue => clue.stage === detective.stage);
  const ownGuess = detective.myGuesses.find(guess => guess.stage === detective.stage);
  const solved = detective.solvedIds.includes(me);
  const canSend = remaining > 0 && !sending && (cluer ? !currentClue : !!currentClue && !ownGuess && !solved);
  const cluerName = players.find(player => player.id === detective.clueGiverId)?.name || 'เพื่อน';
  useEffect(() => { setTyped(''); setError(''); }, [detective.stage]);
  useEffect(() => { if (currentClue && cluer || ownGuess || solved) setError(''); }, [currentClue, cluer, ownGuess, solved]);
  async function send() {
    if (!canSend || !typed.trim() || sendingRef.current) return;
    sendingRef.current = true; setSending(true); setError('');
    try {
      await onAction(cluer ? 'detective-clue' : 'detective-guess', {
        __round: String(round), __stage: String(detective.stage), [cluer ? 'text' : 'word']: typed.trim(),
      });
      setTyped('');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'ส่งไม่สำเร็จ ลองใหม่อีกครั้ง'); }
    finally { sendingRef.current = false; setSending(false); }
  }
  return <section className="party-play party-detective" aria-label="เล่นนักสืบคำ">
    <div className="party-banner" ref={bannerRef}>
      <div className="party-prompt"><span className="party-kicker">นักสืบคำ · {cluer ? 'คุณเป็นคนใบ้' : `${cluerName} เป็นคนใบ้`}</span>
        <h2>เบาะแสที่ {detective.stage} / 3</h2><p>หมวด{categoryName(party.slots[0].category)} · ทายถูกช่วงนี้ได้ +{4 - detective.stage}</p></div>
      <PartyTimer remaining={remaining} seconds={seconds} waitingLabel={detective.stage < 3 ? "รอเบาะแสถัดไป" : "กำลังเฉลยคำ"} />
    </div>
    <div className="party-start-anchor" ref={element => { firstInputRef.current = element; }} />
    <div className="detective-stage-track" aria-label="คะแนนแต่ละช่วง">{([1, 2, 3] as const).map(stage => <span key={stage} className={stage === detective.stage ? 'current' : stage < detective.stage ? 'passed' : ''}>เบาะแส {stage}<strong>+{4 - stage}</strong></span>)}</div>
    {cluer ? <div className="detective-secret"><span>คำลับ · คุณเห็นคนเดียว</span><strong>{detective.secret}</strong><p>บอกลักษณะหรือสิ่งที่เกี่ยวข้อง โดยไม่พิมพ์คำเฉลย</p></div> : null}
    <div className="detective-clues" aria-live="polite">
      {detective.clues.length ? detective.clues.map(clue => <div className="detective-clue" key={clue.stage}><span>เบาะแส {clue.stage}</span><p>“{clue.text}”</p></div>) : <div className="detective-wait"><span aria-hidden="true">?</span><p>{cluer ? 'เขียนเบาะแสแรกให้เพื่อนเริ่มทายกัน' : `รอ ${cluerName} ส่งเบาะแสแรก`}</p></div>}
    </div>
    {solved ? <div className="detective-feedback success" role="status"><strong>✓ ทายถูกแล้ว! +{detective.myGuesses.find(guess => guess.correct)?.points}</strong><p>เก็บคำตอบไว้ก่อน รอเพื่อนแล้วเฉลยพร้อมกัน</p></div> :
      ownGuess ? <div className="detective-feedback" role="status"><strong>คำทาย “{ownGuess.word}” ยังไม่ใช่</strong><p>{detective.stage < 3 ? 'รอเบาะแสถัดไป แล้วลองทายใหม่ได้อีก 1 ครั้ง' : 'รอเฉลยพร้อมกันเมื่อหมดเวลา'}</p></div> : null}
    <form className="detective-form" onSubmit={event => { event.preventDefault(); void send(); }}>
      <label htmlFor="detective-input">{cluer ? currentClue ? 'ส่งเบาะแสนี้แล้ว' : 'เขียนคำใบ้ให้เพื่อน' : solved ? 'คุณทายถูกแล้ว' : !currentClue ? 'รอเบาะแสของช่วงนี้' : ownGuess ? 'ใช้สิทธิ์ทายช่วงนี้แล้ว' : 'คิดว่าคำลับคืออะไร?'}</label>
      {cluer ? <textarea id="detective-input" value={typed} onChange={event => { setTyped(event.target.value); setError(''); }} maxLength={160}
        disabled={!canSend} aria-label="คำใบ้ให้เพื่อน" aria-describedby="detective-input-hint" placeholder="เช่น อยู่ได้ทั้งบกและน้ำ กระโดดเก่ง" rows={3} /> :
        <input id="detective-input" value={typed} onChange={event => { setTyped(event.target.value); setError(''); }} maxLength={48}
          disabled={!canSend} autoComplete="off" autoCorrect="off" spellCheck={false} aria-label="คำทายของคุณ" aria-describedby="detective-input-hint" placeholder="พิมพ์คำที่คิดว่าใช่"
          onKeyDown={event => { if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault(); }} />}
      <p id="detective-input-hint">{cluer ? 'ส่งได้ 1 เบาะแสต่อช่วง · ส่งแล้วแก้ไม่ได้' : 'ทายได้ 1 ครั้งต่อเบาะแส · คิดให้ดีก่อนส่ง'}</p>
      <button className="primary-btn" type="submit" disabled={!canSend || !typed.trim()}>{sending ? 'กำลังส่ง…' : cluer ? currentClue ? 'ส่งเบาะแสแล้ว' : 'ส่งคำใบ้' : solved ? 'ทายถูกแล้ว' : ownGuess ? 'รอเบาะแสถัดไป' : 'ส่งคำทาย'}</button>
    </form>
    {error ? <p className="error-message" role="alert">{error}</p> : null}
    <p className="party-privacy-note">ทายถูกแล้ว {detective.solvedIds.length} / {Math.max(0, players.length - 1)} คน · คนใบ้ได้โบนัสตามจำนวนเพื่อนที่ทายถูก สูงสุด +3</p>
  </section>;
}

/** Score explanations are built from the server result, never inferred from client drafts. */
export function PartyRoundReview({ round, me, remaining = 0, lastRound = false, compact = false }: {
  round: History; me: string; remaining?: number; lastRound?: boolean; compact?: boolean;
}) {
  const result = round.party;
  if (!result) return null;
  const entries = [...round.entries].sort((a, b) => b.points - a.points);
  const mine = entries.find(entry => entry.id === me);
  const bonus = result.bonusPoints[me] || 0;
  const content = GAME_MODE_CONTENT[result.mode];
  return <section className={`party-review${compact ? ' is-compact' : ''}`} aria-label={`ผลรอบ ${round.round} ${content.label}`}>
    {!compact ? <><span className="results-round">จบรอบที่ {round.round} · {content.label}</span><h2>{result.mode === 'matching' ? 'รอบนี้ ใจตรงกับใครบ้าง?' : result.mode === 'detective' ? 'คำลับรอบนี้คือ…' : 'คำที่คิด กลายเป็นคะแนนแล้ว'}</h2>
      <p className="party-next-round">{lastRound ? 'กำลังสรุปคะแนนรวม' : remaining ? `รอบถัดไปใน ${remaining} วินาที` : 'กำลังเตรียมรอบถัดไป'}</p></> : null}
    {result.secret ? <div className="detective-reveal"><span>คำเฉลย</span><strong>{result.secret}</strong></div> : null}
    {mine && !compact ? <div className="party-your-score"><div><span>คะแนนของคุณรอบนี้</span><strong>+{mine.points}</strong></div><p>{result.mode === 'bingo' ? `คำตอบ +${mine.points - bonus} · ครบ ${result.lineCompletions?.[me]?.length || 0} แนว +${bonus}` :
      result.mode === 'challenge' ? `คำถูก +${mine.points - bonus} · ${result.targets?.[me] ? `เป้า ${result.targets[me]} คำ` : 'ไม่ได้เลือกเป้า'} · โบนัส +${bonus}` :
      result.mode === 'detective' ? result.clueGiverId === me ? `โบนัสคนใบ้ +${bonus}` : mine.points ? 'ทายถูกตามช่วงเบาะแสที่ส่ง' : 'รอบหน้าได้ลองใหม่' :
      result.mode === 'matching' ? `ใจตรงกับเพื่อน ${mine.points} คน` : 'คำถูกไม่ซ้ำเพื่อน +2 · คำถูกซ้ำเพื่อน +1'}</p></div> : null}
    <div className="party-results-people">{entries.map(entry => {
      const rank = entries.findIndex(other => other.points === entry.points) + 1;
      const playerBonus = result.bonusPoints[entry.id] || 0;
      return <article className={`party-result-player${entry.id === me ? ' is-you' : ''}`} key={entry.id}>
        <div className="party-result-heading"><span className="party-result-rank">{rank}</span><strong>{entry.name}{entry.id === me ? ' (คุณ)' : ''}</strong><b>+{entry.points}</b></div>
        {result.mode === 'detective' ? result.clueGiverId === entry.id ? <p className="party-result-note">คนใบ้ · โบนัส +{playerBonus}</p> :
          <div className="party-result-words">{result.guesses?.[entry.id]?.length ? result.guesses[entry.id].map(guess => <span key={guess.stage} className={guess.correct ? 'scored' : 'unscored'}>เบาะแส {guess.stage}: {guess.word} <b>{guess.correct ? `+${guess.points}` : '0'}</b></span>) : <span className="unscored">ไม่ได้ส่งคำทาย</span>}</div> :
          <div className="party-result-words">{result.slots.filter(slot => entry.answers[slot.id]).map(slot => <span key={slot.id} className={(entry.perCategory[slot.id] || 0) > 0 ? 'scored' : 'unscored'}>
            {result.mode === 'bingo' ? <small>{categoryName(slot.category)} · {slot.letter}</small> : null}{entry.answers[slot.id]} <b>+{entry.perCategory[slot.id] || 0}</b>
          </span>)}{!Object.values(entry.answers).some(Boolean) ? <span className="unscored">ไม่ได้ตอบคำ</span> : null}</div>}
        {result.mode === 'bingo' ? <p className="party-result-note">ครบ {result.lineCompletions?.[entry.id]?.length || 0} แนว · โบนัส +{playerBonus}</p> : result.mode === 'challenge' ? <p className="party-result-note">{result.targets?.[entry.id] ? `เลือกเป้า ${result.targets[entry.id]} คำ` : 'ไม่ได้เลือกเป้า'} · โบนัส +{playerBonus}</p> : null}
      </article>;
    })}</div>
    {result.mode === 'detective' && result.clues?.length ? <details className="party-review-clues"><summary>ย้อนดูคำใบ้ทั้งรอบ</summary>{result.clues.map(clue => <p key={clue.stage}><b>เบาะแส {clue.stage}</b> {clue.text}</p>)}</details> : null}
    <p className="party-review-note">{result.mode === 'matching' ? 'คำเดียวกันได้คะแนนตามจำนวนเพื่อนที่ตอบตรงกัน คำที่ไม่มีคนตอบตรงกันได้ 0' : result.mode === 'detective' ? 'คะแนนคิดจากช่วงที่ทายถูก คนที่ทายถูกในช่วงเดียวกันได้คะแนนเท่ากัน' : 'คำที่ไม่ตรงโจทย์ ไม่มีในคลัง หรือซ้ำกับคำก่อนหน้าของตัวเอง ได้ 0 คะแนน'}</p>
  </section>;
}
