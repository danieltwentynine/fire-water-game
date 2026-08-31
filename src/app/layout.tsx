import type { Metadata } from 'next';
import { Outfit, Nunito_Sans } from 'next/font/google';
import './globals.css';

// Design system §04: two fonts, no exceptions. Outfit 700-800 only for headings
// (the light weights "look like a bank"); Nunito Sans carries every body string.
const outfit = Outfit({ subsets: ['latin'], weight: ['400', '600', '700', '800'], variable: '--font-display' });
const nunito = Nunito_Sans({ subsets: ['latin'], weight: ['400', '600', '700'], style: ['normal', 'italic'], variable: '--font-body' });

export const metadata: Metadata = {
  title: 'Dani & Glei',
  description: 'A two-player cooperative puzzle-platformer for one couple, two cities, one internet connection.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${outfit.variable} ${nunito.variable}`}>
      <body>{children}</body>
    </html>
  );
}
