import Link from 'next/link';
import { EmblemPlaceholder } from '@/components/EmblemPlaceholder';

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4 text-center">
      <EmblemPlaceholder size="md" label="Ayodhya Police Emblem" />
      <h1 className="mt-5 text-xl font-semibold text-slate-900">Page Not Found</h1>
      <p className="mt-2 max-w-sm text-sm text-slate-500">
        The requested portal route does not exist. Return to your assigned workspace.
      </p>
      <Link
        href="/"
        className="mt-6 inline-flex items-center rounded-xl bg-[#0F2744] px-4 py-2 text-sm font-semibold text-white hover:bg-[#16365C]"
      >
        Return to Portal
      </Link>
    </div>
  );
}
