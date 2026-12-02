import { useId, type ReactNode } from "react";
import type { GameMode } from "../amplify/functions/game/logic.ts";
import { GAME_MODE_CONTENT } from "./game-content.ts";
import "./game-tutorial.css";

function CheckMark() {
  return <svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="m4 10 4 4 8-8" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

function ArrowMark() {
  return <svg className="tutorial-arrow" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 12h15m-6-6 6 6-6 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

function WordRows() {
  return <div className="tutorial-letter-demo">
    <div className="tutorial-letter-tile"><small>เริ่มด้วย</small><b>ก</b><span>ก ไก่</span></div>
    <div className="tutorial-word-rows">
      {[['สัตว์', 'กบ'], ['ผลไม้', 'กล้วย'], ['สิ่งของ', 'กรรไกร']].map(([category, word]) =>
        <div className="tutorial-word-row" key={category}><small>{category}</small><strong>{word}</strong><span className="tutorial-check"><CheckMark /></span></div>
      )}
    </div>
    <div className="tutorial-demo-status"><CheckMark /><span>บันทึกคำตอบแล้ว</span></div>
  </div>;
}

function CategoryCards() {
  return <div className="tutorial-category-demo">
    <div className="tutorial-demo-heading"><span>หมวดประจำรอบ</span><strong>สัตว์</strong></div>
    <div className="tutorial-category-cards">
      {[['ก', 'กบ'], ['ช', 'ช้าง'], ['ม', 'แมว']].map(([letter, word]) =>
        <div className="tutorial-category-card" key={letter}><span>{letter}</span><small>พิมพ์คำ</small><strong>{word}</strong><CheckMark /></div>
      )}
    </div>
    <div className="tutorial-demo-status"><CheckMark /><span>หมวดเดียวกัน · คนละอักษร</span></div>
  </div>;
}

function TailChain() {
  return <div className="tutorial-tail-demo">
    <div className="tutorial-demo-heading"><span>จากคำของคุณ</span><strong>สู่ตาของเพื่อน</strong></div>
    <div className="tutorial-chain-cards">
      <div className="tutorial-chain-word"><small>คำที่ส่ง</small><b>การกระ<span>ทำ</span></b><span className="tutorial-demo-action">ส่งคำ <ArrowMark /></span></div>
      <ArrowMark />
      <div className="tutorial-chain-next"><small>เริ่มด้วย</small><b>ท</b><span>จาก “ทำ”</span></div>
    </div>
    <div className="tutorial-chain-footnote"><span>คำซ้ำ ✕</span><span>ทันเวลา ✓</span></div>
  </div>;
}

const BINGO_EXAMPLE = [
  { category: "สัตว์ · ก", word: "กบ" },
  { category: "ผลไม้ · ก", word: "กล้วย" },
  { category: "สิ่งของ · ก", word: "กรรไกร" },
  { category: "อาหาร · ต", word: "" },
  { category: "สัตว์ · ม", word: "แมว" },
  { category: "พืช · พ", word: "" },
  { category: "อาชีพ · น", word: "" },
  { category: "สัตว์ · ช", word: "ช้าง" },
  { category: "กีฬา · ว", word: "" },
] as const;

function BingoBoard() {
  return <div className="tutorial-bingo-demo">
    <div className="tutorial-demo-heading"><strong>เลือกแล้ว 5 / 5 ช่อง</strong><span>กระดาน 3×3</span></div>
    <div className="tutorial-bingo-board">
      {BINGO_EXAMPLE.map((cell, index) => <div key={index} className={`tutorial-bingo-cell${cell.word ? ' tutorial-bingo-selected' : ''}`}>
        <small>{cell.category}</small><b>{cell.word || '—'}</b>
        {cell.word ? <span className="tutorial-bingo-dot" /> : null}
      </div>)}
    </div>
    <div className="tutorial-bingo-result"><span>แถวบน + คอลัมน์กลาง</span><strong>2 แนว <span>+6</span></strong></div>
  </div>;
}

function ForbiddenWords() {
  return <div className="tutorial-forbidden-demo">
    <div className="tutorial-demo-heading"><strong>หมวดสัตว์</strong><span>ตอบได้ 3 คำ</span></div>
    <div className="tutorial-ban-heading"><span>ห้ามมีอักษรนี้</span><span className="tutorial-banned-letter">ม<svg viewBox="0 0 52 52" fill="none"><circle cx="26" cy="26" r="23" /><path d="m9 43 34-34" /></svg></span></div>
    <div className="tutorial-verdict-cards">
      <div className="tutorial-verdict valid"><b>กบ</b><span><CheckMark />ใช้ได้</span></div>
      <div className="tutorial-verdict invalid"><b>แ<em>ม</em>ว</b><span><span className="tutorial-cross">×</span>มี ม ใช้ไม่ได้</span></div>
    </div>
  </div>;
}

function DetectiveClues() {
  return <div className="tutorial-detective-demo">
    <div className="tutorial-demo-heading"><strong>เบาะแสที่ 1 / 3</strong><span>ทายถูก +3</span></div>
    <div className="tutorial-clue-flow">
      <div className="tutorial-secret-card"><small>คนใบ้เห็น</small><b>กบ</b><span>คำลับ</span></div>
      <ArrowMark />
      <div className="tutorial-clue-bubble"><small>คำใบ้ให้เพื่อน</small><p>กระโดดเก่ง<br />อยู่ได้ทั้งบกและน้ำ</p></div>
    </div>
    <div className="tutorial-guess-row"><span>คุณทาย</span><strong>กบ</strong><span className="tutorial-demo-action">ส่งคำทาย <ArrowMark /></span></div>
    <div className="tutorial-stage-points"><span className="active">ช่วง 1 <b>+3</b></span><span>ช่วง 2 <b>+2</b></span><span>ช่วง 3 <b>+1</b></span></div>
  </div>;
}

function MatchingCards() {
  return <div className="tutorial-matching-demo">
    <div className="tutorial-demo-heading"><strong>สัตว์ · ก</strong><span>เปิดพร้อมกัน</span></div>
    <div className="tutorial-matching-cards">
      <div className="tutorial-match-card"><small>คำของคุณ</small><b>กบ</b><span>+1</span></div>
      <span className="tutorial-match-link">=</span>
      <div className="tutorial-match-card"><small>คำของเพื่อน</small><b>กบ</b><span>+1</span></div>
    </div>
    <div className="tutorial-demo-status"><CheckMark /><span>ใจตรงกันกับเพื่อน 1 คน = +1</span></div>
  </div>;
}

function ChallengeTarget() {
  return <div className="tutorial-challenge-demo">
    <div className="tutorial-demo-heading"><strong>หมวดสัตว์</strong><span>เลือกเป้าก่อนตอบ</span></div>
    <div className="tutorial-targets">
      {[3, 5, 7].map(target => <span className={target === 5 ? 'selected' : ''} key={target}><b>{target}</b> คำ{target === 5 ? <CheckMark /> : null}</span>)}
    </div>
    <div className="tutorial-target-progress"><span>เป้าของคุณ <b>5 คำ</b></span><strong>3 / 5</strong></div>
    <div className="tutorial-progress-slots">{[1, 2, 3, 4, 5].map(slot => <span key={slot} className={slot <= 3 ? 'filled' : ''}>{slot <= 3 ? <CheckMark /> : slot}</span>)}</div>
    <div className="tutorial-target-bonus"><span>ตอบถูกครบ 5 คำ</span><strong>โบนัส +4</strong></div>
  </div>;
}

/** An illustrative example only; actual game actions live in the play views. */
export function ModeIllustration({ mode }: { mode: GameMode }) {
  const scenes = {
    letter: <WordRows />,
    category: <CategoryCards />,
    tail: <TailChain />,
    bingo: <BingoBoard />,
    forbidden: <ForbiddenWords />,
    detective: <DetectiveClues />,
    matching: <MatchingCards />,
    challenge: <ChallengeTarget />,
  } satisfies Record<GameMode, ReactNode>;
  return <div className={`mode-illustration mode-illustration-${mode}`} role="img" aria-label={GAME_MODE_CONTENT[mode].tutorial.illustrationLabel}>
    <div aria-hidden="true" className="tutorial-scene">{scenes[mode]}</div>
  </div>;
}

/** A compact, accessible three-step guide shared by lobby and help. */
export function GameTutorial({ mode, compact = false }: { mode: GameMode; compact?: boolean }) {
  const titleId = useId();
  const content = GAME_MODE_CONTENT[mode];
  return <section className={`game-tutorial${compact ? ' game-tutorial-compact' : ''}`} data-mode={mode} aria-labelledby={titleId}>
    <header className="tutorial-heading"><span className="tutorial-kicker">ดูภาพแล้วเริ่มเล่นได้เลย</span><h3 id={titleId}>วิธีเล่น{content.label}</h3><p>{content.tutorial.actionLabel}</p></header>
    <div className="tutorial-body">
      <figure className="tutorial-figure"><ModeIllustration mode={mode} /><figcaption>ภาพตัวอย่างการเล่น</figcaption></figure>
      <ol className="tutorial-steps">{content.tutorial.steps.map((step, index) => <li key={step.title}><span className="tutorial-step-number" aria-hidden="true">{index + 1}</span><div><h4>{step.title}</h4><p>{step.description}</p></div></li>)}</ol>
    </div>
    <div className="tutorial-scoring" aria-label="กติกาคะแนน">{content.scoring.map(score => <div key={score.label}><span>{score.label}</span><strong>{score.value}</strong></div>)}</div>
    <p className="tutorial-note">{content.tutorial.note}</p>
  </section>;
}
