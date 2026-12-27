import React, { createContext, useContext, useEffect, useState, useCallback, useRef, useMemo } from "react";
import type { Session, User } from "@supabase/supabase-js";
import {
  supabase,
  initialUrlIndicatesRecovery,
  RECOVERY_STORAGE_KEY,
} from "../lib/supabase";

export interface StudentProfile {
  id: string;
  full_name: string | null;
  email: string | null;
  avatar_url: string | null;
  created_at?: string;
  updated_at?: string;
}

interface AuthResult {
  error: string | null;
}

interface SignUpResult extends AuthResult {
  user: User | null;
  needsEmailVerification: boolean;
}

interface AuthContextValue {
  user: User | null;
  session: Session | null;
  profile: StudentProfile | null;
  loading: boolean;
  profileLoading: boolean;
  error: string | null;
  isPasswordRecovery: boolean;
  clearError: () => void;
  clearPasswordRecovery: () => void;
  signUpWithEmail: (fullName: string, email: string, password: string) => Promise<SignUpResult>;
  signInWithEmail: (email: string, password: string) => Promise<AuthResult>;
  signInWithGoogle: () => Promise<AuthResult>;
  signOut: () => Promise<AuthResult>;
  sendPasswordReset: (email: string) => Promise<AuthResult>;
  updatePassword: (newPassword: string) => Promise<AuthResult>;
  refreshProfile: () => Promise<void>;
  updateProfile: (updates: { full_name?: string; avatar_url?: string | null }) => Promise<AuthResult>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function getUserDisplayName(user: User): string {
  const meta = user.user_metadata || {};
  return (
    (typeof meta.full_name === "string" && meta.full_name.trim()) ||
    (typeof meta.name === "string" && meta.name.trim()) ||
    user.email?.split("@")[0] ||
    "Scholar"
  );
}

function getUserAvatarUrl(user: User): string | null {
  const meta = user.user_metadata || {};
  if (typeof meta.avatar_url === "string" && meta.avatar_url.trim()) {
    return meta.avatar_url.trim();
  }
  if (typeof meta.picture === "string" && meta.picture.trim()) {
    return meta.picture.trim();
  }
  return null;
}

function formatAuthError(err: unknown): string {
  if (!err) return "Something went wrong. Please try again.";
  const raw =
    typeof err === "string"
      ? err
      : typeof err === "object" && "message" in err && typeof (err as { message: unknown }).message === "string"
        ? (err as { message: string }).message
        : "Authentication failed. Please try again.";

  const lower = raw.toLowerCase();
  if (lower.includes("invalid login credentials")) {
    return "Invalid email or password. Please check your credentials and try again.";
  }
  if (lower.includes("email not confirmed")) {
    return "Please verify your email address before signing in. Check your inbox for the verification link.";
  }
  if (lower.includes("user already registered")) {
    return "An account with this email already exists. Try signing in instead.";
  }
  if (lower.includes("password should be at least")) {
    return "Password must be at least 6 characters long.";
  }
  if (lower.includes("rate limit")) {
    return "Too many attempts. Please wait a moment and try again.";
  }
  if (lower.includes("expired") || lower.includes("invalid claim")) {
    return "Your session has expired. Please sign in again.";
  }
  return raw;
}

function readPendingRecoveryFlag(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return (
      initialUrlIndicatesRecovery ||
      sessionStorage.getItem(RECOVERY_STORAGE_KEY) === "1" ||
      window.location.search.includes("type=recovery") ||
      window.location.hash.includes("type=recovery")
    );
  } catch {
    return initialUrlIndicatesRecovery;
  }
}

function setPendingRecoveryFlag(active: boolean): void {
  if (typeof window === "undefined") return;
  try {
    if (active) {
      sessionStorage.setItem(RECOVERY_STORAGE_KEY, "1");
    } else {
      sessionStorage.removeItem(RECOVERY_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<StudentProfile | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [profileLoading, setProfileLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState<boolean>(() => readPendingRecoveryFlag());

  const ensuringProfileForRef = useRef<string | null>(null);
  const loadedProfileUserIdRef = useRef<string | null>(null);
  const recoveryRef = useRef<boolean>(readPendingRecoveryFlag());

  const buildFallbackProfile = useCallback((authUser: User): StudentProfile => {
    return {
      id: authUser.id,
      full_name: getUserDisplayName(authUser),
      email: authUser.email ?? null,
      avatar_url: getUserAvatarUrl(authUser),
      created_at: authUser.created_at,
    };
  }, []);

  const mergeProfileWithAuthUser = useCallback(
    (row: Partial<StudentProfile>, authUser: User): StudentProfile => {
      return {
        id: row.id || authUser.id,
        full_name: row.full_name ?? getUserDisplayName(authUser),
        // Always source email from the authenticated Supabase Auth user (profiles table has no email column)
        email: authUser.email ?? null,
        avatar_url: row.avatar_url ?? getUserAvatarUrl(authUser),
        created_at: row.created_at || authUser.created_at,
        updated_at: row.updated_at,
      };
    },
    []
  );

  const fetchOrCreateProfile = useCallback(
    async (authUser: User, force = false) => {
      if (!force && loadedProfileUserIdRef.current === authUser.id) return;
      if (ensuringProfileForRef.current === authUser.id) return;
      ensuringProfileForRef.current = authUser.id;
      setProfileLoading(true);

      try {
        const { data: existing, error: fetchError } = await supabase
          .from("profiles")
          .select("id, full_name, avatar_url, created_at, updated_at")
          .eq("id", authUser.id)
          .maybeSingle();

        if (fetchError) {
          console.warn("[Auth] Could not load profile from database:", fetchError.message);
          setProfile(buildFallbackProfile(authUser));
          return;
        }

        if (existing) {
          loadedProfileUserIdRef.current = authUser.id;
          setProfile(mergeProfileWithAuthUser(existing as Partial<StudentProfile>, authUser));
          return;
        }

        // Only insert when no profile row exists (never overwrite existing profile on login/refresh)
        const newProfile = {
          id: authUser.id,
          full_name: getUserDisplayName(authUser),
          avatar_url: getUserAvatarUrl(authUser),
        };

        const { data: inserted, error: insertError } = await supabase
          .from("profiles")
          .upsert(newProfile, { onConflict: "id", ignoreDuplicates: true })
          .select("id, full_name, avatar_url, created_at, updated_at")
          .maybeSingle();

        if (insertError) {
          console.warn("[Auth] Could not create profile record:", insertError.message);
          setProfile(buildFallbackProfile(authUser));
          return;
        }

        loadedProfileUserIdRef.current = authUser.id;
        setProfile(
          inserted
            ? mergeProfileWithAuthUser(inserted as Partial<StudentProfile>, authUser)
            : buildFallbackProfile(authUser)
        );
      } catch (err) {
        console.warn("[Auth] Unexpected profile error:", err);
        setProfile(buildFallbackProfile(authUser));
      } finally {
        ensuringProfileForRef.current = null;
        setProfileLoading(false);
      }
    },
    [buildFallbackProfile, mergeProfileWithAuthUser]
  );

  // Clean up implicit-flow OAuth/recovery hash fragments so HashRouter stays on the intended route
  const normalizeHashAfterOAuth = useCallback((forceRecovery?: boolean) => {
    if (typeof window === "undefined") return;
    const hash = window.location.hash;
    const search = window.location.search;
    const isRecovery = Boolean(
      forceRecovery ||
        recoveryRef.current ||
        readPendingRecoveryFlag() ||
        hash.includes("type=recovery") ||
        search.includes("type=recovery")
    );

    if (isRecovery) {
      recoveryRef.current = true;
      setPendingRecoveryFlag(true);
      setIsPasswordRecovery(true);
    }

    if (hash && (hash.includes("access_token=") || hash.includes("refresh_token="))) {
      window.history.replaceState(
        null,
        "",
        window.location.pathname + window.location.search + (isRecovery ? "#/reset-password" : "#/")
      );
    } else if (isRecovery && hash !== "#/reset-password") {
      window.history.replaceState(
        null,
        "",
        window.location.pathname + window.location.search + "#/reset-password"
      );
    }
  }, []);

  useEffect(() => {
    let isMounted = true;

    const initSession = async () => {
      try {
        if (readPendingRecoveryFlag()) {
          recoveryRef.current = true;
          setPendingRecoveryFlag(true);
          setIsPasswordRecovery(true);
        }

        const { data, error: sessionError } = await supabase.auth.getSession();

        if (!isMounted) return;

        if (sessionError) {
          setError(formatAuthError(sessionError));
          setSession(null);
          setUser(null);
          setProfile(null);
        } else {
          setSession(data.session);
          setUser(data.session?.user ?? null);
          if (data.session?.user) {
            void fetchOrCreateProfile(data.session.user);
          }
          normalizeHashAfterOAuth();
        }
      } catch (err) {
        if (!isMounted) return;
        setError(formatAuthError(err));
      } finally {
        if (isMounted) {
          setLoading(false);
        }
      }
    };

    void initSession();

    const { data: subscriptionData } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!isMounted) return;

      setSession(nextSession);
      setUser(nextSession?.user ?? null);

      if (event === "PASSWORD_RECOVERY") {
        recoveryRef.current = true;
        setPendingRecoveryFlag(true);
        setIsPasswordRecovery(true);
        normalizeHashAfterOAuth(true);
      }

      if (event === "SIGNED_OUT") {
        loadedProfileUserIdRef.current = null;
        recoveryRef.current = false;
        setPendingRecoveryFlag(false);
        setProfile(null);
        setIsPasswordRecovery(false);
      } else if (nextSession?.user && (event === "SIGNED_IN" || event === "USER_UPDATED")) {
        if (event === "SIGNED_IN") {
          normalizeHashAfterOAuth();
          void fetchOrCreateProfile(nextSession.user, false);
        } else {
          void fetchOrCreateProfile(nextSession.user, true);
        }
      }

      setLoading(false);
    });

    return () => {
      isMounted = false;
      subscriptionData.subscription.unsubscribe();
    };
  }, [fetchOrCreateProfile, normalizeHashAfterOAuth]);

  const clearError = useCallback(() => setError(null), []);
  const clearPasswordRecovery = useCallback(() => {
    recoveryRef.current = false;
    setPendingRecoveryFlag(false);
    setIsPasswordRecovery(false);
  }, []);

  const signUpWithEmail = useCallback(async (fullName: string, email: string, password: string): Promise<SignUpResult> => {
    setError(null);
    const trimmedName = fullName.trim();
    const trimmedEmail = email.trim().toLowerCase();

    try {
      const { data, error: signUpError } = await supabase.auth.signUp({
        email: trimmedEmail,
        password,
        options: {
          emailRedirectTo: `${window.location.origin}/`,
          data: {
            full_name: trimmedName,
          },
        },
      });

      if (signUpError) {
        const message = formatAuthError(signUpError);
        setError(message);
        return { user: null, needsEmailVerification: false, error: message };
      }

      const needsEmailVerification = Boolean(data.user && !data.session);
      if (data.session?.user) {
        await fetchOrCreateProfile(data.session.user);
      }

      return { user: data.user ?? null, needsEmailVerification, error: null };
    } catch (err) {
      const message = formatAuthError(err);
      setError(message);
      return { user: null, needsEmailVerification: false, error: message };
    }
  }, [fetchOrCreateProfile]);

  const signInWithEmail = useCallback(async (email: string, password: string): Promise<AuthResult> => {
    setError(null);
    try {
      const { data, error: signInError } = await supabase.auth.signInWithPassword({
        email: email.trim().toLowerCase(),
        password,
      });

      if (signInError) {
        const message = formatAuthError(signInError);
        setError(message);
        return { error: message };
      }

      if (data.user) {
        await fetchOrCreateProfile(data.user);
      }

      return { error: null };
    } catch (err) {
      const message = formatAuthError(err);
      setError(message);
      return { error: message };
    }
  }, [fetchOrCreateProfile]);

  const signInWithGoogle = useCallback(async (): Promise<AuthResult> => {
    setError(null);
    try {
      const { error: oauthError } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: `${window.location.origin}/`,
        },
      });

      if (oauthError) {
        const message = formatAuthError(oauthError);
        setError(message);
        return { error: message };
      }

      return { error: null };
    } catch (err) {
      const message = formatAuthError(err);
      setError(message);
      return { error: message };
    }
  }, []);

  const signOut = useCallback(async (): Promise<AuthResult> => {
    setError(null);
    try {
      const { error: signOutError } = await supabase.auth.signOut();
      if (signOutError) {
        const message = formatAuthError(signOutError);
        setError(message);
        return { error: message };
      }
      setUser(null);
      setSession(null);
      setProfile(null);
      loadedProfileUserIdRef.current = null;
      recoveryRef.current = false;
      setPendingRecoveryFlag(false);
      setIsPasswordRecovery(false);
      return { error: null };
    } catch (err) {
      const message = formatAuthError(err);
      setError(message);
      return { error: message };
    }
  }, []);

  const sendPasswordReset = useCallback(async (email: string): Promise<AuthResult> => {
    setError(null);
    try {
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(
        email.trim().toLowerCase(),
        {
          redirectTo: `${window.location.origin}/?type=recovery#/reset-password`,
        }
      );

      if (resetError) {
        const message = formatAuthError(resetError);
        setError(message);
        return { error: message };
      }

      return { error: null };
    } catch (err) {
      const message = formatAuthError(err);
      setError(message);
      return { error: message };
    }
  }, []);

  const updatePassword = useCallback(async (newPassword: string): Promise<AuthResult> => {
    setError(null);
    try {
      const { error: updateError } = await supabase.auth.updateUser({
        password: newPassword,
      });

      if (updateError) {
        const message = formatAuthError(updateError);
        setError(message);
        return { error: message };
      }

      recoveryRef.current = false;
      setPendingRecoveryFlag(false);
      setIsPasswordRecovery(false);
      return { error: null };
    } catch (err) {
      const message = formatAuthError(err);
      setError(message);
      return { error: message };
    }
  }, []);

  const refreshProfile = useCallback(async () => {
    if (!user) return;
    await fetchOrCreateProfile(user, true);
  }, [user, fetchOrCreateProfile]);

  const updateProfile = useCallback(
    async (updates: { full_name?: string; avatar_url?: string | null }): Promise<AuthResult> => {
      if (!user) {
        return { error: "You must be signed in to update your profile." };
      }

      setError(null);
      setProfileLoading(true);
      try {
        const updateFields: Record<string, string | null> = {};
        if (updates.full_name !== undefined) {
          updateFields.full_name = updates.full_name.trim();
        }
        if (updates.avatar_url !== undefined) {
          updateFields.avatar_url = updates.avatar_url;
        }

        // Attempt direct update scoped to the authenticated user (never writes email to profiles)
        const { data: updatedRow, error: updateError } = await supabase
          .from("profiles")
          .update(updateFields)
          .eq("id", user.id)
          .select("id, full_name, avatar_url, created_at, updated_at")
          .maybeSingle();

        if (updateError) {
          const message = formatAuthError(updateError);
          setError(message);
          return { error: message };
        }

        let finalRow = updatedRow as Partial<StudentProfile> | null;

        // If the profile row did not exist yet, insert it with the authenticated user's id
        if (!finalRow) {
          const insertPayload = {
            id: user.id,
            full_name:
              updates.full_name !== undefined
                ? updates.full_name.trim()
                : profile?.full_name ?? getUserDisplayName(user),
            avatar_url:
              updates.avatar_url !== undefined
                ? updates.avatar_url
                : profile?.avatar_url ?? getUserAvatarUrl(user),
          };

          const { data: insertedRow, error: insertError } = await supabase
            .from("profiles")
            .insert(insertPayload)
            .select("id, full_name, avatar_url, created_at, updated_at")
            .single();

          if (insertError) {
            const message = formatAuthError(insertError);
            setError(message);
            return { error: message };
          }
          finalRow = insertedRow as Partial<StudentProfile>;
        }

        // Keep auth metadata in sync for display name
        if (updates.full_name !== undefined) {
          await supabase.auth.updateUser({
            data: { full_name: updates.full_name.trim() },
          });
        }

        loadedProfileUserIdRef.current = user.id;
        setProfile(mergeProfileWithAuthUser(finalRow, user));
        return { error: null };
      } catch (err) {
        const message = formatAuthError(err);
        setError(message);
        return { error: message };
      } finally {
        setProfileLoading(false);
      }
    },
    [user, profile, mergeProfileWithAuthUser]
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      session,
      profile,
      loading,
      profileLoading,
      error,
      isPasswordRecovery,
      clearError,
      clearPasswordRecovery,
      signUpWithEmail,
      signInWithEmail,
      signInWithGoogle,
      signOut,
      sendPasswordReset,
      updatePassword,
      refreshProfile,
      updateProfile,
    }),
    [
      user,
      session,
      profile,
      loading,
      profileLoading,
      error,
      isPasswordRecovery,
      clearError,
      clearPasswordRecovery,
      signUpWithEmail,
      signInWithEmail,
      signInWithGoogle,
      signOut,
      sendPasswordReset,
      updatePassword,
      refreshProfile,
      updateProfile,
    ]
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider.");
  }
  return context;
}
