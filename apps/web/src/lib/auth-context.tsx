"use client";

import type { AuthUser } from "@pulsegrid/shared";
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { getCurrentUser, logoutUser } from "./api-client";

export type AuthStatus = "idle" | "loading" | "authenticated" | "unauthenticated";

export interface AuthContextValue {
  readonly status: AuthStatus;
  readonly user: AuthUser | null;
  readonly ensureAuthenticated: () => Promise<AuthUser | null>;
  readonly setAuthenticatedUser: (user: AuthUser) => void;
  readonly signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export interface AuthProviderProps {
  readonly children: ReactNode;
}

export function AuthProvider({ children }: AuthProviderProps): ReactNode {
  const [status, setStatus] = useState<AuthStatus>("idle");
  const [user, setUser] = useState<AuthUser | null>(null);
  const inflightRef = useRef<Promise<AuthUser | null> | null>(null);
  const currentUserRef = useRef<AuthUser | null>(null);
  currentUserRef.current = user;

  const ensureAuthenticated = useCallback(async (): Promise<AuthUser | null> => {
    if (currentUserRef.current !== null) {
      return currentUserRef.current;
    }
    if (inflightRef.current !== null) {
      return inflightRef.current;
    }

    setStatus("loading");
    const promise = getCurrentUser()
      .then((res) => {
        currentUserRef.current = res.user;
        setUser(res.user);
        setStatus("authenticated");
        return res.user;
      })
      .catch(() => {
        currentUserRef.current = null;
        setUser(null);
        setStatus("unauthenticated");
        return null;
      })
      .finally(() => {
        inflightRef.current = null;
      });

    inflightRef.current = promise;
    return promise;
  }, []);

  const setAuthenticatedUser = useCallback((nextUser: AuthUser): void => {
    currentUserRef.current = nextUser;
    setUser(nextUser);
    setStatus("authenticated");
  }, []);

  const signOut = useCallback(async (): Promise<void> => {
    try {
      await logoutUser();
    } catch {
      // Clear local session state even if network request fails.
    } finally {
      currentUserRef.current = null;
      setUser(null);
      setStatus("unauthenticated");
    }
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      user,
      ensureAuthenticated,
      setAuthenticatedUser,
      signOut,
    }),
    [status, user, ensureAuthenticated, setAuthenticatedUser, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (context === null) {
    throw new Error("useAuth must be used inside an AuthProvider");
  }
  return context;
}
