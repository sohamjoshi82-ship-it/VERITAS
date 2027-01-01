"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api, getToken, setToken } from "@/lib/api";
import type { AuthUser, UserRole } from "@/lib/types";

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  isPrivileged: boolean;
  login: (email: string, password: string) => Promise<AuthUser>;
  register: (payload: {
    name: string;
    email: string;
    password: string;
    student_number?: string;
  }) => Promise<AuthUser>;
  activateAccount: (payload: {
    activation_token: string;
    name: string;
    email?: string;
    password: string;
    department?: string;
  }) => Promise<AuthUser>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
  setUser: (user: AuthUser | null) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function homePathForRole(role: UserRole): string {
  if (role === "admin") return "/admin";
  if (role === "faculty") return "/faculty";
  return "/student";
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUserState] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    if (!getToken()) {
      setUserState(null);
      return;
    }
    try {
      const me = await api.auth.me();
      setUserState(me);
    } catch {
      setToken(null);
      setUserState(null);
    }
  }, []);

  useEffect(() => {
    (async () => {
      setLoading(true);
      await refresh();
      setLoading(false);
    })();
  }, [refresh]);

  const login = useCallback(async (email: string, password: string) => {
    const res = await api.auth.login({ email, password });
    setToken(res.access_token);
    setUserState(res.user);
    return res.user;
  }, []);

  const register = useCallback(
    async (payload: { name: string; email: string; password: string; student_number?: string }) => {
      const res = await api.auth.register(payload);
      setToken(res.access_token);
      setUserState(res.user);
      return res.user;
    },
    []
  );

  const activateAccount = useCallback(
    async (payload: {
      activation_token: string;
      name: string;
      email?: string;
      password: string;
      department?: string;
    }) => {
      const res = await api.auth.activate(payload);
      setToken(res.access_token);
      setUserState(res.user);
      return res.user;
    },
    []
  );

  const logout = useCallback(async () => {
    try {
      await api.auth.logout();
    } catch {
      // Stateless JWT: ignore network/expiry errors on sign-out.
    }
    setToken(null);
    setUserState(null);
  }, []);

  const setUser = useCallback((next: AuthUser | null) => {
    setUserState(next);
  }, []);

  const isPrivileged = user?.role === "faculty" || user?.role === "admin";

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        isPrivileged,
        login,
        register,
        activateAccount,
        logout,
        refresh,
        setUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return ctx;
}
