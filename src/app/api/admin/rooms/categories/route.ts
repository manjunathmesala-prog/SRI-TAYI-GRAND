import { NextRequest, NextResponse } from 'next/server';
import { repo } from '@/lib/db/repository';
import { verifyStaffRole } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const auth = verifyStaffRole(req, [
      'Super Admin',
      'Hotel Manager',
      'Front Desk',
      'Receptionist',
      'Housekeeping',
      'Accounts',
    ]);
    if (!auth.authorized) {
      return NextResponse.json(
        { success: false, error: auth.error || 'Unauthorized' },
        { status: auth.session ? 403 : 401 }
      );
    }

    await repo.ensureCategoriesLoaded();
    const categories = repo.getCategories();
    return NextResponse.json({
      success: true,
      categories,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message || 'Failed to fetch categories' },
      { status: 500 }
    );
  }
}

const ALLOWED_CATEGORY_UPDATES = new Set([
  'name',
  'short_description',
  'base_price_per_night',
  'extra_person_tariff_rupees',
  'tax_percentage',
  'max_occupancy',
  'max_adults',
  'max_children',
  'amenities',
  'cover_image_url',
  'gallery_images',
  'is_active',
]);

export async function POST(req: NextRequest) {
  try {
    const auth = verifyStaffRole(req, ['Super Admin', 'Hotel Manager']);
    if (!auth.authorized) {
      return NextResponse.json(
        { success: false, error: auth.error || 'Access denied' },
        { status: auth.session ? 403 : 401 }
      );
    }

    const body = await req.json();
    const { categoryId, ...rawUpdates } = body || {};

    if (!categoryId || typeof categoryId !== 'string') {
      return NextResponse.json({ success: false, error: 'categoryId is required' }, { status: 400 });
    }

    const updates: Record<string, any> = {};
    for (const [k, v] of Object.entries(rawUpdates)) {
      if (ALLOWED_CATEGORY_UPDATES.has(k)) {
        updates[k] = v;
      }
    }
    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ success: false, error: 'No valid category update fields provided' }, { status: 400 });
    }

    const updated = repo.updateCategory(categoryId, updates);
    if (!updated) {
      return NextResponse.json({ success: false, error: `Category ${categoryId} not found` }, { status: 404 });
    }

    return NextResponse.json({
      success: true,
      message: `Category ${updated.name} updated successfully.`,
      category: updated,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message || 'Failed to update category' },
      { status: 500 }
    );
  }
}
