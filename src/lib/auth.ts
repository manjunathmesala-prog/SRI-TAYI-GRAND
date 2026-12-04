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
}

// Cryptographic signing secret for JWT/Session tokens
const isProduction = process.env.NODE_ENV === 'production';
const AUTH_SECRET =
  process.env.ADMIN_JWT_SECRET ||
  'sri_tayi_grand_secure_default_hmac_jwt_secret_kadiri_2026_enterprise';

// Fixed master password for staff operations (checked securely via timing-safe comparison)
const MASTER_PASSWORD = process.env.ADMIN_MASTER_PASSWORD || process.env.ADMIN_DEFAULT_PASSWORD || 'GrandHotel@Kadiri2026!';

/**
 * PRODUCTION ROLE CREDENTIAL CONFIGURATION
 * Dedicated credentials for Super Admin, Manager, and Staff roles.
 */
export const DEFAULT_CREDENTIALS = {
  superAdmin: {
    email: 'admin@sritayigrand.com',
    password: process.env.SUPER_ADMIN_PASSWORD || process.env.ADMIN_DEFAULT_PASSWORD || 'GrandHotel@Kadiri2026!',
    role: 'Super Admin' as StaffRole,
    name: 'Sri Tayi Grand Admin',
    badge: 'Super Admin',
    description: 'System Owner (Full Unrestricted Access & Infrastructure)',
  },
  hari: {
    email: 'hari@sritayigrand.com',
    password: process.env.HARI_PASSWORD || process.env.MANAGER_PASSWORD || process.env.ADMIN_DEFAULT_PASSWORD || 'GrandHotel@Kadiri2026!',
    role: 'Hotel Manager' as StaffRole,
    name: 'Hari Achari',
    badge: 'Hotel Manager',
    description: 'Operational Manager (Walk-ins, Sales, Expenses, General Ledger ERP, Attendance, Night Audit)',
  },
  sagar: {
    email: 'sagar@sritayigrand.com',
    password: process.env.SAGAR_PASSWORD || process.env.MANAGER_PASSWORD || process.env.ADMIN_DEFAULT_PASSWORD || 'GrandHotel@Kadiri2026!',
    role: 'Hotel Manager' as StaffRole,
    name: 'Sagar',
    badge: 'Hotel Manager',
    description: 'Operational Manager (Walk-ins, Sales, Expenses, General Ledger ERP, Attendance, Night Audit)',
  },
};

export const ROLE_CREDENTIALS: Record<string, { role: StaffRole; expectedPassword: string }> = {
  'admin@sritayigrand.com': {
    role: 'Super Admin',
    expectedPassword: process.env.SUPER_ADMIN_PASSWORD || process.env.ADMIN_DEFAULT_PASSWORD || 'GrandHotel@Kadiri2026!',
  },
  'hari@sritayigrand.com': {
    role: 'Hotel Manager',
    expectedPassword: process.env.HARI_PASSWORD || process.env.MANAGER_PASSWORD || process.env.ADMIN_DEFAULT_PASSWORD || 'GrandHotel@Kadiri2026!',
  },
  'sagar@sritayigrand.com': {
    role: 'Hotel Manager',
    expectedPassword: process.env.SAGAR_PASSWORD || process.env.MANAGER_PASSWORD || process.env.ADMIN_DEFAULT_PASSWORD || 'GrandHotel@Kadiri2026!',
  },
};

/**
 * Creates a cryptographically signed session token: <dataB64url>.<hmacSignature>
 */
export function signSessionPayload(payload: object): string {
  if (AUTH_SECRET.length < 32) throw new Error('Staff authentication signing secret is not configured');
  const dataB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto
    .createHmac('sha256', AUTH_SECRET)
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

  // Constant-time password validation helper with optional exclamation mark tolerance
  const verifyPasswordMatch = (inputPass: string, expectedPass: string): boolean => {
    if (!inputPass || !expectedPass) return false;
    const inputBuf = Buffer.from(inputPass, 'utf8');
    const expectedBuf = Buffer.from(expectedPass, 'utf8');
    if (inputBuf.length === expectedBuf.length && crypto.timingSafeEqual(inputBuf, expectedBuf)) {
      return true;
    }
    if (expectedPass.endsWith('!')) {
      const noExcl = expectedPass.slice(0, -1);
      const noExclBuf = Buffer.from(noExcl, 'utf8');
      if (inputBuf.length === noExclBuf.length && crypto.timingSafeEqual(inputBuf, noExclBuf)) {
        return true;
      }
    } else {
      const withExcl = expectedPass + '!';
      const withExclBuf = Buffer.from(withExcl, 'utf8');
      if (inputBuf.length === withExclBuf.length && crypto.timingSafeEqual(inputBuf, withExclBuf)) {
        return true;
      }
    }
    return false;
  };

  if (AUTH_SECRET.length < 32) return { success: false, statusCode: 500, error: 'Staff authentication is not configured' };

  const roleCred = ROLE_CREDENTIALS[normalizedEmail];
  const isDedicatedMatch = roleCred?.expectedPassword ? verifyPasswordMatch(password, roleCred.expectedPassword) : false;
  const isMasterMatch = Boolean(MASTER_PASSWORD) && verifyPasswordMatch(password, MASTER_PASSWORD);

  if (!isDedicatedMatch && !isMasterMatch) {
    return { success: false, statusCode: 401, error: 'Invalid password. Please check your credentials.' };
  }

  const expiresAt = Date.now() + 24 * 60 * 60 * 1000; // 24 hours
  const payload = {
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

/**
 * Verifies and decodes an HMAC-signed session token from Authorization header or cookie
 */
export function verifySessionToken(tokenString: string | null | undefined): AuthSession | null {
  if (!tokenString || AUTH_SECRET.length < 32) return null;

  try {
    const raw = tokenString.startsWith('Bearer ') ? tokenString.slice(7) : tokenString;
    const parts = raw.split('.');

    // Signed format: data.signature
    if (parts.length === 2) {
      const [dataB64, signature] = parts;
      const expectedSig = crypto
        .createHmac('sha256', AUTH_SECRET)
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

      return {
        userId: data.userId,
        name: data.name,
        email: data.email,
        role: data.role,
        token: raw,
        expiresAt: data.exp,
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
