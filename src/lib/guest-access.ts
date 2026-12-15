import crypto from 'crypto';
import { NextResponse } from 'next/server';

const GUEST_COOKIE_NAME = 'stg_booking_access';
const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');

function getBookingAccessSecret(): string {
  const configured = (
    process.env.BOOKING_TOKEN_SECRET ||
    process.env.ADMIN_JWT_SECRET ||
    ''
  ).trim();
  return configured.length >= 32 ? configured : EPHEMERAL_FALLBACK_SECRET;
}

function extractCookieToken(req: Request): string | null {
  if ('cookies' in req && typeof (req as any).cookies?.get === 'function') {
    const val = (req as any).cookies.get(GUEST_COOKIE_NAME)?.value;
    if (val) return val;
  }
  const cookieHeader = req.headers.get('cookie') || '';
  const match = cookieHeader.match(/(?:^|;\s*)stg_booking_access=([^;]+)/);
  return match && match[1] ? decodeURIComponent(match[1]) : null;
}

function parseAccessRefs(token: string | null): string[] {
  if (!token) return [];
  const parts = token.split('.');
  if (parts.length !== 2) return [];
  const [dataB64, sig] = parts;
  try {
    const expectedSig = crypto
      .createHmac('sha256', getBookingAccessSecret())
      .update(dataB64)
      .digest('base64url');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return [];
    const parsed = JSON.parse(Buffer.from(dataB64, 'base64url').toString('utf8'));
    if (!Array.isArray(parsed?.refs) || typeof parsed?.exp !== 'number' || Date.now() >= parsed.exp) {
      return [];
    }
    return parsed.refs.filter((r: unknown): r is string => typeof r === 'string');
  } catch {
    return [];
  }
}

export function hasBookingAccessCookie(req: Request, reference: string): boolean {
  if (!reference) return false;
  const refs = parseAccessRefs(extractCookieToken(req));
  return refs.some((r) => r.toLowerCase() === reference.toLowerCase());
}

export function attachBookingAccessCookie(
  req: Request,
  res: NextResponse,
  reference: string
): void {
  if (!reference) return;
  const existing = parseAccessRefs(extractCookieToken(req));
  const nextRefs = Array.from(new Set([reference, ...existing])).slice(0, 10);
  const payload = {
    refs: nextRefs,
    exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
  };
  const dataB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getBookingAccessSecret())
    .update(dataB64)
    .digest('base64url');
  res.cookies.set({
    name: GUEST_COOKIE_NAME,
    value: `${dataB64}.${sig}`,
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 7 * 24 * 60 * 60,
  });
}

export function maskGuestName(name?: string | null): string {
  const clean = (name || '').trim();
  if (!clean) return 'Guest';
  return clean
    .split(/\s+/)
    .map((part) => (part.length <= 1 ? '*' : `${part[0]}${'*'.repeat(Math.min(part.length - 1, 5))}`))
    .join(' ');
}

export function maskPhone(phone?: string | null): string {
  const digits = (phone || '').replace(/\D/g, '');
  if (digits.length < 4) return '******';
  return `${'*'.repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

export function maskIdProof(id?: string | null): string {
  const clean = (id || '').trim();
  if (clean.length <= 4) return '****';
  return `${'*'.repeat(Math.min(8, clean.length - 4))}${clean.slice(-4)}`;
}
