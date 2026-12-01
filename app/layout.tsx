import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'YOU&ME — Private moments',
  description: 'A private, two-person space for messages that do not stay forever.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
