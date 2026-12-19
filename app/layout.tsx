import type { Metadata, Viewport } from 'next';
import { LanguageProvider } from '@/components/providers/LanguageProvider';
import { LaunchSplash } from '@/components/layout/LaunchSplash';
import { PwaInstallPrompt } from '@/components/PwaInstallPrompt';
import {
  APP_DESCRIPTION,
  APP_FULL_TITLE,
  APP_SHORT_NAME,
  APP_THEME_COLOR,
} from '@/lib/branding';
import './globals.css';

export const metadata: Metadata = {
  title: {
    default: APP_FULL_TITLE,
    template: `%s · ${APP_SHORT_NAME}`,
  },
  description: APP_DESCRIPTION,
  applicationName: APP_SHORT_NAME,
  manifest: '/manifest.webmanifest',
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: '16x16 32x32 48x48' },
      { url: '/icon-32.png', sizes: '32x32', type: 'image/png' },
      { url: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    shortcut: '/favicon.ico',
    apple: [{ url: '/apple-icon-180.png', sizes: '180x180', type: 'image/png' }],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: APP_SHORT_NAME,
  },
};

export const viewport: Viewport = {
  themeColor: APP_THEME_COLOR,
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

const PRE_HYDRATION_INIT_SCRIPT = `(function(){try{if(sessionStorage.getItem('smart_police_splash_done')==='1'){document.documentElement.dataset.splash='skip';}else{sessionStorage.setItem('smart_police_splash_done','1');}}catch(e){}window.addEventListener('beforeinstallprompt',function(e){e.preventDefault();window.__ayodhyaInstallPrompt=e;});})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning className="max-w-full overflow-x-clip">
      <head>
        <script dangerouslySetInnerHTML={{ __html: PRE_HYDRATION_INIT_SCRIPT }} />
      </head>
      <body className="min-h-screen max-w-full overflow-x-clip bg-slate-50 font-sans text-slate-900 antialiased">
        <LanguageProvider>
          <LaunchSplash />
          {children}
          <PwaInstallPrompt />
        </LanguageProvider>
      </body>
    </html>
  );
}
