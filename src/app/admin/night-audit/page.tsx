import { redirect } from 'next/navigation';

export default function AdminNightAuditAliasPage() {
  redirect('/admin/daily-closing?tab=automated-dispatch');
}
