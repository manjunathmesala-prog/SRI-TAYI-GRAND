import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { NightAuditService, getISTDateString, getScheduledBusinessDateIST } from '@/lib/services/night-audit-service';
import { verifyStaffRole } from '@/lib/auth';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const auditService = new NightAuditService();

function timingSafeSecretEqual(candidate: string | null | undefined, expected: string | undefined): boolean {
  if (!candidate || !expected) return false;
  const key = crypto.randomBytes(32);
  const a = crypto.createHmac('sha256', key).update(candidate, 'utf8').digest();
  const b = crypto.createHmac('sha256', key).update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}

function getAuthorization(req: Request): { authorized: boolean; isSuperAdminOrCron: boolean } {
  const cronSecret = process.env.CRON_SECRET;
  const auditSecret = process.env.NIGHT_AUDIT_SECRET;

  const authHeader = req.headers.get('authorization');
  const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  const xAuditSecret = req.headers.get('x-audit-secret');

  if (
    timingSafeSecretEqual(xAuditSecret, auditSecret) ||
    timingSafeSecretEqual(bearer, cronSecret) ||
    timingSafeSecretEqual(bearer, auditSecret)
  ) {
    return { authorized: true, isSuperAdminOrCron: true };
  }

  const staffAuth = verifyStaffRole(req, ['Super Admin', 'Hotel Manager', 'Accounts']);
  if (staffAuth.authorized) {
    return {
      authorized: true,
      isSuperAdminOrCron: staffAuth.session?.role === 'Super Admin',
    };
  }

  return { authorized: false, isSuperAdminOrCron: false };
}

export async function GET(req: NextRequest) {
  if (!getAuthorization(req).authorized) {
    return NextResponse.json({ success: false, error: 'Unauthorized: Valid CRON_SECRET, NIGHT_AUDIT_SECRET, or staff session required' }, { status: 401 });
  }

  const url = new URL(req.url);
  const businessDate = url.searchParams.get('businessDate') || getScheduledBusinessDateIST();
  const force = url.searchParams.get('force') === 'true';

  try {
    const result = await auditService.runNightAudit({
      businessDate,
      runType: 'scheduled',
      triggeredBy: 'Vercel Cron Engine (00:00 IST)',
      forceReaudit: force,
    });

    if (result.skipped) {
      return NextResponse.json({
        success: true,
        skipped: true,
        message: result.skipReason || 'Scheduled Night Audit paused in configuration.',
        businessDate,
      });
    }

    return NextResponse.json({
      success: true,
      message: result.isIdempotentReplay
        ? `Audit for ${businessDate} was already completed (idempotent replay)`
        : `Automated Night Audit executed successfully for ${businessDate}`,
      businessDate,
      auditId: result.auditId,
      pdfPath: result.pdfPath,
      pdfFilename: result.pdfFilename,
      sha256: result.sha256,
      isIdempotentReplay: Boolean(result.isIdempotentReplay),
      deliveries: result.deliveries,
      result,
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const authResult = getAuthorization(req);
  if (!authResult.authorized) {
    return NextResponse.json({ success: false, error: 'Unauthorized: Valid CRON_SECRET, NIGHT_AUDIT_SECRET, or staff session required' }, { status: 401 });
  }

  let businessDate = getISTDateString();
  let triggeredBy = 'Operational Dispatch (Staff Trigger)';
  let runType: 'scheduled' | 'manual' = 'manual';
  let forceReaudit = false;
  let overrideRecipients = undefined;

  try {
    const body = await req.json().catch(() => ({}));
    if (body?.businessDate) {
      businessDate = getISTDateString(body.businessDate);
    } else if (body?.runType === 'scheduled') {
      businessDate = getScheduledBusinessDateIST();
    }
    if (body?.triggeredBy) {
      triggeredBy = body.triggeredBy;
    }
    if (body?.runType) {
      runType = body.runType;
    }
    if (body?.forceReaudit) {
      forceReaudit = Boolean(body.forceReaudit);
    }
    if (Array.isArray(body?.overrideRecipients)) {
      if (!authResult.isSuperAdminOrCron) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: Only Super Admin can override financial audit recipients.' },
          { status: 403 }
        );
      }
      overrideRecipients = body.overrideRecipients;
    }
  } catch {
    // Fallback to today IST
  }

  try {
    const result = await auditService.runNightAudit({
      businessDate,
      runType,
      triggeredBy,
      forceReaudit,
      overrideRecipients,
    });

    if (result.skipped) {
      return NextResponse.json({
        success: true,
        skipped: true,
        message: result.skipReason || 'Scheduled Night Audit paused in configuration.',
        businessDate,
      });
    }

    return NextResponse.json({
      success: true,
      message: result.isIdempotentReplay
        ? `Audit for ${businessDate} was already completed (idempotent replay)`
        : `Night Audit (${runType}) executed successfully for ${businessDate}`,
      businessDate,
      auditId: result.auditId,
      pdfPath: result.pdfPath,
      pdfFilename: result.pdfFilename,
      sha256: result.sha256,
      isIdempotentReplay: Boolean(result.isIdempotentReplay),
      deliveries: result.deliveries,
      result,
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
