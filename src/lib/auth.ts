import crypto from 'crypto';
import { StaffMember, StaffRole } from '@/types';
import { INITIAL_STAFF } from './db/mock-data';
import { loadStaffMemberForAuthFromSupabase } from './db/supabase-sync';

export interface AuthSession {
  userId: string;
  name: string;
  email: string;
  role: StaffRole;
  token: string;
  expiresAt: number;
  jti?: string;
}

// Track explicitly logged-out session JTIs in memory until natural token expiration
const revokedSessionTokens = new Map<string, number>();

function cleanupRevokedTokens() {
  const now = Date.now();
  for (const [jti, exp] of revokedSessionTokens.entries()) {
    if (exp <= now) revokedSessionTokens.delete(jti);
  }
}

/**
 * Lazily retrieves the HMAC session signing secret from environment variables.
 * Never falls back to a hardcoded default string; fails closed if unset or weak (< 32 chars).
 */
function getAuthSecret(): string {
  return (process.env.ADMIN_JWT_SECRET || '').trim();
}

/**
 * Metadata for built-in staff portals (never contains hardcoded fallback passwords).
 */
export const DEFAULT_CREDENTIALS = {
  superAdmin: {
    email: 'admin@sritayigrand.com',
    role: 'Super Admin' as StaffRole,
    name: 'Sri Tayi Grand Admin',
    badge: 'Super Admin',
    description: 'System Owner (Full Unrestricted Access & Infrastructure)',
  },
  hari: {
    email: 'hari@sritayigrand.com',
    role: 'Hotel Manager' as StaffRole,
    name: 'Hari Achari',
    badge: 'Hotel Manager',
    description: 'Operational Manager (Walk-ins, Sales, Expenses, General Ledger ERP, Attendance, Night Audit)',
  },
  sagar: {
    email: 'sagar@sritayigrand.com',
    role: 'Hotel Manager' as StaffRole,
    name: 'Sagar',
    badge: 'Hotel Manager',
    description: 'Operational Manager (Walk-ins, Sales, Expenses, General Ledger ERP, Attendance, Night Audit)',
  },
};

function getExpectedEnvPassword(normalizedEmail: string, role: StaffRole): string {
  if (role === 'Super Admin' || normalizedEmail === 'admin@sritayigrand.com') {
    return (process.env.SUPER_ADMIN_PASSWORD || '').trim();
  }
  if (normalizedEmail === 'hari@sritayigrand.com') {
    return (process.env.HARI_PASSWORD || process.env.MANAGER_PASSWORD || '').trim();
  }
  if (normalizedEmail === 'sagar@sritayigrand.com') {
    return (process.env.SAGAR_PASSWORD || process.env.MANAGER_PASSWORD || '').trim();
  }
  if (role === 'Hotel Manager') {
    return (process.env.MANAGER_PASSWORD || '').trim();
  }
  return (process.env.STAFF_PASSWORD || '').trim();
}

function timingSafePasswordEqual(inputPass: string, expectedPass: string): boolean {
  if (!inputPass || !expectedPass) return false;
  // Compare fixed-length HMAC digests so password length cannot leak via timing
  const ephemeralKey = crypto.randomBytes(32);
  const inputDigest = crypto.createHmac('sha256', ephemeralKey).update(inputPass, 'utf8').digest();
  const expectedDigest = crypto.createHmac('sha256', ephemeralKey).update(expectedPass, 'utf8').digest();
  return crypto.timingSafeEqual(inputDigest, expectedDigest);
}

function verifyScryptHash(inputPass: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hexHash] = parts;
  if (!salt || !hexHash) return false;
  try {
    const expectedBuf = Buffer.from(hexHash, 'hex');
    const derivedBuf = crypto.scryptSync(inputPass, salt, expectedBuf.length);
    return derivedBuf.length === expectedBuf.length && crypto.timingSafeEqual(derivedBuf, expectedBuf);
  } catch {
    return false;
  }
}

export function hashStaffPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

/**
 * Creates a cryptographically signed session token: <dataB64url>.<hmacSignature>
 */
export function signSessionPayload(payload: object): string {
  const secret = getAuthSecret();
  if (secret.length < 32) {
    throw new Error('Staff authentication signing secret (ADMIN_JWT_SECRET) is not configured');
  }
  const enrichedPayload = {
    jti: crypto.randomBytes(16).toString('hex'),
    ...payload,
  };
  const dataB64 = Buffer.from(JSON.stringify(enrichedPayload)).toString('base64url');
  const signature = crypto
    .createHmac('sha256', secret)
    .update(dataB64)
    .digest('base64url');
  return `${dataB64}.${signature}`;
}

function findLocalStaffByEmail(normalizedEmail: string): StaffMember | undefined {
  let staff = INITIAL_STAFF.find((s) => s.email.toLowerCase() === normalizedEmail);
  if (!staff) {
    try {
      const fs = require('fs');
      const path = require('path');
      const staffFile = path.join(process.cwd(), 'data', 'staff.json');
      if (fs.existsSync(staffFile)) {
        const staffList: StaffMember[] = JSON.parse(fs.readFileSync(staffFile, 'utf8'));
        staff = staffList.find((s) => s.email.toLowerCase() === normalizedEmail);
      }
    } catch {}
  }
  return staff;
}

function verifyPasswordAndBuildSession(
  staff: StaffMember | undefined,
  normalizedEmail: string,
  password: string
): { success: boolean; session?: AuthSession; statusCode?: number; error?: string } {
  if (!staff) {
    return { success: false, statusCode: 401, error: 'Invalid credentials or unrecognized staff email' };
  }
  if (!staff.is_active) {
    return { success: false, statusCode: 403, error: 'This staff account is disabled. Contact Super Admin.' };
  }

  const secret = getAuthSecret();
  if (secret.length < 32) {
    return { success: false, statusCode: 500, error: 'Staff authentication signing secret is not configured' };
  }

  const storedHash = (staff as unknown as { password_hash?: string }).password_hash;
  let passwordValid = false;

  if (storedHash && typeof storedHash === 'string' && storedHash.startsWith('scrypt$')) {
    passwordValid = verifyScryptHash(password, storedHash);
  } else {
    const expectedEnvPassword = getExpectedEnvPassword(normalizedEmail, staff.role);
    passwordValid = timingSafePasswordEqual(password, expectedEnvPassword);
  }

  if (!passwordValid) {
    return { success: false, statusCode: 401, error: 'Invalid password. Please check your credentials.' };
  }

  const expiresAt = Date.now() + 24 * 60 * 60 * 1000; // 24 hours
  const jti = crypto.randomBytes(16).toString('hex');
  const payload = {
    jti,
    userId: staff.id,
    name: staff.full_name,
    email: staff.email,
    role: staff.role,
    exp: expiresAt,
  };

  const token = signSessionPayload(payload);

  return {
    success: true,
    session: {
      userId: staff.id,
      name: staff.full_name,
      email: staff.email,
      role: staff.role,
      token,
      expiresAt,
      jti,
    },
  };
}

/**
 * Synchronous staff authentication against local registry (preserved for backward compatibility)
 */
export function authenticateStaff(
  email: string,
  password: string
): { success: boolean; session?: AuthSession; statusCode?: number; error?: string } {
  if (typeof email !== 'string' || typeof password !== 'string' || !email || !password) {
    return { success: false, statusCode: 400, error: 'Email and password are required' };
  }
  const normalizedEmail = email.trim().toLowerCase();
  const staff = findLocalStaffByEmail(normalizedEmail);
  return verifyPasswordAndBuildSession(staff, normalizedEmail, password);
}

/**
 * Authoritative Supabase-synchronized staff authentication.
 * Reads live profiles + roles + auth.users to enforce active/disabled status and role integrity.
 */
export async function authenticateStaffWithDb(
  email: string,
  password: string
): Promise<{ success: boolean; session?: AuthSession; statusCode?: number; error?: string }> {
  if (typeof email !== 'string' || typeof password !== 'string' || !email || !password) {
    return { success: false, statusCode: 400, error: 'Email and password are required' };
  }
  const normalizedEmail = email.trim().toLowerCase();
  const dbStaff = await loadStaffMemberForAuthFromSupabase(normalizedEmail);
  const staff = dbStaff ?? findLocalStaffByEmail(normalizedEmail);
  return verifyPasswordAndBuildSession(staff, normalizedEmail, password);
}

export function revokeSessionToken(tokenString: string | null | undefined): void {
  const session = verifySessionToken(tokenString);
  if (session?.jti) {
    cleanupRevokedTokens();
    revokedSessionTokens.set(session.jti, session.expiresAt);
  }
}

/**
 * Verifies and decodes an HMAC-signed session token from Authorization header or cookie
 */
export function verifySessionToken(tokenString: string | null | undefined): AuthSession | null {
  const secret = getAuthSecret();
  if (!tokenString || secret.length < 32) return null;

  try {
    const raw = tokenString.startsWith('Bearer ') ? tokenString.slice(7) : tokenString;
    const parts = raw.split('.');

    // Signed format: data.signature
    if (parts.length === 2) {
      const [dataB64, signature] = parts;
      const expectedSig = crypto
        .createHmac('sha256', secret)
        .update(dataB64)
        .digest('base64url');

      const sigBuf = Buffer.from(signature, 'utf8');
      const expectedBuf = Buffer.from(expectedSig, 'utf8');

      if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
        return null;
      }

      const jsonStr = Buffer.from(dataB64, 'base64url').toString('utf8');
      const data = JSON.parse(jsonStr);

      if (!data.userId || !data.email || !data.role || !data.exp) {
        return null;
      }

      if (typeof data.exp !== 'number' || !Number.isFinite(data.exp) || Date.now() >= data.exp) {
        return null; // Expired
      }

      if (typeof data.jti === 'string') {
        cleanupRevokedTokens();
        if (revokedSessionTokens.has(data.jti)) {
          return null; // Explicitly revoked on logout
        }
      }

      return {
        userId: data.userId,
        name: data.name,
        email: data.email,
        role: data.role,
        token: raw,
        expiresAt: data.exp,
        jti: typeof data.jti === 'string' ? data.jti : undefined,
      };
    }

    return null; // Unsigned legacy tokens are never authenticated.
  } catch {
    return null;
  }
}

/**
 * Validates request authorization and role permissions
 */
export function verifyStaffRole(
  req: Request,
  allowedRoles?: StaffRole[]
): { authorized: boolean; session: AuthSession | null; error?: string } {
  // Extract token from Authorization header or cookie
  const authHeader = req.headers.get('authorization');
  let token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

  if (token === 'null' || token === 'undefined' || token === '') {
    token = null;
  }

  // Check NextRequest .cookies object if available
  if (!token && 'cookies' in req && typeof (req as any).cookies?.get === 'function') {
    const cookieVal = (req as any).cookies.get('stg_session')?.value;
    if (cookieVal && cookieVal !== 'null' && cookieVal !== 'undefined') {
      token = cookieVal;
    }
  }

  // Check raw Cookie header
  if (!token) {
    const cookieHeader = req.headers.get('cookie') || '';
    const match = cookieHeader.match(/(?:^|;\s*)stg_session=([^;]+)/);
    if (match && match[1] && match[1] !== 'null' && match[1] !== 'undefined') {
      token = match[1];
    }
  }

// Query string token authentication removed for security compliance

  let session = verifySessionToken(token);

  if (!session) {
    return { authorized: false, session: null, error: 'Unauthorized: Valid staff session required' };
  }

  // Super Admin always has full access
  if (session.role === 'Super Admin') {
    return { authorized: true, session };
  }

  if (allowedRoles && !allowedRoles.includes(session.role)) {
    return {
      authorized: false,
      session,
      error: `Access Denied: Role '${session.role}' does not have permission for this operation. Required: [${allowedRoles.join(', ')}]`,
    };
  }

  return { authorized: true, session };
}
