import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import "./globals.css";
import { Sidebar } from "@/components/Sidebar";
import { MotionProvider } from "@/components/MotionProvider";
import { AgeGate } from "@/components/social/AgeGate";
import { APPEARANCE_BOOT_SCRIPT } from "@/lib/palette";

export const metadata: Metadata = {
  title: "Zukan — Track Your Anime",
  description: "Track anime you've watched, rate them, and build your list.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable}`} suppressHydrationWarning>
      <head>
        {/* Applies the saved color scheme and light/dark mode before first paint. */}
        <script dangerouslySetInnerHTML={{ __html: APPEARANCE_BOOT_SCRIPT }} />
      </head>
      <body>
        <MotionProvider>
          <Sidebar />
          <main className="lg:pl-[228px] pt-14 lg:pt-0 min-h-screen relative">
            {children}
          </main>
          <AgeGate />
        </MotionProvider>
      </body>
    </html>
  );
}
