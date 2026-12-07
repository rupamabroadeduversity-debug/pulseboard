import { ImageResponse } from "next/og";
import { BRAND } from "@/lib/brand";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

/** Home-screen icon for iOS/Android ("Add to Home Screen"). */
export default function AppleIcon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: `linear-gradient(135deg, ${BRAND.colors.from}, ${BRAND.colors.to})`,
        }}
      >
        <svg width="132" height="132" viewBox="0 0 32 32">
          <path
            d="M5.5 17.5h4.5l2.75-6.5 4 12 3-8.5H23"
            fill="none"
            stroke="#fff"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="25.5" cy="14.5" r="2.4" fill="#fff" />
        </svg>
      </div>
    ),
    size,
  );
}
