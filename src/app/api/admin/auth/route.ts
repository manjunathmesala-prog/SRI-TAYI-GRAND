import { NextRequest, NextResponse } from 'next/server';
import { authenticateStaffWithDb, revokeSessionToken, verifySessionToken, AuthSession } from '@/lib/auth';
import { checkRateLimit, getClientIp } from '@/lib/rate-limiter';
import { recordStaffLoginInSupabase } from '@/lib/db/supabase-sync';
import { repo } from '@/lib/db/repository';

export const dynamic = 'force-dynamic';

function serializePublicSession(session: AuthSession) {
  return {
    userId: session.userId,
    name: session.name,
    email: session.email,
    role: session.role,
    expiresAt: session.expiresAt,
  };
}

export async function POST(req: NextRequest) {
  try {
    // Brute-force and credential-stuffing prevention: per-IP + per-account sliding limits
    const clientIp = getClientIp(req);
    const isLocal = clientIp === '127.0.0.1' || clientIp === '::1' || clientIp === 'localhost';
    const maxAttempts = isLocal || process.env.NODE_ENV !== 'production' ? 100 : 20;
    const rateCheck = checkRateLimit(`auth:ip:${clientIp}`, maxAttempts, 10 * 60 * 1000);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        {
          success: false,
          error: `Too many login attempts. Please retry after ${rateCheck.retryAfterSeconds} seconds.`,
        },
        {
          status: 429,
          headers: {
            'Retry-After': String(rateCheck.retryAfterSeconds || 60),
          },
        }
      );
    }

    const body = await req.json();
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body?.password === 'string' ? body.password : '';
    const rememberMe = body?.rememberMe !== false;

    if (email) {
      const accountLimit = process.env.NODE_ENV !== 'production' ? 100 : 10;
      const acctRate = checkRateLimit(`auth:email:${email}`, accountLimit, 10 * 60 * 1000);
      if (!acctRate.allowed) {
        return NextResponse.json(
          {
            success: false,
            error: `Too many login attempts for this account. Please retry after ${acctRate.retryAfterSeconds} seconds.`,
          },
          {
            status: 429,
            headers: {
              'Retry-After': String(acctRate.retryAfterSeconds || 60),
            },
          }
        );
      }
    }

    const result = await authenticateStaffWithDb(email, password);

    if (!result.success || !result.session) {
      return NextResponse.json(
        { success: false, error: result.error || 'Authentication failed' },
        { status: result.statusCode || 401 }
      );
    }

    repo.recordAuditLog({
      action: 'STAFF_LOGIN',
      entityType: 'security',
      entityId: result.session.userId,
      userId: result.session.userId,
      userName: result.session.name,
      userRole: result.session.role,
      details: `Staff login authenticated for ${result.session.email} (${result.session.role})`,
      ipAddress: clientIp,
    });

    await Promise.allSettled([
      recordStaffLoginInSupabase(result.session.userId),
    ]);

    const response = NextResponse.json({
      success: true,
      message: `Welcome back, ${result.session.name} (${result.session.role})`,
      session: serializePublicSession(result.session),
    });

    // Enforce strict HTTP-Only, SameSite, and Secure flags in production
    response.cookies.set({
      name: 'stg_session',
      value: result.session.token,
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      ...(rememberMe ? { maxAge: 24 * 60 * 60 } : {}),
      sameSite: 'lax',
    });

    return response;
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  const cookie = req.cookies.get('stg_session')?.value;
  const authHeader = req.headers.get('authorization');
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : cookie;

  const session = verifySessionToken(token);
  if (!session) {
    return NextResponse.json({ success: false, session: null }, { status: 401 });
  }

  return NextResponse.json({ success: true, session: serializePublicSession(session) });
}

export async function DELETE(req: NextRequest) {
  const cookie = req.cookies.get('stg_session')?.value;
  const authHeader = req.headers.get('authorization');
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : cookie;
  const session = verifySessionToken(token);

  if (session) {
    revokeSessionToken(token);
    const clientIp = getClientIp(req);
    repo.recordAuditLog({
      action: 'STAFF_LOGOUT',
      entityType: 'security',
      entityId: session.userId,
      userId: session.userId,
      userName: session.name,
      userRole: session.role,
      details: `Staff logout for ${session.email} (${session.role})`,
      ipAddress: clientIp,
    });
  }

  const response = NextResponse.json({ success: true, message: 'Signed out successfully' });
  response.cookies.delete('stg_session');
  return response;
}
