import type { Metadata, Viewport } from 'next';
import { Inter, JetBrains_Mono } from 'next/font/google';
import type { ReactNode } from 'react';
import { StudioProvider } from '@/lib/store';
import { STORAGE_KEY } from '@/lib/store/persist';
import './globals.css';

const sans = Inter({ subsets: ['latin'], variable: '--font-sans', display: 'swap' });
const mono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-mono', display: 'swap' });

export const metadata: Metadata = {
  title: 'LogicLift — Understand legacy codebases. Migrate with verified parity.',
  description:
    'LogicLift analyzes legacy PHP, jQuery and Python 2 code, maps dependencies and risks, migrates it to a modern typed stack and verifies identical behavior. Runs entirely in the browser.',
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#09090b' },
  ],
};

// Applies the stored theme before first paint, so a dark-mode user never sees a white flash.
const themeScript = `try{var s=JSON.parse(localStorage.getItem(${JSON.stringify(STORAGE_KEY)})||'{}');if(s&&s.theme==='dark')document.documentElement.classList.add('dark')}catch(e){}`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`} data-scroll-behavior="smooth" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="font-sans">
        <StudioProvider>{children}</StudioProvider>
      </body>
    </html>
  );
}
