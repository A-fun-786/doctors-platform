import type { Metadata, Viewport } from "next";
import { Instrument_Sans, Red_Hat_Display, Red_Hat_Mono } from "next/font/google";
import "./globals.css";
import { BRAND_CONFIG } from "@/config/brand.config";
import { SITE_URL } from "@/lib/seo";

const instrumentSans = Instrument_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-instrument-sans",
  display: "swap",
});

const redHatDisplay = Red_Hat_Display({
  subsets: ["latin"],
  weight: ["600", "700"],
  variable: "--font-red-hat-display",
  display: "swap",
});

const redHatMono = Red_Hat_Mono({
  subsets: ["latin"],
  weight: ["500", "600"],
  variable: "--font-red-hat-mono",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: BRAND_CONFIG.formatMetaTitle(),
  description: BRAND_CONFIG.description,
  applicationName: BRAND_CONFIG.name,
  keywords: [
    BRAND_CONFIG.name,
    "clinic management software",
    "doctor appointment booking",
    "digital clinic platform",
    "patient portal",
    "practice management",
  ],
  alternates: {
    canonical: "/",
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
      "max-video-preview": -1,
    },
  },
  openGraph: {
    type: "website",
    url: SITE_URL,
    siteName: BRAND_CONFIG.name,
    title: BRAND_CONFIG.formatMetaTitle(),
    description: BRAND_CONFIG.description,
    images: [
      {
        url: BRAND_CONFIG.assets.logo,
        alt: `${BRAND_CONFIG.name} — ${BRAND_CONFIG.tagline}`,
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: BRAND_CONFIG.formatMetaTitle(),
    description: BRAND_CONFIG.description,
    images: [BRAND_CONFIG.assets.logo],
  },
  icons: BRAND_CONFIG.getMetadataIcons(),
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${instrumentSans.variable} ${redHatDisplay.variable} ${redHatMono.variable}`}
    >
      <body className="font-sans antialiased text-slate-900 bg-white">{children}</body>
    </html>
  );
}
