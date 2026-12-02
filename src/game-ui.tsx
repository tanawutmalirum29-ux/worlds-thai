import { useState, type RefObject } from "react";
import type { GameMode } from "../amplify/functions/game/logic.ts";
import {
  GAME_DICTIONARY_NOTE,
  GAME_MODE_CONTENT,
  GAME_MODES,
  QUICK_START_STEPS,
  RARITY_NOTE,
} from "./game-content.ts";

const MODE_SYMBOLS: Record<GameMode, string> = {
  letter: "ก",
  category: "▦",
  tail: "↗",
};

/** The same mode definitions are used for setup, help and the in-game rules. */
export function GameModePicker({
  mode = "letter",
  onChange,
  label = "เลือกโหมดเกม",
}: {
  mode?: GameMode;
  onChange: (mode: GameMode) => void;
  label?: string;
}) {
  return (
    <div className="game-mode-picker" role="group" aria-label={label}>
      {GAME_MODES.map((value) => (
        <button
          key={value}
          type="button"
          className={`game-mode-option${mode === value ? " active" : ""}`}
          aria-pressed={mode === value}
          onClick={() => onChange(value)}
        >
          <span
            className={`mode-symbol mode-symbol-${value}`}
            aria-hidden="true"
          >
            {MODE_SYMBOLS[value]}
          </span>
          <span className="mode-option-copy">
            <strong>{GAME_MODE_CONTENT[value].label}</strong>
            <small>{GAME_MODE_CONTENT[value].tagline}</small>
          </span>
          <span className="mode-check" aria-hidden="true">
            {mode === value ? "✓" : ""}
          </span>
        </button>
      ))}
    </div>
  );
}

export function ModePreview({ mode = "letter" }: { mode?: GameMode }) {
  const content = GAME_MODE_CONTENT[mode];
  return (
    <div className="mode-preview" aria-live="polite" aria-atomic="true">
      <p>{content.description}</p>
      <div className="mode-example">
        <span>ตัวอย่าง</span> {content.example}
      </div>
    </div>
  );
}

export function WelcomeIntro() {
  return (
    <section className="welcome-copy" aria-labelledby="welcome-title">
      <div className="eyebrow">
        <span className="eyebrow-line" />
        เกมคำไทยสำหรับแก๊งเพื่อน
      </div>
      <h1 id="welcome-title">
        คิดให้ไว
        <br />
        <span>สนุกได้ทั้งวง.</span>
      </h1>
      <p className="lead">
        ชวนเพื่อนมาแข่งคิดคำไทย เลือกโหมดที่ชอบ
        <br className="desktop-break" /> แล้วดูว่าใครจะเป็นคนคำไวของวง
      </p>
      <div className="word-playground" aria-hidden="true">
        <div className="playground-caption">
          <span>คำถูก ไม่ซ้ำ รับไปเลย +2</span>
          <span>✦</span>
        </div>
        <div className="playground-letter">
          <b>ก</b>
          <span>ก ไก่</span>
        </div>
        <div className="playground-answers">
          <div className="playground-answer">
            <small>สัตว์</small>
            <strong>กบ</strong>
            <span>+2</span>
          </div>
          <div className="playground-answer">
            <small>ผลไม้</small>
            <strong>กล้วย</strong>
            <span>+2</span>
          </div>
          <div className="playground-answer">
            <small>สิ่งของ</small>
            <strong>กรรไกร</strong>
            <span>+2</span>
          </div>
        </div>
        <span className="playground-spark">✳</span>
      </div>
      <div className="home-steps" aria-label="เริ่มเล่นในสามขั้นตอน">
        {QUICK_START_STEPS.map((step, index) => (
          <div key={step.title}>
            <span>{String(index + 1).padStart(2, "0")}</span>
            <strong>{step.title}</strong>
          </div>
        ))}
      </div>
    </section>
  );
}

export function GameHelp({
  initialMode = "letter",
  dialogRef,
  onClose,
}: {
  initialMode?: GameMode;
  dialogRef: RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<GameMode>(initialMode);
  const content = GAME_MODE_CONTENT[mode];
  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="help-modal"
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="help-title"
        aria-describedby="help-intro"
        tabIndex={-1}
      >
        <button
          type="button"
          className="modal-close"
          data-initial-focus
          aria-label="ปิดวิธีเล่น"
          onClick={onClose}
        >
          ×
        </button>
        <div className="eyebrow tiny">เริ่มสนุกได้ในไม่กี่ขั้นตอน</div>
        <h2 id="help-title">เล่นคำไว ยังไงดี?</h2>
        <p id="help-intro" className="help-intro">
          เล่นกับเพื่อน 2–8 คน คนหนึ่งสร้างห้อง ที่เหลือเลือกเข้าห้องเดียวกัน
          แล้วให้เจ้าของห้องกดเริ่ม
        </p>
        <GameModePicker mode={mode} onChange={setMode} label="ดูวิธีเล่นแต่ละโหมด" />
        <div className="help-example">
          <strong>{content.label}</strong>
          <p>{content.description}</p>
          <span>{content.example}</span>
        </div>
        <ol className="help-steps">
          {content.instructions.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <div
          className="help-scoring"
          aria-label={mode === "tail" ? "การตัดสินผล" : "การคิดคะแนน"}
        >
          {content.scoring.map((row) => (
            <div className="help-score-row" key={row.label}>
              <span>{row.label}</span>
              <strong>{row.value}</strong>
            </div>
          ))}
        </div>
        {mode !== "tail" ? <p className="rules-note">{RARITY_NOTE}</p> : null}
        <p className="help-note">{GAME_DICTIONARY_NOTE}</p>
        <p className="help-start-note">
          จบเกมแล้วอยากเล่นต่อ? เมื่อทุกคนกด “เล่นอีกครั้ง” จะกลับห้องเดิมพร้อมการตั้งค่าเดิม
        </p>
        <button type="button" className="primary-btn" onClick={onClose}>
          พร้อมแล้ว ไปเล่นกัน <span aria-hidden="true">→</span>
        </button>
      </section>
    </div>
  );
}

export function RulesCard({
  mode = "letter",
  onHelp,
}: {
  mode?: GameMode;
  onHelp: (button: HTMLButtonElement) => void;
}) {
  const content = GAME_MODE_CONTENT[mode];
  return (
    <section className="rules-card" aria-labelledby="rules-title">
      <h3 id="rules-title">
        {mode === "tail" ? "ต่อคำให้ถูก อยู่ให้ถึงท้าย" : "คำที่ใช่ ได้กี่คะแนน?"}
      </h3>
      {content.scoring.map((row) => (
        <div className="rules-score-row" key={row.label}>
          <span>{row.label}</span>
          <strong>{row.value}</strong>
        </div>
      ))}
      <p className="rules-note">
        {mode === "tail"
          ? "ใช้พยัญชนะต้นของพยางค์ท้ายต่อคำ ไม่ใช่ตัวอักษรตัวสุดท้าย"
          : RARITY_NOTE}
      </p>
      <button
        type="button"
        className="text-btn"
        onClick={(event) => onHelp(event.currentTarget)}
      >
        ดูวิธีเล่น{content.label} <span aria-hidden="true">↗</span>
      </button>
    </section>
  );
}

export function ConnectionStatus({
  status,
}: {
  status: "loading" | "ready" | "error";
}) {
  const label =
    status === "ready"
      ? "พร้อมเล่นออนไลน์"
      : status === "loading"
        ? "กำลังเชื่อมต่อ"
        : "ยังเชื่อมต่อไม่ได้";
  return (
    <span className={`live-pill connection-${status}`} role="status">
      <span className="live-dot" aria-hidden="true" />
      {label}
    </span>
  );
}

type ScoreboardPlayer = { id: string; name: string; score: number };

/** Competition ranks keep tied winners consistent on the podium and sidebar. */
function scoreRank(players: ScoreboardPlayer[], score: number) {
  return players.findIndex(player => player.score === score) + 1;
}

export function FinalPodium({ players, me }: { players: ScoreboardPlayer[]; me: string }) {
  return <div className="final-podium">{players.map(player => {
    const rank = scoreRank(players, player.score);
    return <div className={`final-player${rank === 1 ? ' is-winner' : ''}`} key={player.id}>
      <span aria-label={`อันดับ ${rank}`}>{rank === 1 ? '♛' : `#${rank}`}</span>
      <b>{player.name}{player.id === me ? ' (คุณ)' : ''}</b>
      <strong>{player.score} <small>คะแนน</small></strong>
    </div>;
  })}</div>;
}

type ScoreboardTail = {
  currentId: string;
  eliminated: Record<
    string,
    { place: number; reason: "timeout" | "repeat" | "left" }
  >;
};

export function Scoreboard({
  players,
  me,
  ownerId,
  phase,
  isTail,
  tail,
}: {
  players: ScoreboardPlayer[];
  me: string;
  ownerId: string;
  phase: "lobby" | "playing" | "review" | "final";
  isTail: boolean;
  tail?: ScoreboardTail;
}) {
  const inLobby = phase === "lobby";
  return (
    <section className="score-card" aria-labelledby="scoreboard-title">
      <div className="sidebar-title">
        <span className="sidebar-icon" aria-hidden="true">
          {inLobby ? "◉" : "♛"}
        </span>
        <div>
          <h3 id="scoreboard-title">
            {inLobby ? "เพื่อนในห้อง" : isTail ? "ใครยังอยู่ในวง" : "ตารางคะแนน"}
          </h3>
          <p>
            {inLobby
              ? `${players.length} / 8 คน · เริ่มได้เมื่อมี 2 คน`
              : isTail
                ? "คนสุดท้ายที่ยังอยู่เป็นผู้ชนะ"
                : "คะแนนรวมทุกคนในห้อง"}
          </p>
        </div>
      </div>
      <ol className="score-list">
        {players.map((player, index) => {
          const eliminated = tail?.eliminated[player.id];
          const rank = isTail
            ? eliminated?.place || 1
        : scoreRank(players, player.score);
          const detail = inLobby
            ? player.id === ownerId
              ? "เจ้าของห้อง"
              : "พร้อมร่วมสนุก"
            : isTail
              ? eliminated
                ? { timeout: "หมดเวลา", repeat: "ส่งคำซ้ำ", left: "ออกจากเกม" }[
                    eliminated.reason
                  ]
                : tail?.currentId === player.id && phase === "playing"
                  ? "กำลังตอบ"
                  : "ยังอยู่ในเกม"
              : `อันดับ ${rank}`;
          return (
            <li
              className={`score-player${player.id === me ? " its-you" : ""}`}
              key={player.id}
            >
              <span className={`avatar av${index % 5}`} aria-hidden="true">
                {player.name.charAt(0)}
              </span>
              <div className="player-info">
                <b>
                  {player.name}
                  {player.id === me ? <small> คุณ</small> : null}
                </b>
                <span>{detail}</span>
              </div>
              {inLobby ? (
                <span className="ready-state" aria-label="อยู่ในห้อง">
                  ●
                </span>
              ) : (
                <strong>
                  {isTail
                    ? eliminated || phase === "final"
                      ? `#${rank}`
                      : "●"
                    : player.score}
                </strong>
              )}
            </li>
          );
        })}
      </ol>
      {inLobby && players.length < 8 ? (
        <div className="score-footer">
          ยังชวนเพื่อนได้อีก {8 - players.length} คน
        </div>
      ) : null}
    </section>
  );
}
