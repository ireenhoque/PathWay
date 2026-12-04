"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import {
  clearCsrfToken,
  getCurrentUser,
  login as apiLogin,
  logout as apiLogout,
  register as apiRegister,
  signInWithGoogle as apiSignInWithGoogle,
} from "@/lib/api/auth";
import type { LoginRequest, RegisterRequest, User } from "@/lib/api/types";

type AuthStatus = "loading" | "authenticated" | "unauthenticated";

interface AuthContextValue {
  user: User | null;
  status: AuthStatus;
  isAuthenticated: boolean;
  refresh: () => Promise<void>;
  login: (input: LoginRequest) => Promise<void>;
  register: (input: RegisterRequest) => Promise<void>;
  logout: () => Promise<void>;
  signInWithGoogle: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function clearSession(): void {
  clearCsrfToken();
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [status, setStatus] = useState<AuthStatus>("loading");

  const refresh = useCallback(async () => {
    try {
      const result = await getCurrentUser();
      setUser(result.user);
      setStatus("authenticated");
    } catch {
      clearSession();
      setUser(null);
      setStatus("unauthenticated");
    }
  }, []);

  useEffect(() => {
    let active = true;

    void (async () => {
      try {
        const result = await getCurrentUser();

        if (active) {
          setUser(result.user);
          setStatus("authenticated");
        }
      } catch {
        if (active) {
          clearSession();
          setUser(null);
          setStatus("unauthenticated");
        }
      }
    })();

    return () => {
      active = false;
    };
  }, []);

  const login = useCallback(async (input: LoginRequest) => {
    try {
      const result = await apiLogin(input);
      setUser(result.user);
      setStatus("authenticated");
    } catch (error) {
      clearSession();
      setUser(null);
      setStatus("unauthenticated");
      throw error;
    }
  }, []);

  const register = useCallback(async (input: RegisterRequest) => {
    try {
      const result = await apiRegister(input);
      setUser(result.user);
      setStatus("authenticated");
    } catch (error) {
      clearSession();
      setUser(null);
      setStatus("unauthenticated");
      throw error;
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiLogout();
    } finally {
      clearSession();
      setUser(null);
      setStatus("unauthenticated");
    }
  }, []);

  const signInWithGoogle = useCallback(async () => {
    const url = await apiSignInWithGoogle();

    if (typeof window !== "undefined") {
      window.location.assign(url);
    }
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      status,
      isAuthenticated: status === "authenticated" && user !== null && user.active,
      refresh,
      login,
      register,
      logout,
      signInWithGoogle,
    }),
    [user, status, refresh, login, register, logout, signInWithGoogle],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);

  if (context === null) {
    throw new Error("useAuth must be used inside AuthProvider.");
  }

  return context;
}
