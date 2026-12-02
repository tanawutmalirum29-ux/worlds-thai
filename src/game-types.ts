import type { GameSettings, History, TailMatch } from '../amplify/functions/game/logic.ts';
import type { PartySnapshot } from '../amplify/functions/game/party-types.ts';

export type { GameSettings };
export type Player = { id: string; name: string; score: number };
export type PublicRoom = {
  roomId: string;
  hostName: string;
  playerCount: number;
  createdAt: number;
  settings: GameSettings;
};

/** The browser only models the viewer-safe projection returned by the server. */
export type Game = {
  roomId: string;
  phase: 'lobby' | 'playing' | 'review' | 'final';
  round: number;
  letter: string;
  topicCategory?: string;
  categories: string[];
  deadline: number;
  countdown: number;
  players: Player[];
  submitted: string[];
  maskedAnswers?: Record<string, Record<string, string>>;
  history: History[];
  revision: number;
  ownerId: string;
  settings: GameSettings;
  you?: string;
  skipVotes?: string[];
  rematchVotes?: string[];
  timeRush?: { start: number; ends: number; from: number };
  serverNow?: number;
  tail?: TailMatch;
  party?: PartySnapshot;
  tutorialKey?: string;
  readyPlayerIds?: string[];
};
