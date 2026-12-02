import React, { createContext, useContext, useMemo, useState } from "react";
import { sessionAuthStore } from "../platform/storage/session-auth-store.ts";

interface AuthContextValue {
  apiKey: string;
  isAuthenticated: boolean;
  login: (apiKey: string) => void;
  logout: () => void;
  consumeAutoLoginRedirect: () => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);
let pendingAutoLoginRedirect = false;

/** Reads `?token=...` once on load, removes it from the address bar, and returns it. */
export function consumeUrlAuthToken(): string {
  if (typeof window === "undefined") return "";
  try {
    const url = new URL(window.location.href);
    const token = url.searchParams.get("token")?.trim() ?? "";
    if (!token) return "";
    url.searchParams.delete("token");
    const nextUrl = `${url.pathname}${url.search}${url.hash}`;
    window.history.replaceState(window.history.state, "", nextUrl);
    return token;
  } catch {
    return "";
  }
}

function readInitialApiKey(): string {
  const urlToken = consumeUrlAuthToken();
  if (urlToken) {
    pendingAutoLoginRedirect = true;
    sessionAuthStore.write(urlToken);
    return urlToken;
  }
  return sessionAuthStore.read();
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [apiKey, setApiKey] = useState(readInitialApiKey);
  const value = useMemo<AuthContextValue>(
    () => ({
      apiKey,
      isAuthenticated: Boolean(apiKey),
      login: (nextApiKey: string) => {
        const trimmed = nextApiKey.trim();
        if (!trimmed) return;
        pendingAutoLoginRedirect = false;
        sessionAuthStore.write(trimmed);
        setApiKey(trimmed);
      },
      logout: () => {
        pendingAutoLoginRedirect = false;
        sessionAuthStore.clear();
        setApiKey("");
      },
      consumeAutoLoginRedirect: () => {
        if (!pendingAutoLoginRedirect) return false;
        pendingAutoLoginRedirect = false;
        return true;
      },
    }),
    [apiKey],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}
