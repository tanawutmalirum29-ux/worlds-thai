import { applyAction, snapshot, type Match } from '../../amplify/functions/game/logic.ts';

/** Explicit fixture setup for tests whose subject is gameplay after onboarding. */
export function readyAll(match: Match, now: number): void {
  for (const player of [...match.players]) {
    applyAction(match, 'ready', player.id, now, '', { __tutorial: snapshot(match).tutorialKey }, match.settings);
  }
}
