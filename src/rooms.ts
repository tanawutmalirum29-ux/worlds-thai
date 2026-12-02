import type { GameSettings } from "../amplify/functions/game/logic.ts";

/** AppSync AWSJSON input variables require JSON strings rather than JS objects. */
export function encodeGamePayload(answers?:Record<string,string>, settings?:GameSettings) {
  return {
    ...(answers!==undefined?{answers:JSON.stringify(answers)}:{}),
    ...(settings!==undefined?{settings:JSON.stringify(settings)}:{})
  };
}
