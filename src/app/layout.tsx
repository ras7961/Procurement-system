import type { Metadata } from "next";
import "./globals.css";
import type { ReactNode } from "react";
import { AppHeader } from "@/presentation/shell/AppHeader";
import { AssistantSidebar } from "@/presentation/assistant/AssistantSidebar";

export const metadata: Metadata = {
  title: "Procurement System",
  description:
    "AI-Assisted Broker-Centric Procurement Evaluation and Contract Administration System for Public Organizations",
};

// The demo banner depends on the server environment at request time, so this layout is never prerendered.
export const dynamic = "force-dynamic";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        {process.env.PROCUREMENT_DEMO_MODE === "1" && (
          <div className="demo-banner" role="note">
            DEMO MODE: synthetic test data in an isolated demo database. Not for real procurement.
          </div>
        )}
        <AppHeader />
        {children}
        <AssistantSidebar />
      </body>
    </html>
  );
}
