import type { Metadata, Viewport } from 'next';
import { LanguageProvider } from '@/components/providers/LanguageProvider';
import './globals.css';

export const metadata: Metadata = {
  title: 'Ayodhya Police — Leave Management Portal',
  description:
    'Official Leave Management System for Ayodhya Police (leave.ayodhyapolice.in). Design & Developed by Smart Cell Ayodhya.',
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'Ayodhya Leave',
  },
};

export const viewport: Viewport = {
  themeColor: '#0F2744',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-50 font-sans text-slate-900 antialiased">
        <LanguageProvider>{children}</LanguageProvider>
      </body>
    </html>
  );
}
