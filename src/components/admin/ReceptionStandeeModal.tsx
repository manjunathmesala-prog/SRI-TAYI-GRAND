'use client';

import { QrCode } from 'lucide-react';
import { ReceptionStandeeCard } from './ReceptionStandeeCard';

interface ReceptionStandeeModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultToken?: string;
}

export function ReceptionStandeeModal({
  isOpen,
  onClose,
}: ReceptionStandeeModalProps) {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto animate-in fade-in duration-200">
      <div className="w-full max-w-lg bg-white rounded-3xl shadow-2xl border border-[#D8AD56]/40 p-5 sm:p-6 space-y-4 my-auto">
        <div className="flex items-center justify-between pb-3 border-b border-[#EFE3D6]">
          <div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-[#D8AD56]">
              FRONT DESK HARDWARE DEPLOYMENT
            </span>
            <h3 className="font-serif text-lg sm:text-xl font-bold text-[#241912] flex items-center gap-2">
              <QrCode className="w-5 h-5 text-[#D8AD56]" />
              <span>Reception Acrylic Standee &amp; QR</span>
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-gray-100 hover:bg-gray-200 flex items-center justify-center font-bold text-gray-600 cursor-pointer"
          >
            ✕
          </button>
        </div>

        <ReceptionStandeeCard active={isOpen} variant="modal" />
      </div>
    </div>
  );
}
