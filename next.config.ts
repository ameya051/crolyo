import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  allowedDevOrigins: ["cerebrally-revengeless-dell.ngrok-free.dev"],
  // The widget scripts load on every page view of every customer site. Public
  // files default to max-age=0, which makes browsers revalidate on each load;
  // 5 minutes cuts that while bounding how long a deploy takes to reach them.
  async headers() {
    return [
      {
        source: "/:file(widget\\.js|widget-chat\\.js)",
        headers: [{ key: "Cache-Control", value: "public, max-age=300" }],
      },
    ];
  },
  logging: {
    fetches: { fullUrl: true },
    serverFunctions: false,
    incomingRequests: {
      ignore: [/\/api\/auth\/callback/, /\/api\/slack\/oauth_redirect/],
    },
  },
};

export default nextConfig;
