import { NextResponse } from 'next/server';
import QRCode from 'qrcode';
import { verifyStaffRole } from '@/lib/auth';

function resolveAllowedStandeeUrl(request: Request, token: string): string | null {
  const reqUrl = new URL(request.url);
  const { searchParams } = reqUrl;
  const targetUrlParam = (searchParams.get('targetUrl') || '').trim();
  const hostParam = (searchParams.get('host') || '').trim();

  const allowedOrigins = new Set<string>([
    'https://sritayigrand.com',
    'https://www.sritayigrand.com',
    reqUrl.origin,
  ]);
  const configuredAppUrl = (process.env.NEXT_PUBLIC_APP_URL || '').trim();
  if (configuredAppUrl) {
    try {
      allowedOrigins.add(new URL(configuredAppUrl).origin);
    } catch {}
  }

  const candidate = targetUrlParam || (hostParam ? `${hostParam.replace(/\/$/, '')}/walk-in?token=${encodeURIComponent(token)}` : '');
  if (!candidate) {
    return `${reqUrl.origin === 'http://localhost:3000' || reqUrl.origin.startsWith('http://127.0.0.1') ? reqUrl.origin : 'https://sritayigrand.com'}/walk-in?token=${encodeURIComponent(token)}`;
  }

  try {
    const parsed = new URL(candidate);
    if (!allowedOrigins.has(parsed.origin)) {
      return null;
    }
    if (!parsed.pathname.startsWith('/walk-in')) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Endpoint: GET /api/walk-in/standee-qr
 * Staff-authenticated QR code generator restricted strictly to same-origin /walk-in URLs.
 */
export async function GET(request: Request) {
  try {
    const auth = verifyStaffRole(request, ['Super Admin', 'Hotel Manager', 'Front Desk', 'Receptionist']);
    if (!auth.authorized) {
      return NextResponse.json(
        { success: false, error: auth.error || 'Unauthorized: Staff authentication required.' },
        { status: auth.session ? 403 : 401 }
      );
    }

    const { searchParams } = new URL(request.url);
    const configuredToken = (process.env.WALK_IN_KIOSK_TOKEN || 'STG_RECEPT_DESK_SEC_7749').trim();
    const token = (searchParams.get('token') || configuredToken).trim();
    const download = searchParams.get('download') === 'true';
    const format = searchParams.get('format') || (download ? 'png' : 'json');

    const targetUrl = resolveAllowedStandeeUrl(request, token);
    if (!targetUrl) {
      return NextResponse.json(
        { success: false, error: 'Invalid targetUrl or host: Only official Sri Tayi Grand /walk-in origins are permitted.' },
        { status: 400 }
      );
    }

    if (format === 'png' || download) {
      const pngBuffer = await QRCode.toBuffer(targetUrl, {
        width: 1024,
        margin: 2,
        color: {
          dark: '#241912',
          light: '#FFFFFF',
        },
        errorCorrectionLevel: 'H',
      });

      return new NextResponse(new Uint8Array(pngBuffer), {
        status: 200,
        headers: {
          'Content-Type': 'image/png',
          'Content-Disposition': 'attachment; filename="sri_tayi_grand_reception_qr.png"',
          'Cache-Control': 'private, no-store',
        },
      });
    }

    if (format === 'svg') {
      const svgString = await QRCode.toString(targetUrl, {
        type: 'svg',
        margin: 2,
        color: {
          dark: '#241912',
          light: '#FFFFFF',
        },
        errorCorrectionLevel: 'H',
      });

      return new NextResponse(svgString, {
        status: 200,
        headers: {
          'Content-Type': 'image/svg+xml',
          'Content-Disposition': download ? 'attachment; filename="sri_tayi_grand_reception_qr.svg"' : 'inline',
          'Cache-Control': 'private, no-store',
        },
      });
    }

    const dataUrl = await QRCode.toDataURL(targetUrl, {
      width: 600,
      margin: 2,
      color: {
        dark: '#241912',
        light: '#FFFFFF',
      },
      errorCorrectionLevel: 'H',
    });

    return NextResponse.json({
      success: true,
      dataUrl,
      targetUrl,
      downloadUrl: `/api/walk-in/standee-qr?targetUrl=${encodeURIComponent(targetUrl)}&download=true`,
    });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'QR generation error';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
