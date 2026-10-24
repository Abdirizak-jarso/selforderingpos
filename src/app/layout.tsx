import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { Cormorant_Garamond } from "next/font/google";
import "./globals.css";
import { PwaRegister } from "@/components/PwaRegister";

const sans = localFont({
  src: "./fonts/GeistVF.woff",
  variable: "--font-sans",
  weight: "100 900",
});

// The serif is the guest view's display face (headings, item names, the wordmark); body text and numbers are Geist.
const serif = Cormorant_Garamond({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  style: ["normal", "italic"],
  variable: "--font-serif",
});

export const metadata: Metadata = {
  title: "Riverside Coffee",
  description: "Order boba and coffee from your table at Riverside Coffee",
  applicationName: "Riverside Coffee",
  // installed on an iPhone/iPad home screen: its own icon and name, opens full-screen
  appleWebApp: { capable: true, title: "Riverside Coffee", statusBarStyle: "default" },
  icons: { apple: "/icons/apple-touch-icon.png" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0022C2",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className={`${sans.variable} ${serif.variable}`}>
        {children}
        <PwaRegister />
      </body>
    </html>
  );
}
