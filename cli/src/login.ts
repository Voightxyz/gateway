import type { Env } from './config.js'

export type LoginContext = {
  base: string
  env: Env
  output: NodeJS.WriteStream
}

/** Browser sign-in: returns this computer's new Voight key. */
export async function browserLogin(_ctx: LoginContext): Promise<string> {
  throw new Error('Browser sign-in is not available in this build. Set VOIGHT_API_KEY to a key from dashboard.voight.xyz/router/keys.')
}
