/** Serializable contracts for the five simultaneous party modes. */
export const PARTY_MODES = ['bingo', 'forbidden', 'detective', 'matching', 'challenge'] as const;
export type PartyMode = typeof PARTY_MODES[number];
export type ChallengeTarget = 3 | 5 | 7;
export type DetectiveStage = 1 | 2 | 3;
export type PartySlot = { id: string; category: string; letter?: string };
export type DetectiveClue = { stage: DetectiveStage; text: string };
export type DetectiveGuess = { stage: DetectiveStage; word: string; correct: boolean; points: number };
export type PartyAnswerFeedback = { status: 'empty' | 'accepted' | 'invalid'; message: string };
export type PartyResult = {
  mode: PartyMode;
  slots: PartySlot[];
  maxAnswers: number;
  forbiddenLetter?: string;
  bonusPoints: Record<string, number>;
  lineCompletions?: Record<string, number[][]>;
  targets?: Record<string, ChallengeTarget>;
  secret?: string;
  clueGiverId?: string;
  clues?: DetectiveClue[];
  guesses?: Record<string, DetectiveGuess[]>;
};
/** Internal persisted state. Never spread this object into an API response. */
export type PartyState = {
  mode: PartyMode;
  slots: PartySlot[];
  maxAnswers: number;
  forbiddenLetter?: string;
  targets: Record<string, ChallengeTarget>;
  detective?: {
    clueGiverId: string;
    stage: DetectiveStage;
    clues: DetectiveClue[];
    secret: string;
    guesses: Record<string, DetectiveGuess[]>;
    solved: Record<string, number>;
  };
  result?: PartyResult;
};
/** Only the authenticated viewer's input and role-specific secrets are included. */
export type PartySnapshot = {
  mode: PartyMode;
  slots: PartySlot[];
  maxAnswers: number;
  forbiddenLetter?: string;
  myAnswers: Record<string, string>;
  myTarget?: ChallengeTarget;
  detective?: {
    clueGiverId: string;
    stage: DetectiveStage;
    clues: DetectiveClue[];
    secret?: string;
    solvedIds: string[];
    myGuesses: DetectiveGuess[];
  };
  result?: PartyResult;
};
export function isPartyMode(mode: unknown): mode is PartyMode {
  return typeof mode === 'string' && (PARTY_MODES as readonly string[]).includes(mode);
}
