import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { SpeedInsights } from '@vercel/speed-insights/next';
import './globals.css';

const title = 'Wonk Football League — 2026 Playoff Machine';
const description = 'Pick the games, see the standings, find your path to the playoffs and check the odds.';

export const metadata: Metadata = {
  title,
  description,
  robots: { index: false, follow: false },
  openGraph: { title, description, type: 'website' },
  twitter: { card: 'summary', title, description },
  appleWebApp: { capable: true, title: 'Wonk', statusBarStyle: 'black-translucent' },
};

export const viewport: Viewport = { themeColor: '#0e1219', colorScheme: 'dark' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        <SpeedInsights />
      </body>
    </html>
  );
}
