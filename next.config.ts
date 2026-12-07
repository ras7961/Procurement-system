import type { NextConfig } from "next";
import { buildSecurityHeaders } from "./src/infrastructure/configuration/securityHeaders";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // These packages must run as native Node.js dependencies on the server, not be bundled.
  // mongodb is only imported from src/infrastructure/database and src/repositories;
  // argon2 (a native addon) is only imported from src/services.
  serverExternalPackages: ["mongodb", "argon2"],
  // Stage 11: security headers on every response (see src/infrastructure/configuration/securityHeaders.ts).
  async headers() {
    return [{ source: "/:path*", headers: buildSecurityHeaders(process.env.NODE_ENV === "production") }];
  },
};

export default nextConfig;
