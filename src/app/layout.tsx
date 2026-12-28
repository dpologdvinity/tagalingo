/**
 * Root layout: fonts, metadata, page background, the learner's colour theme and the service worker.
 * The theme is rendered into <html data-theme> on the server (see `server/theme`), so a dark page never
 * flashes light first. Signed-out visitors follow their device.
 */
import type { Metadata, Viewport } from "next";
import { Atkinson_Hyperlegible, Lilita_One } from "next/font/google";
import { ServiceWorkerRegister } from "@/components/service-worker-register";
import { THEME_COLORS, themeAttribute } from "@/lib/theme";
import { getThemePreference } from "@/server/theme";
import "./globals.css";

const lilita = Lilita_One({ weight: "400", subsets: ["latin"], variable: "--font-lilita" });
const atkinson = Atkinson_Hyperlegible({ weight: ["400", "700"], subsets: ["latin"], variable: "--font-atkinson" });

export const metadata: Metadata = {
  title: { default: "Tagalingo — learn Tagalog in five minutes a day", template: "%s | Tagalingo" },
  description:
    "Short, playful Tagalog lessons for English speakers. Keep a streak, earn XP and climb the weekly Barkada League.",
  icons: { icon: "/icon.svg", apple: "/apple-touch-icon.png" },
  // iOS home-screen install: standalone, with the app's own name.
  appleWebApp: { capable: true, title: "Tagalingo", statusBarStyle: "default" },
};

/** The browser's address-bar colour follows the page: the chosen theme, or the device's when none is chosen. */
export async function generateViewport(): Promise<Viewport> {
  const theme = await getThemePreference();
  const base = { width: "device-width", initialScale: 1 } as const;
  if (theme === "system")
    return {
      ...base,
      themeColor: [
        { media: "(prefers-color-scheme: light)", color: THEME_COLORS.light },
        { media: "(prefers-color-scheme: dark)", color: THEME_COLORS.dark },
      ],
    };
  return { ...base, themeColor: THEME_COLORS[theme] };
}

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const theme = await getThemePreference();
  return (
    <html
      lang="en"
      data-theme={themeAttribute(theme)}
      className={`${lilita.variable} ${atkinson.variable} h-full antialiased`}
    >
      <body className="min-h-full">
        {children}
        <ServiceWorkerRegister />
      </body>
    </html>
  );
}
