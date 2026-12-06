import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  api,
  getStoredHouseholdId,
  getStoredToken,
  setStoredHouseholdId,
  setStoredToken,
} from "../api/client";
import type { Household, User } from "../types";

interface AuthContextValue {
  user: User | null;
  households: Household[];
  activeHousehold: Household | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (
    registrationToken: string,
    email: string,
    password: string,
    displayName: string,
    householdName?: string
  ) => Promise<void>;
  logout: () => Promise<void>;
  selectHousehold: (id: string) => void;
  refreshHouseholds: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<User | null>(null);
  const [households, setHouseholds] = useState<Household[]>([]);
  const [activeHouseholdId, setActiveHouseholdId] = useState<string | null>(
    getStoredHouseholdId()
  );
  const [loading, setLoading] = useState(true);

  const loadHouseholds = useCallback(async () => {
    const list = await api.listHouseholds();
    setHouseholds(list);
    const stored = getStoredHouseholdId();
    const valid = list.find((h) => h.id === stored) ?? list[0] ?? null;
    if (valid) {
      setStoredHouseholdId(valid.id);
      setActiveHouseholdId(valid.id);
    } else {
      setStoredHouseholdId(null);
      setActiveHouseholdId(null);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (getStoredToken()) {
          const me = await api.me();
          if (!cancelled) {
            setUser(me);
            await loadHouseholds();
          }
        }
      } catch {
        if (!cancelled) {
          setStoredToken(null);
          setUser(null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadHouseholds]);

  const login = async (email: string, password: string) => {
    const res = await api.login({ email, password });
    setStoredToken(res.access_token);
    setUser(res.user);
    await loadHouseholds();
  };

  const register = async (
    registrationToken: string,
    email: string,
    password: string,
    displayName: string,
    householdName?: string
  ) => {
    const res = await api.register({
      registration_token: registrationToken,
      email,
      password,
      display_name: displayName,
      household_name: householdName || undefined,
    });
    setStoredToken(res.access_token);
    setUser(res.user);
    await loadHouseholds();
  };

  const logout = async () => {
    try {
      await api.logout();
    } catch {
      // ignore
    }
    setStoredToken(null);
    setStoredHouseholdId(null);
    setUser(null);
    setHouseholds([]);
    setActiveHouseholdId(null);
    queryClient.clear();
  };

  const selectHousehold = (id: string) => {
    setStoredHouseholdId(id);
    setActiveHouseholdId(id);
    queryClient.invalidateQueries();
  };

  const refreshUser = useCallback(async () => {
    const me = await api.me();
    setUser(me);
  }, []);

  const activeHousehold = households.find((h) => h.id === activeHouseholdId) ?? households[0] ?? null;

  return (
    <AuthContext.Provider
      value={{
        user,
        households,
        activeHousehold,
        loading,
        login,
        register,
        logout,
        selectHousehold,
        refreshHouseholds: loadHouseholds,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
