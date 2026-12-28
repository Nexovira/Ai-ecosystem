import { AsyncLocalStorage } from "node:async_hooks";
const requestToken = new AsyncLocalStorage<string | null>();
export function withSupabaseRequestToken(token: string | null, next: () => void) { requestToken.run(token, next); }
export function getSupabaseRequestToken() { return requestToken.getStore() ?? null; }
