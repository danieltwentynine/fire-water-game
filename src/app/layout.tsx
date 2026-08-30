import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Fire & Water',
  description: 'A two-player co-op puzzle platformer, played from two different computers.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
