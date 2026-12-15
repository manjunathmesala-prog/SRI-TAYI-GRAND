import { NextResponse, NextRequest } from 'next/server';
import { searchAvailability } from '@/lib/booking-engine';
import { repo } from '@/lib/db/repository';

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const checkIn = searchParams.get('checkIn');
    const checkOut = searchParams.get('checkOut');
    const adults = Number(searchParams.get('adults')) || 1;
    const children = Number(searchParams.get('children')) || 0;
    const roomsCount = Number(searchParams.get('roomsCount') || searchParams.get('rooms')) || 1;
    const channel = searchParams.get('channel') === 'walk_in' ? 'walk_in' : 'online';

    if (!checkIn || !checkOut) {
      return NextResponse.json(
        { error: 'Check-in and check-out dates are required' },
        { status: 400 }
      );
    }

    if (new Date(checkOut) <= new Date(checkIn)) {
      return NextResponse.json(
        { error: 'Check-out date must be after check-in date' },
        { status: 400 }
      );
    }

    await repo.ensureSettingsLoaded();
    const settings = repo.getSettings();

    const results = searchAvailability(
      checkIn,
      checkOut,
      adults,
      children,
      roomsCount,
      channel
    );

    return NextResponse.json(
      {
        success: true,
        results,
        hotelPolicy: {
          allow_pay_at_hotel: settings.allow_pay_at_hotel !== false,
          allow_partial_advance: settings.allow_partial_advance !== false,
          min_advance_percentage: Number(settings.min_advance_percentage ?? 20),
          min_advance_fixed_rupees: Number(settings.min_advance_fixed_rupees ?? 500),
          tax_percentage: Number(settings.tax_percentage ?? 5),
        },
      },
      {
        headers: {
          'Cache-Control': 'public, s-maxage=10, stale-while-revalidate=30',
        },
      }
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to check availability';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { checkIn, checkOut, adults = 1, children = 0, roomsCount = 1, channel = 'online' } = body;

    if (!checkIn || !checkOut) {
      return NextResponse.json(
        { error: 'Check-in and check-out dates are required' },
        { status: 400 }
      );
    }

    if (new Date(checkOut) <= new Date(checkIn)) {
      return NextResponse.json(
        { error: 'Check-out date must be after check-in date' },
        { status: 400 }
      );
    }

    await repo.ensureSettingsLoaded();
    const settings = repo.getSettings();

    const results = searchAvailability(
      checkIn,
      checkOut,
      Number(adults),
      Number(children),
      Number(roomsCount),
      channel === 'walk_in' ? 'walk_in' : 'online'
    );

    return NextResponse.json({
      success: true,
      results,
      hotelPolicy: {
        allow_pay_at_hotel: settings.allow_pay_at_hotel !== false,
        allow_partial_advance: settings.allow_partial_advance !== false,
        min_advance_percentage: Number(settings.min_advance_percentage ?? 20),
        min_advance_fixed_rupees: Number(settings.min_advance_fixed_rupees ?? 500),
        tax_percentage: Number(settings.tax_percentage ?? 5),
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to check availability';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
