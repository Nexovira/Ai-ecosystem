import { AsyncLocalStorage } from "node:async_hooks";
const requestToken = new AsyncLocalStorage<string | null>();
export function withSupabaseRequestToken<T>(token: string | null, next: () => T): T { return requestToken.run(token, next); }
export function getSupabaseRequestToken() { return requestToken.getStore() ?? null; }
