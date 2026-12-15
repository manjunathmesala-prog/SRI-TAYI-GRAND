'use client';

import NextLink from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { ReceptionStandeeCard } from '@/components/admin/ReceptionStandeeCard';

export default function StandeeAdminPage() {
  return (
    <div className="min-h-screen bg-[#FAF8F5] text-[#2A1D13] p-4 sm:p-8">
      <div className="max-w-2xl mx-auto w-full min-w-0 space-y-6">
        <div className="flex items-center justify-between pb-4 border-b border-[#E6D9C5]">
          <NextLink
            href="/admin/rfid"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#786A5B] hover:text-[#2A1D13] transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Keycards</span>
          </NextLink>

          <span className="text-[10px] font-mono px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 font-medium">
            QR Engine Ready
          </span>
        </div>

        <div>
          <h1 className="font-serif text-2xl sm:text-3xl font-bold text-[#2A1D13] tracking-tight">
            Reception Standee
          </h1>
          <p className="text-xs text-[#786A5B] mt-0.5">
            Front desk QR standee for guest self check-in
          </p>
        </div>

        <ReceptionStandeeCard active variant="page" />
      </div>
    </div>
  );
}
