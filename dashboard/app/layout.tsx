import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";

const geist = localFont({ src: "./geist-latin.woff2", weight: "100 900", variable: "--font-geist" });

export const metadata: Metadata = {
  title: "Firefly dashboard",
  description: "What each app on Firefly is using, and what needs attention.",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`dark ${geist.variable}`}>
      <body>{children}</body>
    </html>
  );
}
