import { NextRequest, NextResponse } from 'next/server';
import { authenticateStaffWithDb, verifySessionToken } from '@/lib/auth';
import { checkRateLimit, getClientIp } from '@/lib/rate-limiter';
import { recordStaffLoginInSupabase, syncAuditLogToSupabase } from '@/lib/db/supabase-sync';
import { repo } from '@/lib/db/repository';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    // Brute-force and credential-stuffing prevention: max 30 login attempts per 10 minutes per IP
    const clientIp = getClientIp(req);
    const isLocal = clientIp === '127.0.0.1' || clientIp === '::1' || clientIp === 'localhost';
    const maxAttempts = isLocal || process.env.NODE_ENV !== 'production' ? 100 : 30;
    const rateCheck = checkRateLimit(`auth:${clientIp}`, maxAttempts, 10 * 60 * 1000);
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

    const { email, password } = await req.json();
    const result = await authenticateStaffWithDb(email, password);

    if (!result.success || !result.session) {
      return NextResponse.json(
        { success: false, error: result.error || 'Authentication failed' },
        { status: result.statusCode || 401 }
      );
    }

    const loginEntry = repo.recordAuditLog({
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
      syncAuditLogToSupabase(loginEntry),
    ]);

    const response = NextResponse.json({
      success: true,
      message: `Welcome back, ${result.session.name} (${result.session.role})`,
      session: result.session,
    });

    // Enforce strict HTTP-Only, SameSite, and Secure flags in production
    response.cookies.set({
      name: 'stg_session',
      value: result.session.token,
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: 24 * 60 * 60,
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

  return NextResponse.json({ success: true, session });
}

export async function DELETE(req: NextRequest) {
  const cookie = req.cookies.get('stg_session')?.value;
  const authHeader = req.headers.get('authorization');
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : cookie;
  const session = verifySessionToken(token);

  if (session) {
    const clientIp = getClientIp(req);
    const logoutEntry = repo.recordAuditLog({
      action: 'STAFF_LOGOUT',
      entityType: 'security',
      entityId: session.userId,
      userId: session.userId,
      userName: session.name,
      userRole: session.role,
      details: `Staff logout for ${session.email} (${session.role})`,
      ipAddress: clientIp,
    });
    await Promise.allSettled([syncAuditLogToSupabase(logoutEntry)]);
  }

  const response = NextResponse.json({ success: true, message: 'Signed out successfully' });
  response.cookies.delete('stg_session');
  return response;
}
