import { getSupabaseAccessToken } from "./supabaseRecords";

export function installSupabaseApiAuth() {
  if (typeof window === "undefined" || (window as any).__nexoviraApiAuthInstalled) return;
  (window as any).__nexoviraApiAuthInstalled = true;
  const originalFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    let isApi = false;
    try { const url = new URL(rawUrl, window.location.origin); isApi = url.origin === window.location.origin && (url.pathname === "/api" || url.pathname.startsWith("/api/")); } catch { /* leave non-URL requests unchanged */ }
    if (!isApi) return originalFetch(input, init);
    const token = getSupabaseAccessToken();
    if (!token) return originalFetch(input, init);
    const headers = new Headers(input instanceof Request ? input.headers : undefined);
    new Headers(init?.headers || {}).forEach((value, key) => headers.set(key, value));
    if (!headers.has("Authorization")) headers.set("Authorization", "Bearer " + token);
    return originalFetch(input, { ...init, headers });
  };
}
