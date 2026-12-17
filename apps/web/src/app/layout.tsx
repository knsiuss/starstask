import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import { headers } from "next/headers";
import type { ReactNode } from "react";

import { InstallPrompt } from "@/components/pwa/install-prompt";
import { ServiceWorkerRegistration } from "@/components/pwa/service-worker-registration";
import { PostHogProvider } from "@/components/analytics/posthog-provider";
import { THEME_BOOT_SCRIPT } from "@/lib/theme";
import { ToastProvider } from "@/components/ui/toast";
import { getSessionUser } from "@/lib/auth/session";
import { getSiteUrl } from "@/lib/env/public";

import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-inter",
});

const siteUrl = getSiteUrl();
const siteName = "StarsTask";
const description =
  "Browse university assignments by course, semester, deadline, and tag. Sign in with Google to contribute your own.";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: "StarsTask — Find and share university assignments",
    template: `%s | ${siteName}`,
  },
  description,
  applicationName: siteName,
  keywords: ["assignments", "university", "courses", "students", "deadlines"],
  openGraph: {
    type: "website",
    siteName,
    title: "StarsTask — Find and share university assignments",
    description,
    url: "/",
  },
  twitter: {
    card: "summary",
    title: "StarsTask — Find and share university assignments",
    description,
  },
  robots: {
    index: true,
    follow: true,
  },
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [
      {
        url: "/icons/apple-touch-icon.png",
        sizes: "180x180",
        type: "image/png",
      },
    ],
  },
  appleWebApp: {
    capable: true,
    title: siteName,
    statusBarStyle: "default",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fafaf8" },
    { media: "(prefers-color-scheme: dark)", color: "#0e1116" },
  ],
};

export default async function RootLayout({
  children,
}: {
  children: ReactNode;
}) {
  const headerList = await headers();
  const session = await getSessionUser();
  const cspHeader = headerList.get("content-security-policy");
  const nonce =
    headerList.get("x-nonce") ||
    cspHeader?.match(/nonce-([A-Za-z0-9+/=_-]+)/)?.[1] ||
    undefined;

  return (
    <html
      lang="en"
      suppressHydrationWarning
    >
      <head>
        <script
          nonce={nonce}
          dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }}
        />
      </head>
      <body className={`${inter.variable} min-h-dvh antialiased`}>
        <a
          href="#main-content"
          className="bg-accent text-accent-foreground sr-only rounded-md px-4 py-2 text-sm font-medium focus:not-sr-only focus:absolute focus:top-4 focus:left-4 focus:z-50"
        >
          Skip to content
        </a>
        <PostHogProvider>
          <ToastProvider>
            {children}
            <InstallPrompt />
            <ServiceWorkerRegistration userId={session?.user.id ?? null} />
          </ToastProvider>
        </PostHogProvider>
      </body>
    </html>
  );
}
