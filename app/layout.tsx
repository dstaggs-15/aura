import "./globals.css";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Aura",
  description: "Private Aura social app",
  openGraph: { title: "Aura · Members only", description: "Sign in to Aura to view this private link.", type: "website", images: [{url:"https://aura-one-pink.vercel.app/icon-192.png",width:192,height:192,alt:"Aura"}] },
  robots: { index: false, follow: false, nocache: true },
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Aura",
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <meta name="theme-color" content="#0d0d0d" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
        <meta name="apple-mobile-web-app-title" content="Aura" />
        <link rel="apple-touch-icon" href="/icon-192.png" />
        <link rel="manifest" href="/manifest.json" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
      </head>
      <body style={{ margin: 0, padding: 0, background: '#0d0d0d' }}>
        {children}
      </body>
    </html>
  );
}