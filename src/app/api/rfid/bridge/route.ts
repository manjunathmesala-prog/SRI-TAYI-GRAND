import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { repo } from '@/lib/db/repository';
import { getRegisteredBridgeTunnelUrl, saveRegisteredBridgeTunnelUrl } from '@/lib/db/supabase-rfid';
import { verifyStaffRole } from '@/lib/auth';
import path from 'path';
import fs from 'fs';
import { spawn } from 'child_process';

const DEFAULT_BRIDGE_URL = process.env.RFID_BRIDGE_URL || 'http://127.0.0.1:8989';
const PERMANENT_TUNNEL_URL = process.env.RFID_PERMANENT_TUNNEL_URL || 'https://rfid.sritayigrand.com';

const ALLOWED_BRIDGE_ENDPOINTS = new Set([
  '/api/status',
  '/api/read-card',
  '/api/issue-card',
  '/api/checkout-card',
]);

function getBridgeOutgoingHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const secret = (process.env.RFID_BRIDGE_SECRET || '').trim();
  return {
    ...extra,
    ...(secret ? { 'X-Bridge-Auth': secret } : {}),
  };
}

function timingSafeTokenMatch(provided: string | null | undefined, expected: string | undefined): boolean {
  if (!provided || !expected) return false;
  const key = crypto.randomBytes(32);
  const a = crypto.createHmac('sha256', key).update(provided.trim(), 'utf8').digest();
  const b = crypto.createHmac('sha256', key).update(expected.trim(), 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}

function isValidTunnelRegistrationUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'rfid.sritayigrand.com' ||
      host.endsWith('.sritayigrand.com') ||
      /^[a-z0-9-]+\.trycloudflare\.com$/.test(host)
    );
  } catch {
    return false;
  }
}

function isAllowedBridgeHost(rawHost: string, registeredTunnelUrl: string | null): boolean {
  try {
    const parsed = new URL(rawHost);
    if (parsed.username || parsed.password || parsed.search || parsed.hash) return false;
    if (parsed.pathname !== '/' && parsed.pathname !== '') return false;

    const hostname = parsed.hostname.toLowerCase();
    if (parsed.protocol === 'http:') {
      const port = parsed.port || '80';
      return (hostname === '127.0.0.1' || hostname === 'localhost') && ['8989', '8990', '8991'].includes(port);
    }
    if (parsed.protocol === 'https:') {
      if (hostname === 'rfid.sritayigrand.com' || hostname.endsWith('.sritayigrand.com')) return true;
      try {
        if (PERMANENT_TUNNEL_URL && parsed.origin === new URL(PERMANENT_TUNNEL_URL).origin) return true;
      } catch {}
      if (registeredTunnelUrl) {
        try {
          if (parsed.origin === new URL(registeredTunnelUrl).origin) return true;
        } catch {}
      }
    }
    return false;
  } catch {
    return false;
  }
}

let cachedTunnelUrl: string | null = null;
let lastTunnelFetchTime = 0;
const TUNNEL_CACHE_TTL = 10000; // 10 seconds cache

async function getResolvedTunnelUrl(forceFresh: boolean = false): Promise<string | null> {
  const now = Date.now();
  if (!forceFresh && cachedTunnelUrl && now - lastTunnelFetchTime < TUNNEL_CACHE_TTL) {
    return cachedTunnelUrl;
  }

  // 1. Direct Supabase integration registry check
  try {
    const supabaseUrl = await getRegisteredBridgeTunnelUrl();
    if (supabaseUrl) {
      cachedTunnelUrl = supabaseUrl;
      lastTunnelFetchTime = now;
      return supabaseUrl;
    }
  } catch {}

  // 2. Local status file check
  try {
    const tunnelFile = path.join(process.cwd(), 'latest_production_tunnel_url.txt');
    if (fs.existsSync(tunnelFile)) {
      const url = fs.readFileSync(tunnelFile, 'utf8').trim().replace(/\/+$/, '');
      if (url.startsWith('https://')) {
        cachedTunnelUrl = url;
        lastTunnelFetchTime = now;
        return url;
      }
    }
  } catch {}

  // 3. Fallback to permanent named domain in production cloud
  if (PERMANENT_TUNNEL_URL && (process.env.NODE_ENV === 'production' || process.platform !== 'win32')) {
    cachedTunnelUrl = PERMANENT_TUNNEL_URL;
    lastTunnelFetchTime = now;
    return PERMANENT_TUNNEL_URL;
  }

  return cachedTunnelUrl;
}

/**
 * Auto-Spawns the Be-Tech C# Hardware Bridge Service in the background if it is stopped.
 */
let lastAutoSpawnAttempt = 0;

function autoSpawnHardwareBridge(): boolean {
  if (process.platform !== 'win32') return false;
  const now = Date.now();
  if (now - lastAutoSpawnAttempt < 60000) return false; // 60s cooldown
  lastAutoSpawnAttempt = now;

  try {
    const candidatePaths = [
      path.join(process.cwd(), 'rfid-bridge', 'bin', 'SriTayiGrandKeycardBridge.exe'),
      path.join(process.env.LOCALAPPDATA || '', 'SriTayiGrand', 'RFIDBridge', 'SriTayiGrandKeycardBridge.exe'),
    ];

    const exePath = candidatePaths.find((p) => p && fs.existsSync(p));
    if (!exePath) return false;

    const workingDir = path.dirname(exePath);

    const child = spawn(exePath, [], {
      cwd: workingDir,
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.unref();

    return true;
  } catch (err) {
    console.warn('[RFID Auto-Spawn] Failed to auto-launch bridge executable:', err);
    return false;
  }
}

/**
 * Universal Production RFID Hardware Bridge Gateway
 * Automatically bridges local USB Be-Tech encoder with sritayigrand.com production cloud.
 */
export async function GET(req: Request) {
  const auth = verifyStaffRole(req, ['Super Admin', 'Hotel Manager', 'Front Desk', 'Receptionist']);
  if (!auth.authorized) {
    return NextResponse.json(
      { success: false, error: auth.error || 'Unauthorized: Staff session required.' },
      { status: auth.session ? 403 : 401 }
    );
  }

  const url = new URL(req.url);
  const rawHost = url.searchParams.get('host') || DEFAULT_BRIDGE_URL;
  const targetHost = rawHost.trim().replace(/\/+$/, '');
  const tunnelUrl = await getResolvedTunnelUrl();

  if (!isAllowedBridgeHost(targetHost, tunnelUrl)) {
    return NextResponse.json(
      { success: false, error: 'Rejected bridge host: only registered hotel RFID bridge endpoints are allowed.' },
      { status: 400 }
    );
  }

  const isLocalHost = targetHost.includes('127.0.0.1') || targetHost.includes('localhost');

  let isOnline = false;
  let bridgeData: any = null;
  let effectiveHost = targetHost;

  // 1. Attempt connection to targetHost, checking active port file or candidate ports if localhost
  const localCandidates = [targetHost];
  if (isLocalHost) {
    try {
      const portFile = path.join(process.cwd(), 'rfid-bridge', 'bin', 'bridge_active_port.txt');
      if (fs.existsSync(portFile)) {
        const p = fs.readFileSync(portFile, 'utf8').trim();
        if (/^\d+$/.test(p) && ['8989', '8990', '8991'].includes(p)) {
          localCandidates.unshift(`http://127.0.0.1:${p}`);
        }
      }
    } catch {}
    if (!localCandidates.includes('http://127.0.0.1:8989')) localCandidates.push('http://127.0.0.1:8989');
    if (!localCandidates.includes('http://127.0.0.1:8990')) localCandidates.push('http://127.0.0.1:8990');
  }

  for (const candHost of Array.from(new Set(localCandidates))) {
    if (isOnline) break;
    if (!isAllowedBridgeHost(candHost, tunnelUrl)) continue;
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 1500);

      const res = await fetch(`${candHost}/api/status`, {
        method: 'GET',
        headers: getBridgeOutgoingHeaders(),
        signal: controller.signal,
      });
      clearTimeout(timeout);

      if (res.ok) {
        bridgeData = await res.json();
        isOnline = (bridgeData.status === 'ok' || bridgeData.isOnline === true) && bridgeData.hardwareConnected !== false;
        effectiveHost = candHost;
      }
    } catch {
      // Direct connection to candidate host failed
    }
  }

  // 2. If targetHost failed and we have an active secure tunnel, check the tunnel
  if (!isOnline && tunnelUrl && tunnelUrl !== targetHost && isAllowedBridgeHost(tunnelUrl, tunnelUrl)) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 4000);

      const res = await fetch(`${tunnelUrl}/api/status`, {
        method: 'GET',
        headers: getBridgeOutgoingHeaders(),
        signal: controller.signal,
      });
      clearTimeout(timeout);

      if (res.ok) {
        bridgeData = await res.json();
        isOnline = (bridgeData.status === 'ok' || bridgeData.isOnline === true) && bridgeData.hardwareConnected !== false;
        effectiveHost = tunnelUrl;
      } else {
        cachedTunnelUrl = null;
      }
    } catch {
      cachedTunnelUrl = null;
    }
  }

  // 3. Only attempt auto-spawn if bridge service is completely dead (unresponsive) and on local Windows machine
  const bridgeServiceResponding = bridgeData !== null;
  if (!bridgeServiceResponding && isLocalHost && process.platform === 'win32') {
    const spawned = autoSpawnHardwareBridge();
    if (spawned) {
      await new Promise((r) => setTimeout(r, 1000));
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 2000);
        const res = await fetch(`${targetHost}/api/status`, {
          method: 'GET',
          headers: getBridgeOutgoingHeaders(),
          signal: controller.signal,
        });
        clearTimeout(timeout);
        if (res.ok) {
          bridgeData = await res.json();
          isOnline = (bridgeData.status === 'ok' || bridgeData.isOnline === true) && bridgeData.hardwareConnected !== false;
        }
      } catch {}
    }
  }

  if (isOnline && bridgeData) {
    return NextResponse.json({
      isOnline: true,
      mode: 'hardware',
      service: bridgeData.service || 'Be-Tech BIS 5.7 Hardware Bridge (Production)',
      port: bridgeData.port || 1,
      readerType: bridgeData.readerType || 4,
      host: effectiveHost,
      tunnelUrl: tunnelUrl || effectiveHost,
      devicesCount: repo.getRFIDDevices().length,
    });
  }

  // Fallback diagnostic status
  return NextResponse.json({
    isOnline: false,
    mode: 'hardware',
    service: 'Be-Tech BIS 5.7 USB RFID Encoder',
    port: 1,
    readerType: 4,
    host: targetHost,
    tunnelUrl: tunnelUrl || undefined,
    devicesCount: repo.getRFIDDevices().length,
    error: bridgeData?.error || 'Be-Tech USB RFID reader is not detected on USB Port 1. Ensure the USB cable is firmly plugged into this computer and click Recheck Connection.',
  });
}

export async function POST(req: Request) {
  try {
    const body = await req.json();

    // Support registering dynamic tunnel URL only from authenticated Super Admin / Manager or verified sync token
    if (body.action === 'register_tunnel' && body.tunnelUrl) {
      const staffAuth = verifyStaffRole(req, ['Super Admin', 'Hotel Manager']);
      const syncTokenProvided = req.headers.get('x-tunnel-sync-token');
      const validSyncToken = timingSafeTokenMatch(syncTokenProvided, process.env.RFID_TUNNEL_SYNC_TOKEN);

      if (!staffAuth.authorized && !validSyncToken) {
        return NextResponse.json(
          { success: false, error: 'Unauthorized: Super Admin or valid X-Tunnel-Sync-Token required.' },
          { status: staffAuth.session ? 403 : 401 }
        );
      }

      const cleanUrl = String(body.tunnelUrl).trim().replace(/\/+$/, '');
      if (!isValidTunnelRegistrationUrl(cleanUrl)) {
        return NextResponse.json(
          { success: false, error: 'Invalid tunnelUrl: only HTTPS Cloudflare or sritayigrand.com endpoints are accepted.' },
          { status: 400 }
        );
      }

      cachedTunnelUrl = cleanUrl;
      lastTunnelFetchTime = Date.now();
      try {
        fs.writeFileSync(path.join(process.cwd(), 'latest_production_tunnel_url.txt'), cleanUrl, 'utf8');
      } catch {}
      try {
        await saveRegisteredBridgeTunnelUrl(cleanUrl);
      } catch {}
      return NextResponse.json({
        success: true,
        message: 'Production hardware tunnel registered successfully',
        tunnelUrl: cleanUrl,
      });
    }

    const auth = verifyStaffRole(req, ['Super Admin', 'Hotel Manager', 'Front Desk', 'Receptionist']);
    if (!auth.authorized) {
      return NextResponse.json(
        { success: false, error: auth.error || 'Unauthorized: Staff session required.' },
        { status: auth.session ? 403 : 401 }
      );
    }

    const { endpoint, payload } = body;
    const staffUser = auth.session?.name || body.staffUser || 'Front Desk';
    const rawHost = body.targetHost || DEFAULT_BRIDGE_URL;
    let targetHost = rawHost.trim().replace(/\/+$/, '');
    const tunnelUrl = await getResolvedTunnelUrl();

    if (!isAllowedBridgeHost(targetHost, tunnelUrl)) {
      return NextResponse.json(
        { success: false, error: 'Rejected targetHost: unauthorized RFID bridge URL.' },
        { status: 400 }
      );
    }

    const rawEndpoint = typeof endpoint === 'string' ? endpoint.trim() : '';
    const targetEndpoint = rawEndpoint.startsWith('/') ? rawEndpoint : `/${rawEndpoint}`;
    if (!ALLOWED_BRIDGE_ENDPOINTS.has(targetEndpoint)) {
      return NextResponse.json(
        { success: false, error: 'Rejected bridge endpoint: unauthorized hardware command.' },
        { status: 400 }
      );
    }

    const isLocalHost = targetHost.includes('127.0.0.1') || targetHost.includes('localhost');

    if (isLocalHost && process.platform === 'win32') {
      try {
        const portFile = path.join(process.cwd(), 'rfid-bridge', 'bin', 'bridge_active_port.txt');
        if (fs.existsSync(portFile)) {
          const p = fs.readFileSync(portFile, 'utf8').trim();
          if (/^\d+$/.test(p) && ['8989', '8990', '8991'].includes(p)) {
            targetHost = `http://127.0.0.1:${p}`;
          }
        }
      } catch {}
    }

    // If targetHost is localhost/127.0.0.1 and tunnel is available, prioritize tunnel on cloud server
    if (isLocalHost && tunnelUrl && (process.env.NODE_ENV === 'production' || process.platform !== 'win32')) {
      targetHost = tunnelUrl;
    }

    const executeHardwareCommand = async (hostUrl: string) => {
      if (!isAllowedBridgeHost(hostUrl, tunnelUrl)) {
        throw new Error('Disallowed bridge host');
      }
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 25000);

      const res = await fetch(`${hostUrl}${targetEndpoint}`, {
        method: targetEndpoint === '/api/status' ? 'GET' : 'POST',
        headers: getBridgeOutgoingHeaders({
          'Content-Type': 'application/json',
          'X-Staff-User': staffUser,
        }),
        body: targetEndpoint === '/api/status' ? undefined : payload ? JSON.stringify(payload) : undefined,
        signal: controller.signal,
      });
      clearTimeout(timeout);
      return res;
    };

    // Attempt hardware command on targetHost
    try {
      let res = await executeHardwareCommand(targetHost);

      // If local failed and tunnel is available, retry on tunnel
      if (!res.ok && tunnelUrl && targetHost !== tunnelUrl) {
        try {
          res = await executeHardwareCommand(tunnelUrl);
        } catch {}
      }

      if (res.ok) {
        const hardwareResult = await res.json();
        return NextResponse.json({ ...hardwareResult, source: 'hardware' });
      } else {
        const errData = await res.json().catch(() => null);
        return NextResponse.json(
          {
            success: false,
            error: errData?.error || `Hardware error (HTTP ${res.status})`,
            source: 'hardware',
          },
          { status: res.status }
        );
      }
    } catch (fetchErr: unknown) {
      // If direct call threw and tunnel is available, try tunnel
      if (tunnelUrl && targetHost !== tunnelUrl) {
        try {
          const tunnelRes = await executeHardwareCommand(tunnelUrl);
          if (tunnelRes.ok) {
            const hardwareResult = await tunnelRes.json();
            return NextResponse.json({ ...hardwareResult, source: 'hardware' });
          }
        } catch {}
      }

      const errMsg = fetchErr instanceof Error ? fetchErr.message : 'Connection failed';
      return NextResponse.json(
        {
          success: false,
          error: `Hardware encoder bridge unreachable (${errMsg}). Ensure the Be-Tech USB cable is plugged into this computer and click Recheck RFID Connection.`,
          source: 'hardware',
        },
        { status: 503 }
      );
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Bridge proxy error';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
