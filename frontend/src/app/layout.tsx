import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import Script from "next/script";

const inter = Inter({ subsets: ["latin"] });

export const metadata: Metadata = {
  title: "ALISA — AI Live Learning Companion",
  description: "Real-time voice-based AI tutor powered by Gemini Live API",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="dark">
      <head>
        {/* KaTeX CSS for LaTeX rendering on whiteboard */}
        <link
          rel="stylesheet"
          href="https://cdnjs.cloudflare.com/ajax/libs/KaTeX/0.16.9/katex.min.css"
          crossOrigin="anonymous"
        />
      </head>
      <body className={`${inter.className} bg-slate-950 text-white antialiased`}>
        {children}

        {/* KaTeX JS (loaded after page render) */}
        <Script
          src="https://cdnjs.cloudflare.com/ajax/libs/KaTeX/0.16.9/katex.min.js"
          strategy="afterInteractive"
          crossOrigin="anonymous"
        />
      </body>
    </html>
  );
}