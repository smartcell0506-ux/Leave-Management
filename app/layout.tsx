import type { Metadata, Viewport } from 'next';
import { LanguageProvider } from '@/components/providers/LanguageProvider';
import { PwaInstallPrompt } from '@/components/PwaInstallPrompt';
import './globals.css';

export const metadata: Metadata = {
  title: 'Ayodhya Police — Leave Management Portal',
  description:
    'Official Leave Management System for Ayodhya Police (leave.ayodhyapolice.in). Design & Developed by Smart Cell Ayodhya.',
  manifest: '/manifest.webmanifest',
  icons: {
    icon: [
      { url: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: '/ayodhya-police-logo.png',
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'Ayodhya Leave',
  },
};

export const viewport: Viewport = {
  themeColor: '#0F1E3D',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="max-w-full overflow-x-hidden">
      <body className="min-h-screen max-w-full overflow-x-hidden bg-slate-50 font-sans text-slate-900 antialiased">
        <LanguageProvider>
          {children}
          <PwaInstallPrompt />
        </LanguageProvider>
      </body>
    </html>
  );
}
