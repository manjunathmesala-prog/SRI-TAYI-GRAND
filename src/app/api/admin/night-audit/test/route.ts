import { NextRequest, NextResponse } from 'next/server';
import { verifyStaffRole } from '@/lib/auth';
import { NightAuditService, getISTDateString } from '@/lib/services/night-audit-service';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const auditService = new NightAuditService();

export async function POST(req: NextRequest) {
  try {
    const auth = verifyStaffRole(req, ['Super Admin', 'Hotel Manager', 'Accounts']);
    if (!auth.authorized) {
      return NextResponse.json({ success: false, error: auth.error }, { status: 403 });
    }

    const body = await req.json().catch(() => ({}));
    const businessDate = getISTDateString(body.businessDate || new Date());

    // Only Super Admin can specify arbitrary override recipient email/phone for test dispatches
    let overrideRecipients = undefined;
    if (body.testEmail || body.testPhone) {
      if (auth.session?.role !== 'Super Admin') {
        return NextResponse.json(
          { success: false, error: 'Forbidden: Only Super Admin can override financial audit recipients.' },
          { status: 403 }
        );
      }
      if (body.testEmail) {
        overrideRecipients = [{ channel: 'email' as const, address: String(body.testEmail).trim(), name: 'Test Recipient' }];
      } else if (body.testPhone) {
        overrideRecipients = [{ channel: 'whatsapp' as const, address: String(body.testPhone).trim(), name: 'Test Recipient' }];
      }
    }

    const triggerName = auth.session?.name ? `${auth.session.name} (${auth.session.role})` : 'Authorized Staff (Manual Test)';
    const result = await auditService.runNightAudit({
      businessDate,
      runType: 'test',
      isTest: true,
      overrideRecipients,
      triggeredBy: triggerName,
    });

    return NextResponse.json({
      success: true,
      message: `Night Audit report generated and dispatched for ${businessDate}`,
      result,
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
