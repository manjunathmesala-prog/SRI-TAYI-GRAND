'use client';

import { useState, useEffect, useCallback } from 'react';
import {
  HallEnquiry,
  HallEnquiryStatus,
  ConventionQuote,
} from '@/types';
import { getAdminHeaders } from '@/lib/auth-storage';
import {
  Calendar,
  Search,
  FileText,
  Mail,
  X,
  Sparkles,
  Printer,
} from 'lucide-react';
import { useRealtimeSync } from '@/lib/realtime-client';
import { LuxurySelect } from '@/components/ui/LuxurySelect';
import { useAdminLanguage } from '@/i18n/admin/AdminLanguageContext';

export default function ConventionHallAdminPage() {
  const { isTelugu } = useAdminLanguage();
  const [activeTab, setActiveTab] = useState<'quotes' | 'builder' | 'enquiries'>('builder');
  const [searchQuery, setSearchQuery] = useState('');
  const [enquiries, setEnquiries] = useState<HallEnquiry[]>([]);
  const [quotes, setQuotes] = useState<ConventionQuote[]>([]);
  const [loading, setLoading] = useState(true);

  // Enquiry Management Modal
  const [selectedEnquiry, setSelectedEnquiry] = useState<HallEnquiry | null>(null);
  const [enqStatus, setEnqStatus] = useState<HallEnquiryStatus>('new');
  const [enqQuotedAmount, setEnqQuotedAmount] = useState<number>(45000);
  const [enqAdvanceAmount, setEnqAdvanceAmount] = useState<number>(15000);
  const [enqAdminNotes, setEnqAdminNotes] = useState('');

  // Simplified Quotation Builder Form State (Hall Rental & Custom Event Details)
  const [clientName, setClientName] = useState('');
  const [clientPhone, setClientPhone] = useState('');
  const [clientEmail, setClientEmail] = useState('');
  const [eventName, setEventName] = useState('');
  const [eventDate, setEventDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 14);
    return d.toISOString().split('T')[0];
  });
  const [guestCount, setGuestCount] = useState<number>(200);
  const [hallRental, setHallRental] = useState<number>(45000);

  const [isSubmittingQuote, setIsSubmittingQuote] = useState(false);
  const [viewingQuoteForPrint, setViewingQuoteForPrint] = useState<ConventionQuote | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const showToast = (type: 'success' | 'error', message: string) => {
    setToast({ type, message });
    setTimeout(() => setToast(null), 4000);
  };

  const fetchData = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/convention-hall', {
        headers: getAdminHeaders(),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.enquiries) setEnquiries(data.enquiries);
        if (data.quotes) setQuotes(data.quotes);
      }
    } catch {
      // Ignore
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  useRealtimeSync({
    onRefresh: fetchData,
  });

  // Calculate Hall Rental pricing
  const subtotal = Math.max(0, Number(hallRental) || 0);
  const gstRate = 0.05;
  const gstAmount = Math.round(subtotal * gstRate);
  const grandTotal = subtotal + gstAmount;

  // Handle Generate Quote
  const handleGenerateQuote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clientName || !clientPhone || !eventName || guestCount <= 0) {
      showToast('error', 'Please complete all required fields.');
      return;
    }

    setIsSubmittingQuote(true);
    try {
      const res = await fetch('/api/admin/convention-hall', {
        method: 'POST',
        headers: getAdminHeaders({
          'Content-Type': 'application/json',
        }),
        body: JSON.stringify({
          action: 'create_quote',
          client_name: clientName,
          client_phone: clientPhone,
          client_email: clientEmail,
          event_name: eventName,
          event_date: eventDate,
          seating_layout: 'theater',
          guest_count: Number(guestCount),
          catering_package: 'none',
          catering_rate_per_plate: 0,
          hall_rental_charge: subtotal,
          av_sound_lighting: 0,
          stage_decoration: 0,
          generator_diesel: 0,
          subtotal,
          gst_rate: gstRate,
          gst_amount: gstAmount,
          total_amount: grandTotal,
          status: 'draft',
          valid_until: new Date(Date.now() + 14 * 86400000).toISOString().split('T')[0],
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to generate quote');
      }

      showToast('success', 'Convention quotation generated successfully.');
      setClientName('');
      setClientPhone('');
      setClientEmail('');
      setEventName('');
      await fetchData();
      setViewingQuoteForPrint(data.quote);
      setActiveTab('quotes');
    } catch (err: any) {
      showToast('error', err.message || 'Error generating quote');
    } finally {
      setIsSubmittingQuote(false);
    }
  };

  // Convert Enquiry into Quote Form
  const handleBuildQuoteFromEnquiry = (enq: HallEnquiry) => {
    setClientName(enq.name);
    setClientPhone(enq.phone);
    setClientEmail(enq.email || '');
    setEventName(enq.event_type || 'Convention Event');
    setEventDate(enq.event_date);
    setGuestCount(enq.expected_guests || 250);
    setActiveTab('builder');
  };

  // Save Enquiry Status
  const handleSaveEnquiry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEnquiry) return;

    try {
      const res = await fetch('/api/admin/convention-hall', {
        method: 'POST',
        headers: getAdminHeaders({
          'Content-Type': 'application/json',
        }),
        body: JSON.stringify({
          action: 'update_enquiry',
          id: selectedEnquiry.id,
          status: enqStatus,
          admin_notes: enqAdminNotes,
          quoted_amount: Number(enqQuotedAmount),
          advance_amount: Number(enqAdvanceAmount),
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to update enquiry');
      }

      setSelectedEnquiry(null);
      showToast('success', 'Enquiry status and quote updated successfully.');
      await fetchData();
    } catch (err: any) {
      showToast('error', err.message || 'Error saving enquiry');
    }
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'approved':
      case 'confirmed':
        return 'bg-emerald-100 text-emerald-800 border-emerald-300';
      case 'sent':
      case 'quotation_sent':
        return 'bg-blue-100 text-blue-800 border-blue-300';
      case 'draft':
      case 'contacted':
        return 'bg-amber-100 text-amber-800 border-amber-300';
      case 'rejected':
      case 'lost':
        return 'bg-rose-100 text-rose-800 border-rose-300';
      default:
        return 'bg-stone-100 text-stone-800 border-stone-200';
    }
  };

  const filteredQuotes = quotes.filter((q) =>
    q.quote_number.toLowerCase().includes(searchQuery.toLowerCase()) ||
    q.client_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    q.event_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    q.client_phone.includes(searchQuery)
  );

  const filteredEnquiries = enquiries.filter((e) =>
    e.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    e.enquiry_reference.toLowerCase().includes(searchQuery.toLowerCase()) ||
    e.phone.includes(searchQuery) ||
    e.event_type.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <div className="space-y-8 max-w-7xl mx-auto">
      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed top-4 right-4 z-50 px-4 py-3 rounded-xl shadow-lg border flex items-center gap-3 transition-all animate-in slide-in-from-top-2 ${
            toast.type === 'success'
              ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
              : 'bg-rose-50 text-rose-900 border-rose-200'
          }`}
        >
          <span className="text-sm font-medium">{toast.message}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-xs opacity-70 hover:opacity-100 font-bold ml-2"
          >
            ✕
          </button>
        </div>
      )}

      {/* Clean Luxury Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[#E6D9C5]">
        <div>
          <h1 className="font-serif text-2xl sm:text-3xl font-bold text-[#2A1D13] tracking-tight">
            Convention Hall
          </h1>
          <p className="text-xs text-[#786A5B] mt-0.5">
            Event quotes, layouts, and banquet packages
          </p>
        </div>

        {/* Search */}
        <div className="relative w-full sm:w-72">
          <Search className="w-3.5 h-3.5 text-[#786A5B] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search ref, client, event..."
            className="w-full text-xs font-medium pl-9 pr-3.5 py-2 rounded-xl border border-[#E6D9C5] bg-white text-[#2A1D13] focus:border-[#8D672F] focus:outline-none placeholder-[#786A5B]/60 shadow-xs"
          />
        </div>
      </div>

      {/* Hall Specs Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
        <div className="bg-white rounded-2xl p-4 border border-[#E6D9C5]/80 shadow-[0_4px_20px_rgba(33,24,15,0.03)]">
          <span className="text-[11px] uppercase tracking-wider text-[#786A5B] font-medium block">Venue Capacity</span>
          <div className="font-serif text-2xl font-bold text-[#2A1D13] mt-1">100 – 800 Pax</div>
          <div className="text-[11px] text-[#786A5B] mt-0.5">Grand Ballroom</div>
        </div>
        <div className="bg-white rounded-2xl p-4 border border-[#E6D9C5]/80 shadow-[0_4px_20px_rgba(33,24,15,0.03)]">
          <span className="text-[11px] uppercase tracking-wider text-[#786A5B] font-medium block">Banquet Area</span>
          <div className="font-serif text-2xl font-bold text-[#2A1D13] mt-1">6,500 Sq Ft</div>
          <div className="text-[11px] text-[#786A5B] mt-0.5">Pillar-Free Span</div>
        </div>
        <div className="bg-white rounded-2xl p-4 border border-[#E6D9C5]/80 shadow-[0_4px_20px_rgba(33,24,15,0.03)]">
          <span className="text-[11px] uppercase tracking-wider text-[#786A5B] font-medium block">Stage & AV</span>
          <div className="font-serif text-2xl font-bold text-[#2A1D13] mt-1">40 x 20 Ft</div>
          <div className="text-[11px] text-[#786A5B] mt-0.5">4K Projector & Audio</div>
        </div>
        <div className="bg-white rounded-2xl p-4 border border-[#E6D9C5]/80 shadow-[0_4px_20px_rgba(33,24,15,0.03)]">
          <span className="text-[11px] uppercase tracking-wider text-[#786A5B] font-medium block">Power & Parking</span>
          <div className="font-serif text-2xl font-bold text-[#2A1D13] mt-1">100% DG</div>
          <div className="text-[11px] text-[#786A5B] mt-0.5">Valet & 50+ Cars</div>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div role="tablist" className="flex items-center gap-1.5 border-b border-[#E6D9C5] pb-2">
        <button
          role="tab"
          aria-selected={activeTab === 'builder'}
          onClick={() => setActiveTab('builder')}
          className={`px-3.5 py-1.5 rounded-xl text-xs font-medium transition-all cursor-pointer flex items-center gap-1.5 ${
            activeTab === 'builder'
              ? 'bg-[#2A1D13] text-[#EAD8B8] shadow-xs'
              : 'text-[#786A5B] hover:text-[#2A1D13] hover:bg-[#FAF8F5]'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5 text-[#8D672F]" />
          <span>Quote Builder</span>
        </button>

        <button
          role="tab"
          aria-selected={activeTab === 'quotes'}
          onClick={() => setActiveTab('quotes')}
          className={`px-3.5 py-1.5 rounded-xl text-xs font-medium transition-all cursor-pointer flex items-center gap-1.5 ${
            activeTab === 'quotes'
              ? 'bg-[#2A1D13] text-[#EAD8B8] shadow-xs'
              : 'text-[#786A5B] hover:text-[#2A1D13] hover:bg-[#FAF8F5]'
          }`}
        >
          <FileText className="w-3.5 h-3.5 text-[#8D672F]" />
          <span>Quotations ({quotes.length})</span>
        </button>

        <button
          role="tab"
          aria-selected={activeTab === 'enquiries'}
          onClick={() => setActiveTab('enquiries')}
          className={`px-3.5 py-1.5 rounded-xl text-xs font-medium transition-all cursor-pointer flex items-center gap-1.5 ${
            activeTab === 'enquiries'
              ? 'bg-[#2A1D13] text-[#EAD8B8] shadow-xs'
              : 'text-[#786A5B] hover:text-[#2A1D13] hover:bg-[#FAF8F5]'
          }`}
        >
          <Mail className="w-3.5 h-3.5 text-[#8D672F]" />
          <span>Enquiries ({enquiries.length})</span>
        </button>
      </div>

      {/* TAB 1: INTERACTIVE BANQUET QUOTATION BUILDER */}
      {activeTab === 'builder' && (
        <form onSubmit={handleGenerateQuote} className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          <div className="lg:col-span-2 space-y-6">
            {/* 1. Client & Event Basic Information */}
            <div className="bg-white rounded-2xl border border-[#D8AD56]/30 p-6 shadow-sm space-y-4">
              <div className="flex items-center gap-2 border-b border-[#EFE3D6] pb-3">
                <span className="w-6 h-6 rounded-full bg-[#382216] text-[#D8AD56] flex items-center justify-center text-xs font-bold">1</span>
                <h3 className="font-serif font-bold text-base text-[#241912]">Client & Event Schedule</h3>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[11px] font-bold text-[#786B61] uppercase mb-1">Client Full Name *</label>
                  <input
                    type="text"
                    required
                    value={clientName}
                    onChange={(e) => setClientName(e.target.value)}
                    placeholder="e.g. Dr. K. Venkata Reddy"
                    className="w-full text-xs p-2.5 rounded-lg border border-[#EFE3D6] focus:border-[#D8AD56] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-[#786B61] uppercase mb-1">Phone Number (WhatsApp) *</label>
                  <input
                    type="text"
                    required
                    value={clientPhone}
                    onChange={(e) => setClientPhone(e.target.value)}
                    placeholder="+91 98480 12345"
                    className="w-full text-xs p-2.5 rounded-lg border border-[#EFE3D6] font-mono focus:border-[#D8AD56] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-[#786B61] uppercase mb-1">Email (For Proposal PDF)</label>
                  <input
                    type="email"
                    value={clientEmail}
                    onChange={(e) => setClientEmail(e.target.value)}
                    placeholder="client@gmail.com"
                    className="w-full text-xs p-2.5 rounded-lg border border-[#EFE3D6] focus:border-[#D8AD56] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-[#786B61] uppercase mb-1">Event Occasion Name *</label>
                  <input
                    type="text"
                    required
                    value={eventName}
                    onChange={(e) => setEventName(e.target.value)}
                    placeholder="e.g. Marriage Reception, Sangeet, Annual Conference"
                    className="w-full text-xs p-2.5 rounded-lg border border-[#EFE3D6] focus:border-[#D8AD56] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-[#786B61] uppercase mb-1">Event Date *</label>
                  <input
                    type="date"
                    required
                    value={eventDate}
                    onChange={(e) => setEventDate(e.target.value)}
                    className="w-full text-xs p-2.5 rounded-lg border border-[#EFE3D6] font-bold focus:border-[#D8AD56] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-[#786B61] uppercase mb-1">Expected Guest Count (Pax) *</label>
                  <input
                    type="number"
                    min="20"
                    max="800"
                    required
                    value={guestCount}
                    onChange={(e) => setGuestCount(Number(e.target.value))}
                    className="w-full text-xs p-2.5 rounded-lg border border-[#EFE3D6] font-bold text-[#241912] focus:border-[#D8AD56] focus:outline-none"
                  />
                </div>
              </div>
            </div>

            {/* 2. Hall Rental Charge */}
            <div className="bg-white rounded-2xl border border-[#D8AD56]/30 p-6 shadow-sm space-y-4">
              <div className="flex items-center justify-between border-b border-[#EFE3D6] pb-3">
                <div className="flex items-center gap-2">
                  <span className="w-6 h-6 rounded-full bg-[#382216] text-[#D8AD56] flex items-center justify-center text-xs font-bold">2</span>
                  <h3 className="font-serif font-bold text-base text-[#241912]">Hall Rental Pricing</h3>
                </div>
                <span className="text-[11px] text-[#786B61]">Enter agreed hall rental charge</span>
              </div>

              <div className="max-w-sm">
                <label className="block text-[11px] font-bold text-[#786B61] uppercase mb-1">
                  Convention Hall Rental Charge (₹) *
                </label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  required
                  value={hallRental}
                  onChange={(e) => setHallRental(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full text-sm p-2.5 rounded-lg border border-[#EFE3D6] font-mono font-bold text-[#241912] focus:border-[#D8AD56] focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Right Column: Live Quotation Summary Box */}
          <div className="space-y-6">
            <div className="bg-[#2D1B13] text-white rounded-2xl p-6 border border-[#D8AD56]/40 shadow-xl space-y-4 sticky top-6">
              <div className="border-b border-[#D8AD56]/30 pb-3">
                <span className="text-[10px] uppercase tracking-wider text-[#D8AD56] font-bold">
                  LIVE QUOTATION CALCULATION
                </span>
                <h3 className="font-serif text-lg font-bold mt-0.5 text-white">Event Cost Breakdown</h3>
              </div>

              {/* Itemized summary */}
              <div className="space-y-2.5 text-xs">
                <div className="flex justify-between items-center text-gray-300">
                  <span>Hall Rental Charge:</span>
                  <span className="font-mono font-bold text-white">₹ {subtotal.toLocaleString('en-IN')}</span>
                </div>

                {/* Subtotal */}
                <div className="flex justify-between items-center pt-3 border-t border-[#D8AD56]/20 font-bold text-sm text-[#D8AD56]">
                  <span>Subtotal Amount:</span>
                  <span className="font-mono">₹ {subtotal.toLocaleString('en-IN')}</span>
                </div>

                {/* GST 5% */}
                <div className="flex justify-between items-center text-xs text-gray-300">
                  <span>5% Banquet GST:</span>
                  <span className="font-mono text-white">+ ₹ {gstAmount.toLocaleString('en-IN')}</span>
                </div>

                {/* Grand Total */}
                <div className="pt-3 border-t border-[#D8AD56]/40 flex justify-between items-baseline">
                  <div>
                    <span className="text-[10px] uppercase font-bold tracking-wider text-[#D8AD56]">Total Payable</span>
                    <div className="text-[10px] text-gray-400">All Taxes & GST Included</div>
                  </div>
                  <div className="font-serif text-2xl font-bold text-white">
                    ₹ {grandTotal.toLocaleString('en-IN')}
                  </div>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="pt-2 space-y-2">
                <button
                  type="submit"
                  disabled={isSubmittingQuote}
                  className="w-full py-3 rounded-xl bg-[#D8AD56] hover:bg-[#C99E44] text-[#241912] font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-all shadow-md cursor-pointer disabled:opacity-50"
                >
                  <FileText className="w-4 h-4" />
                  <span>{isSubmittingQuote ? 'Saving Quote...' : 'Generate Official Quote'}</span>
                </button>
              </div>
            </div>
          </div>
        </form>
      )}

      {/* TAB 2: GENERATED QUOTATIONS HISTORY */}
      {activeTab === 'quotes' && (
        <div className="bg-white rounded-2xl border border-[#D8AD56]/30 shadow-luxury overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#FAF7F2] text-[#786B61] uppercase tracking-wider text-[10px] border-b border-[#EFE3D6]">
                <tr>
                  <th className="py-3.5 px-4 font-semibold">Quote Number</th>
                  <th className="py-3.5 px-4 font-semibold">Client Name & Phone</th>
                  <th className="py-3.5 px-4 font-semibold">Event & Date</th>
                  <th className="py-3.5 px-4 font-semibold">Expected Pax</th>
                  <th className="py-3.5 px-4 font-semibold">Grand Total (Inc 5% GST)</th>
                  <th className="py-3.5 px-4 font-semibold">Status</th>
                  <th className="py-3.5 px-4 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFE3D6] text-[#241912]">
                {filteredQuotes.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-[#786B61]">
                      No quotation records found.
                    </td>
                  </tr>
                ) : (
                  filteredQuotes.map((q) => (
                    <tr key={q.id} className="hover:bg-[#FAF7F2]/60 transition-colors">
                      <td className="py-3.5 px-4 font-mono font-bold text-[#382216]">
                        {q.quote_number}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-bold text-[#241912]">{q.client_name}</div>
                        <div className="font-mono text-[10px] text-[#786B61]">{q.client_phone}</div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-[#241912]">{q.event_name}</div>
                        <div className="text-[10px] text-[#786B61] flex items-center gap-1">
                          <Calendar className="w-3 h-3 text-[#D8AD56]" />
                          <span>{q.event_date}</span>
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        <span className="font-bold text-xs">{q.guest_count} Pax</span>
                      </td>
                      <td className="py-3.5 px-4 font-bold text-sm text-[#43001F]">
                        ₹ {q.total_amount.toLocaleString('en-IN')}
                      </td>
                      <td className="py-3.5 px-4">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border uppercase ${getStatusBadge(q.status)}`}>
                          {q.status}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            onClick={() => setViewingQuoteForPrint(q)}
                            className="px-2.5 py-1 rounded-lg bg-stone-100 hover:bg-stone-200 text-[#382216] text-[11px] font-bold border border-stone-200 flex items-center gap-1 cursor-pointer"
                            title="View / Print Proposal"
                          >
                            <Printer className="w-3 h-3 text-[#D8AD56]" />
                            <span>Proposal</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: INCOMING ENQUIRIES */}
      {activeTab === 'enquiries' && (
        <div className="bg-white rounded-2xl border border-[#D8AD56]/30 shadow-luxury overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#FAF7F2] text-[#786B61] uppercase tracking-wider text-[10px] border-b border-[#EFE3D6]">
                <tr>
                  <th className="py-3.5 px-4 font-semibold">Reference</th>
                  <th className="py-3.5 px-4 font-semibold">Client Name</th>
                  <th className="py-3.5 px-4 font-semibold">Contact</th>
                  <th className="py-3.5 px-4 font-semibold">Event Type & Date</th>
                  <th className="py-3.5 px-4 font-semibold">Expected Pax</th>
                  <th className="py-3.5 px-4 font-semibold">Quoted & Advance</th>
                  <th className="py-3.5 px-4 font-semibold">Status</th>
                  <th className="py-3.5 px-4 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFE3D6] text-[#241912]">
                {filteredEnquiries.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-[#786B61]">
                      No enquiry records found.
                    </td>
                  </tr>
                ) : (
                  filteredEnquiries.map((e) => (
                    <tr key={e.id} className="hover:bg-[#FAF7F2]/60 transition-colors">
                      <td className="py-3.5 px-4 font-mono font-bold text-[#382216]">{e.enquiry_reference}</td>
                      <td className="py-3.5 px-4 font-bold text-[#241912]">{e.name}</td>
                      <td className="py-3.5 px-4">
                        <div className="font-mono">{e.phone}</div>
                        {e.email && <div className="text-[10px] text-[#786B61]">{e.email}</div>}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-[#241912]">{e.event_type}</div>
                        <div className="text-[10px] text-[#786B61]">{e.event_date}</div>
                      </td>
                      <td className="py-3.5 px-4 font-bold text-xs">{e.expected_guests} Pax</td>
                      <td className="py-3.5 px-4">
                        {e.quoted_amount ? (
                          <div>
                            <span className="font-bold text-xs text-[#241912]">₹ {e.quoted_amount.toLocaleString('en-IN')}</span>
                            {e.advance_amount ? (
                              <div className="text-[10px] text-emerald-700">Adv: ₹{e.advance_amount.toLocaleString('en-IN')}</div>
                            ) : null}
                          </div>
                        ) : (
                          <span className="text-gray-400 italic">Not Quoted</span>
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border uppercase ${getStatusBadge(e.status)}`}>
                          {e.status.replace(/_/g, ' ')}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            onClick={() => handleBuildQuoteFromEnquiry(e)}
                            className="px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 text-[11px] font-bold border border-amber-200 flex items-center gap-1 cursor-pointer"
                            title="Generate Quote for Enquiry"
                          >
                            <Sparkles className="w-3 h-3 text-[#D8AD56]" />
                            <span>Build Quote</span>
                          </button>

                          <button
                            onClick={() => {
                              setSelectedEnquiry(e);
                              setEnqStatus(e.status);
                              setEnqQuotedAmount(e.quoted_amount || 45000);
                              setEnqAdvanceAmount(e.advance_amount || 15000);
                              setEnqAdminNotes(e.admin_notes || '');
                            }}
                            className="px-2 py-1 rounded-lg bg-stone-100 hover:bg-stone-200 text-[#382216] text-[11px] font-bold border border-stone-200 cursor-pointer"
                          >
                            Manage
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* MODAL: PRINTABLE BANQUET QUOTATION PROPOSAL VIEW */}
      {viewingQuoteForPrint && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl border border-[#D8AD56]/50 max-w-3xl w-full shadow-2xl p-8 space-y-6 my-8 text-[#241912] print:p-0 print:border-none">
            {/* Header / Actions Bar */}
            <div className="flex items-center justify-between border-b border-[#EFE3D6] pb-4 print:hidden">
              <div className="flex items-center gap-2">
                <Printer className="w-5 h-5 text-[#D8AD56]" />
                <h3 className="font-serif text-lg font-bold">Banquet Quotation Proposal Preview</h3>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-4 py-2 rounded-xl bg-[#43001F] hover:bg-[#2E0015] text-white text-xs font-bold flex items-center gap-1.5 shadow-sm cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print / Save as PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewingQuoteForPrint(null)}
                  className="text-gray-400 hover:text-gray-600 p-1 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* PRINTABLE LETTERHEAD AREA */}
            <div className="border border-[#EFE3D6] rounded-2xl p-8 space-y-6 bg-gradient-to-b from-[#FAF7F2]/50 to-white">
              {/* Hotel Header */}
              <div className="flex items-start justify-between border-b-2 border-[#D8AD56] pb-6">
                <div>
                  <div className="text-[10px] tracking-widest uppercase font-bold text-[#D8AD56]">
                    LUXURY HOSPITALITY & CONVENTIONS
                  </div>
                  <h1 className="font-serif text-3xl font-extrabold text-[#43001F] tracking-tight">
                    Sri Tayi Grand
                  </h1>
                  <p className="text-xs text-[#786B61] mt-1 max-w-sm">
                    Near Sri Khadri Lakshmi Narasimha Swamy Temple, Bypass Road, Kadiri, Andhra Pradesh - 515591
                  </p>
                  <p className="text-[11px] text-[#786B61] mt-0.5">
                    Phone: 084942 23379 / +91 94408 12345 · reservations@sritayigrand.com
                  </p>
                </div>
                <div className="text-right">
                  <span className="px-3 py-1 rounded-full text-xs font-bold bg-[#FAF7F2] border border-[#D8AD56] text-[#382216]">
                    OFFICIAL QUOTATION
                  </span>
                  <div className="font-mono font-bold text-sm text-[#43001F] mt-2">
                    {viewingQuoteForPrint.quote_number}
                  </div>
                  <div className="text-xs text-[#786B61] mt-0.5">
                    Date: {new Date(viewingQuoteForPrint.created_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
                  </div>
                  <div className="text-xs text-amber-800 font-medium">
                    Valid Until: {viewingQuoteForPrint.valid_until}
                  </div>
                </div>
              </div>

              {/* Client & Event Details */}
              <div className="grid grid-cols-2 gap-6 bg-[#FAF7F2] rounded-xl p-4 border border-[#EFE3D6] text-xs">
                <div>
                  <span className="text-[10px] uppercase font-bold text-[#786B61] tracking-wider block">Quotation Prepared For</span>
                  <div className="font-serif font-bold text-base text-[#241912] mt-0.5">
                    {viewingQuoteForPrint.client_name}
                  </div>
                  <div className="font-mono text-[#382216] mt-0.5">{viewingQuoteForPrint.client_phone}</div>
                  {viewingQuoteForPrint.client_email && (
                    <div className="text-[#786B61]">{viewingQuoteForPrint.client_email}</div>
                  )}
                </div>

                <div>
                  <span className="text-[10px] uppercase font-bold text-[#786B61] tracking-wider block">Event Schedule</span>
                  <div className="font-serif font-bold text-base text-[#43001F] mt-0.5">
                    {viewingQuoteForPrint.event_name}
                  </div>
                  <div className="text-[#382216] font-semibold mt-0.5">
                    Event Date: {viewingQuoteForPrint.event_date}
                  </div>
                  <div className="text-[#786B61]">
                    Expected Guests: <span className="font-bold text-[#241912]">{viewingQuoteForPrint.guest_count} Pax</span>
                  </div>
                </div>
              </div>

              {/* Itemized Cost Breakdown Table */}
              <div>
                <h4 className="font-serif font-bold text-sm text-[#241912] mb-2">Itemized Convention Hall Breakdown</h4>
                <table className="w-full text-xs border border-[#EFE3D6] rounded-lg overflow-hidden">
                  <thead className="bg-[#FAF7F2] text-[#786B61] uppercase text-[10px] border-b border-[#EFE3D6]">
                    <tr>
                      <th className="py-2.5 px-3 text-left">Description</th>
                      <th className="py-2.5 px-3 text-center">Unit / Pax</th>
                      <th className="py-2.5 px-3 text-right">Rate (₹)</th>
                      <th className="py-2.5 px-3 text-right">Amount (₹)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFE3D6]">
                    <tr>
                      <td className="py-2.5 px-3 font-semibold">
                        Convention Hall Rental
                      </td>
                      <td className="py-2.5 px-3 text-center">1 Session</td>
                      <td className="py-2.5 px-3 text-right">₹ {viewingQuoteForPrint.hall_rental_charge.toLocaleString('en-IN')}</td>
                      <td className="py-2.5 px-3 text-right font-bold">₹ {viewingQuoteForPrint.hall_rental_charge.toLocaleString('en-IN')}</td>
                    </tr>
                    {viewingQuoteForPrint.catering_rate_per_plate > 0 && (
                      <tr>
                        <td className="py-2.5 px-3">
                          <strong className="block">Catering: {viewingQuoteForPrint.catering_package.replace(/_/g, ' ').toUpperCase()}</strong>
                          <span className="text-[10px] text-[#786B61]">Banquet Dining Package</span>
                        </td>
                        <td className="py-2.5 px-3 text-center">{viewingQuoteForPrint.guest_count} Plates</td>
                        <td className="py-2.5 px-3 text-right">₹ {viewingQuoteForPrint.catering_rate_per_plate}</td>
                        <td className="py-2.5 px-3 text-right font-bold">
                          ₹ {(viewingQuoteForPrint.guest_count * viewingQuoteForPrint.catering_rate_per_plate).toLocaleString('en-IN')}
                        </td>
                      </tr>
                    )}
                    {viewingQuoteForPrint.av_sound_lighting > 0 && (
                      <tr>
                        <td className="py-2.5 px-3 font-semibold">Audio-Visual, LED Screen & Stage Acoustics</td>
                        <td className="py-2.5 px-3 text-center">Package</td>
                        <td className="py-2.5 px-3 text-right">₹ {viewingQuoteForPrint.av_sound_lighting.toLocaleString('en-IN')}</td>
                        <td className="py-2.5 px-3 text-right font-bold">₹ {viewingQuoteForPrint.av_sound_lighting.toLocaleString('en-IN')}</td>
                      </tr>
                    )}
                    {viewingQuoteForPrint.stage_decoration > 0 && (
                      <tr>
                        <td className="py-2.5 px-3 font-semibold">Stage Floral Decoration & Backdrop Styling</td>
                        <td className="py-2.5 px-3 text-center">Full Stage</td>
                        <td className="py-2.5 px-3 text-right">₹ {viewingQuoteForPrint.stage_decoration.toLocaleString('en-IN')}</td>
                        <td className="py-2.5 px-3 text-right font-bold">₹ {viewingQuoteForPrint.stage_decoration.toLocaleString('en-IN')}</td>
                      </tr>
                    )}
                    {viewingQuoteForPrint.generator_diesel > 0 && (
                      <tr>
                        <td className="py-2.5 px-3 font-semibold">Continuous 125 kVA DG Power Backup</td>
                        <td className="py-2.5 px-3 text-center">Full Duration</td>
                        <td className="py-2.5 px-3 text-right">₹ {viewingQuoteForPrint.generator_diesel.toLocaleString('en-IN')}</td>
                        <td className="py-2.5 px-3 text-right font-bold">₹ {viewingQuoteForPrint.generator_diesel.toLocaleString('en-IN')}</td>
                      </tr>
                    )}
                  </tbody>
                  <tfoot className="bg-[#FAF7F2] font-semibold text-xs border-t border-[#EFE3D6]">
                    <tr>
                      <td colSpan={3} className="py-2 px-3 text-right">Subtotal:</td>
                      <td className="py-2 px-3 text-right font-mono font-bold">₹ {viewingQuoteForPrint.subtotal.toLocaleString('en-IN')}</td>
                    </tr>
                    <tr>
                      <td colSpan={3} className="py-2 px-3 text-right">Banquet GST (5%):</td>
                      <td className="py-2 px-3 text-right font-mono font-bold">₹ {viewingQuoteForPrint.gst_amount.toLocaleString('en-IN')}</td>
                    </tr>
                    <tr className="bg-[#43001F] text-white text-sm">
                      <td colSpan={3} className="py-2.5 px-3 text-right font-bold">Total Estimated Package:</td>
                      <td className="py-2.5 px-3 text-right font-serif font-bold text-base text-[#D8AD56]">
                        ₹ {viewingQuoteForPrint.total_amount.toLocaleString('en-IN')}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              {/* Terms & Conditions */}
              <div className="text-[10px] text-[#786B61] space-y-1 border-t border-[#EFE3D6] pt-3 leading-relaxed">
                <div className="font-bold text-[#241912] uppercase tracking-wider">Terms & Guidelines:</div>
                <p>1. 30% advance required upon confirmation to lock the convention date on hotel master calendar.</p>
                <p>2. Final head count must be finalized at least 48 hours prior to the event commencement.</p>
                <p>3. Music, sound levels, and DJ timing conform to local municipal police regulations (strictly 10:00 PM cutoff).</p>
                <p>4. Outside food or liquor strictly prohibited without valid state permits and management authorization.</p>
              </div>

              {/* Sign-off signatures */}
              <div className="pt-8 border-t border-[#EFE3D6] flex justify-between items-end text-xs">
                <div>
                  <div className="font-bold text-[#241912]">{viewingQuoteForPrint.created_by}</div>
                  <div className="text-[10px] text-[#786B61]">Event & Banquet Manager, Sri Tayi Grand</div>
                </div>
                <div className="text-right">
                  <div className="w-40 border-b border-gray-400 mb-1" />
                  <div className="text-[10px] text-[#786B61]">Client Acceptance Signature & Date</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: MANAGE INCOMING ENQUIRY */}
      {selectedEnquiry && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#D8AD56]/40 p-6 max-w-md w-full shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-[#EFE3D6] pb-3">
              <h3 className="font-serif text-lg font-bold text-[#241912]">
                Manage Enquiry: {selectedEnquiry.enquiry_reference}
              </h3>
              <button
                onClick={() => setSelectedEnquiry(null)}
                className="text-gray-400 hover:text-gray-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEnquiry} className="space-y-4">
              <div>
                <label className="block text-[11px] font-bold text-[#786B61] uppercase mb-1">Status</label>
                <LuxurySelect
                  size="md"
                  variant="admin"
                  value={enqStatus}
                  onChange={(val) => setEnqStatus(val as any)}
                  options={[
                    { value: 'new', label: 'New Enquiry' },
                    { value: 'contacted', label: 'Contacted' },
                    { value: 'quotation_sent', label: 'Quotation Sent' },
                    { value: 'confirmed', label: 'Confirmed / Booked' },
                    { value: 'lost', label: 'Lost / Cancelled' },
                  ]}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-[#786B61] uppercase mb-1">Quoted (₹)</label>
                  <input
                    type="number"
                    value={enqQuotedAmount}
                    onChange={(e) => setEnqQuotedAmount(Number(e.target.value))}
                    className="w-full text-xs p-2.5 rounded-lg border border-[#EFE3D6]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-[#786B61] uppercase mb-1">Advance (₹)</label>
                  <input
                    type="number"
                    value={enqAdvanceAmount}
                    onChange={(e) => setEnqAdvanceAmount(Number(e.target.value))}
                    className="w-full text-xs p-2.5 rounded-lg border border-[#EFE3D6]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-[#786B61] uppercase mb-1">Admin Notes</label>
                <textarea
                  rows={2}
                  value={enqAdminNotes}
                  onChange={(e) => setEnqAdminNotes(e.target.value)}
                  className="w-full text-xs p-2.5 rounded-lg border border-[#EFE3D6]"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-[#EFE3D6]">
                <button
                  type="button"
                  onClick={() => setSelectedEnquiry(null)}
                  className="px-4 py-2 rounded-lg border border-gray-300 text-xs font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-lg bg-[#43001F] hover:bg-[#2E0015] text-white text-xs font-bold cursor-pointer"
                >
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
