'use client';

/**
 * ==============================================================================
 * SRI TAYI GRAND - ENTERPRISE ADMIN SESSION STORAGE CLIENT
 * Handles tab-scoped sessionStorage with optional rememberMe fallback,
 * cross-tab rehydration, and clean sign-out purge.
 * ==============================================================================
 */

export interface AdminSessionClaims {
  token?: string;
  role: string;
  name: string;
  email?: string;
  expiresAt?: number;
}

const LEGACY_TOKEN_KEY = 'stg_token';
const ROLE_KEY = 'stg_role';
const USER_KEY = 'stg_user_name';
const EMAIL_KEY = 'stg_user_email';

export const authStorage = {
  /**
   * Session tokens are held strictly in httpOnly cookies (stg_session) and never
   * exposed in Web Storage. Returns null on browser callers.
   */
  getToken(): string | null {
    return null;
  },

  /**
   * Generates request headers (authentication relies automatically on the httpOnly cookie).
   */
  getAuthHeaders(extra: Record<string, string> = {}): Record<string, string> {
    return { ...extra };
  },

  /**
   * Retrieves active admin role claim (e.g. 'Super Admin', 'Hotel Manager', 'Front Desk')
   */
  getRole(): string | null {
    if (typeof window === 'undefined') return null;
    try {
      return sessionStorage.getItem(ROLE_KEY) || localStorage.getItem(ROLE_KEY);
    } catch {
      return null;
    }
  },

  /**
   * Retrieves staff display name
   */
  getUserName(): string | null {
    if (typeof window === 'undefined') return null;
    try {
      return sessionStorage.getItem(USER_KEY) || localStorage.getItem(USER_KEY);
    } catch {
      return null;
    }
  },

  /**
   * Retrieves staff email
   */
  getUserEmail(): string | null {
    if (typeof window === 'undefined') return null;
    try {
      return sessionStorage.getItem(EMAIL_KEY) || localStorage.getItem(EMAIL_KEY);
    } catch {
      return null;
    }
  },

  /**
   * Stores non-secret UI display metadata (role, name, email).
   * Always writes to tab-scoped sessionStorage and only replicates to localStorage
   * when rememberMe is explicitly true. Never stores auth tokens in Web Storage.
   */
  setSession(claims: AdminSessionClaims, rememberMe = true): void {
    if (typeof window === 'undefined') return;
    try {
      sessionStorage.removeItem(LEGACY_TOKEN_KEY);
      localStorage.removeItem(LEGACY_TOKEN_KEY);

      sessionStorage.setItem(ROLE_KEY, claims.role);
      sessionStorage.setItem(USER_KEY, claims.name);
      if (claims.email) sessionStorage.setItem(EMAIL_KEY, claims.email);

      if (rememberMe) {
        localStorage.setItem(ROLE_KEY, claims.role);
        localStorage.setItem(USER_KEY, claims.name);
        if (claims.email) localStorage.setItem(EMAIL_KEY, claims.email);
      } else {
        localStorage.removeItem(ROLE_KEY);
        localStorage.removeItem(USER_KEY);
        localStorage.removeItem(EMAIL_KEY);
      }
    } catch (err) {
      console.warn('Storage write failed:', err);
    }
  },

  /**
   * Purges all admin session data across both sessionStorage and localStorage
   */
  clearSession(): void {
    if (typeof window === 'undefined') return;
    try {
      sessionStorage.removeItem(LEGACY_TOKEN_KEY);
      sessionStorage.removeItem(ROLE_KEY);
      sessionStorage.removeItem(USER_KEY);
      sessionStorage.removeItem(EMAIL_KEY);

      localStorage.removeItem(LEGACY_TOKEN_KEY);
      localStorage.removeItem(ROLE_KEY);
      localStorage.removeItem(USER_KEY);
      localStorage.removeItem(EMAIL_KEY);
    } catch (err) {
      console.warn('Storage purge failed:', err);
    }
  },

  /**
   * Self-healing rehydration:
   * Queries /api/admin/auth using the httpOnly stg_session cookie and syncs UI role claims.
   */
  async rehydrate(): Promise<AdminSessionClaims | null> {
    if (typeof window === 'undefined') return null;

    try {
      const res = await fetch('/api/admin/auth', { cache: 'no-store', credentials: 'same-origin' });
      if (res.ok) {
        const data = await res.json();
        if (data.success && data.session) {
          const claims: AdminSessionClaims = {
            role: data.session.role,
            name: data.session.name,
            email: data.session.email,
            expiresAt: data.session.expiresAt,
          };
          this.setSession(claims, Boolean(localStorage.getItem(ROLE_KEY)));
          return claims;
        }
      } else if (res.status === 401) {
        this.clearSession();
      }
    } catch {
      // Network failure
    }

    return null;
  },
};

export function getAdminHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return { ...extra };
}
