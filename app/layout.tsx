import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0b1020" };

export const metadata: Metadata = {
  title: "Feedback Platform",
  robots: { index: false, follow: false },
};

/**
 * Development only. When the server's clock and the browser's clock disagree, React's dev timing marks can come out
 * negative and the browser throws "Failed to execute 'measure' on 'Performance'" as a full-screen error. The timings are
 * only for dev tools, so swallowing that one error is harmless. This is not rendered in production.
 */
const DEV_MEASURE_GUARD = `(function(){var p=window.performance;if(!p||!p.measure)return;var m=p.measure.bind(p);p.measure=function(){try{return m.apply(p,arguments)}catch(e){}}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      {process.env.NODE_ENV !== "production" ? (
        <head>
          <script dangerouslySetInnerHTML={{ __html: DEV_MEASURE_GUARD }} />
        </head>
      ) : null}
      <body className={`${inter.variable} min-h-screen font-sans antialiased`}>{children}</body>
    </html>
  );
}
