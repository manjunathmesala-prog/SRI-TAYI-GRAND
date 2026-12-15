import { NextRequest, NextResponse } from 'next/server';
import { repo } from '@/lib/db/repository';
import { verifyStaffRole } from '@/lib/auth';

export const dynamic = 'force-dynamic';

const ALLOWED_SETTINGS_KEYS = new Set([
  'hotel_name',
  'tagline',
  'phone',
  'whatsapp',
  'email',
  'address',
  'check_in_time',
  'check_out_time',
  'tax_percentage',
  'gst_number',
  'extra_person_charge',
  'wifi_ssid',
  'wifi_password',
  'cancellation_policy',
  'reschedule_policy',
  'allow_pay_at_hotel',
  'allow_partial_advance',
  'require_advance_payment',
  'advance_percentage',
  'min_advance_percentage',
  'min_advance_fixed_rupees',
  'hold_timeout_minutes',
  'night_audit_config',
  'hero_title',
  'hero_subtitle',
  'about_text',
  'amenities_text',
]);

export async function GET(req: NextRequest) {
  try {
    const auth = verifyStaffRole(req, ['Super Admin']);
    if (!auth.authorized) {
      return NextResponse.json(
        { success: false, error: auth.error || 'Access denied: Super Admin role required' },
        { status: auth.session ? 403 : 401 }
      );
    }

    await repo.ensureSettingsLoaded();
    const settings = repo.getSettings();
    return NextResponse.json({
      success: true,
      settings,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message || 'Failed to fetch settings' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = verifyStaffRole(req, ['Super Admin']);
    if (!auth.authorized) {
      return NextResponse.json(
        { success: false, error: auth.error || 'Access denied: Super Admin role required' },
        { status: auth.session ? 403 : 401 }
      );
    }

    const body = await req.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ success: false, error: 'Invalid settings payload' }, { status: 400 });
    }
    const sanitizedUpdates: Record<string, any> = {};
    for (const [key, value] of Object.entries(body)) {
      if (ALLOWED_SETTINGS_KEYS.has(key)) {
        sanitizedUpdates[key] = value;
      }
    }
    if (Object.keys(sanitizedUpdates).length === 0) {
      return NextResponse.json({ success: false, error: 'No valid settings fields provided' }, { status: 400 });
    }
    const updated = repo.updateSettings(sanitizedUpdates);

    return NextResponse.json({
      success: true,
      message: 'Hotel settings updated and synchronized to Supabase cloud.',
      settings: updated,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message || 'Failed to update settings' },
      { status: 500 }
    );
  }
}
