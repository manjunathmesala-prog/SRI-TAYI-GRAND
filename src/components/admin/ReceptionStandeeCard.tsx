'use client';

import { useState, useEffect } from 'react';
import {
  Sparkles,
  Printer,
  Download,
  ExternalLink,
  Wifi,
  CheckCircle2,
  Copy,
  RefreshCw,
} from 'lucide-react';

interface ReceptionStandeeCardProps {
  active?: boolean;
  variant?: 'modal' | 'page';
  onStatusReady?: (ready: boolean) => void;
}

/**
 * Unified Reception QR Standee preview, copy, PNG download, and print card
 * shared across ReceptionStandeeModal and /admin/rfid/standee.
 */
export function ReceptionStandeeCard({
  active = true,
  variant = 'modal',
  onStatusReady,
}: ReceptionStandeeCardProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [copied, setCopied] = useState(false);
  const [targetUrl, setTargetUrl] = useState('');
  const [downloadPngUrl, setDownloadPngUrl] = useState('/api/walk-in/standee-qr?download=true');

  useEffect(() => {
    if (!active) return;
    let isCancelled = false;

    async function loadQR() {
      setIsGenerating(true);
      try {
        const hostParam = typeof window !== 'undefined' ? `&host=${encodeURIComponent(window.location.origin)}` : '';
        const res = await fetch(`/api/walk-in/standee-qr?format=json${hostParam}`, {
          credentials: 'same-origin',
        });
        if (res.ok) {
          const data = await res.json();
          if (!isCancelled) {
            if (data.dataUrl) setQrDataUrl(data.dataUrl);
            if (data.targetUrl) setTargetUrl(data.targetUrl);
            if (data.downloadUrl) setDownloadPngUrl(data.downloadUrl);
            onStatusReady?.(Boolean(data.dataUrl));
          }
        }
      } catch (err) {
        console.error('Failed to generate standee QR:', err);
      } finally {
        if (!isCancelled) setIsGenerating(false);
      }
    }

    loadQR();
    return () => {
      isCancelled = true;
    };
  }, [active, onStatusReady]);

  const handleCopyUrl = () => {
    if (!targetUrl) return;
    navigator.clipboard.writeText(targetUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const isPage = variant === 'page';

  return (
    <div className={isPage ? 'space-y-6' : 'space-y-4'}>
      {/* QR Destination Link */}
      <div
        className={
          isPage
            ? 'p-4 rounded-2xl bg-white border border-[#E6D9C5]/80 shadow-[0_4px_20px_rgba(33,24,15,0.03)] space-y-2'
            : 'space-y-1.5 text-xs bg-[#FAF7F2] p-3 rounded-xl border border-[#EFE3D6]'
        }
      >
        <label className={isPage ? 'text-xs font-medium text-[#2A1D13] block' : 'font-bold text-[#382216] block'}>
          QR Code Destination Link:
        </label>
        <div
          className={
            isPage
              ? 'flex items-center justify-between text-xs bg-[#FAF8F5] px-3.5 py-2 rounded-xl border border-[#E6D9C5]'
              : 'flex items-center justify-between text-[11px] bg-white p-2.5 rounded-lg border border-[#EFE3D6]'
          }
        >
          <span className={`truncate font-mono ${isPage ? 'text-xs text-[#2A1D13] max-w-md' : 'text-[#241912] max-w-[340px]'}`}>
            {targetUrl}
          </span>
          <button
            type="button"
            onClick={handleCopyUrl}
            className="text-[#8D672F] hover:text-[#2A1D13] font-bold text-xs flex items-center gap-1 shrink-0 ml-2 cursor-pointer transition-colors"
          >
            {copied ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5 text-[#D8AD56]" />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
        </div>
      </div>

      {/* Printable Acrylic Standee Preview */}
      <div
        id={isPage ? 'print-standee' : 'reception-standee-card'}
        className={`rounded-3xl bg-gradient-to-b from-[#241912] via-[#382216] to-[#1E110A] text-white text-center border-2 border-[#D8AD56]/80 shadow-2xl relative overflow-hidden ${
          isPage ? 'p-5 sm:p-8 space-y-4 max-w-md mx-auto' : 'p-5 space-y-3'
        }`}
      >
        <div className="flex items-center justify-center gap-1.5 text-[#D8AD56]">
          <Sparkles className={isPage ? 'w-5 h-5 text-[#D8AD56]' : 'w-4 h-4 text-[#D8AD56]'} />
          <span className={`font-serif font-black tracking-widest uppercase ${isPage ? 'text-base' : 'text-sm'}`}>
            SRI TAYI GRAND
          </span>
          <Sparkles className={isPage ? 'w-5 h-5 text-[#D8AD56]' : 'w-4 h-4 text-[#D8AD56]'} />
        </div>
        <p className="text-[11px] text-[#EFE3D6]/80 font-medium">Main Road, Kadiri &bull; Luxury Stay &amp; Suites</p>

        <div className="p-3 sm:p-4 bg-white rounded-2xl inline-block shadow-2xl my-1 border-2 border-[#D8AD56]/40">
          {isGenerating || !qrDataUrl ? (
            <div className={`${isPage ? 'w-44 h-44 sm:w-52 sm:h-52' : 'w-44 h-44'} flex flex-col items-center justify-center text-gray-400 gap-2`}>
              <RefreshCw className="w-6 h-6 animate-spin text-[#D8AD56]" />
              <span className="text-[10px] text-[#241912]">Generating HD QR...</span>
            </div>
          ) : (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={qrDataUrl}
              alt="Reception Walk-In QR Code"
              className={`${isPage ? 'w-44 h-44 sm:w-52 sm:h-52' : 'w-44 h-44'} mx-auto rounded-lg`}
            />
          )}
        </div>

        <div className="space-y-1 text-xs">
          <p className={`font-serif font-black text-[#D8AD56] tracking-wide ${isPage ? 'text-base' : 'text-sm'}`}>
            SCAN TO SELF CHECK-IN
          </p>
          <p className={`font-semibold text-white/95 ${isPage ? 'text-sm' : 'text-[12px]'}`}>
            స్కాన్ చేయండి &bull; గది ఎంచుకోండి &bull; కీ తీసుకోండి
          </p>
          <p className="text-[10px] text-[#EFE3D6]/70">
            Scan QR &bull; Select Room on Phone &bull; Collect Keycard at Counter
          </p>
        </div>

        <div className="pt-2.5 border-t border-white/10 text-[10px] text-[#D8AD56] flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
          <span className="flex items-center gap-1">
            <Wifi className="w-3 h-3" />
            <span>Wi-Fi: <b>SriTayiGrand_Guest</b></span>
          </span>
          <span>Pass: <b>TayiGrand@2026</b></span>
        </div>
      </div>

      {/* Action Buttons */}
      <div className={`grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1 text-xs ${isPage ? 'max-w-md mx-auto' : ''}`}>
        <a
          href={downloadPngUrl}
          download="sri_tayi_grand_reception_qr.png"
          className="py-3 px-3 rounded-xl bg-[#43001F] hover:bg-[#2E0015] text-white font-bold flex items-center justify-center gap-1.5 shadow-md transition-all cursor-pointer text-center"
        >
          <Download className="w-4 h-4" />
          <span>Download QR (PNG)</span>
        </a>

        <button
          type="button"
          onClick={() => window.print()}
          className="py-3 px-3 rounded-xl bg-[#382216] hover:bg-[#25150F] text-[#D8AD56] font-bold flex items-center justify-center gap-1.5 shadow-sm transition-all cursor-pointer"
        >
          <Printer className="w-4 h-4 text-[#D8AD56]" />
          <span>Print Standee</span>
        </button>

        <a
          href={targetUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="col-span-2 sm:col-span-1 py-3 px-3 rounded-xl border border-gray-300 hover:bg-gray-50 text-[#382216] font-bold flex items-center justify-center gap-1.5 transition-all text-center"
        >
          <ExternalLink className="w-4 h-4" />
          <span>Open Portal</span>
        </a>
      </div>
    </div>
  );
}
