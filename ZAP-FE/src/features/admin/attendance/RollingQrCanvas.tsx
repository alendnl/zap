"use client";

import React, { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/cn";

export interface RollingQrCanvasProps {
  value: string;
  size?: number;
  className?: string;
}

export const RollingQrCanvas: React.FC<RollingQrCanvasProps> = ({
  value,
  size = 220,
  className,
}) => {
  const [svgMarkup, setSvgMarkup] = useState<string>("");

  useEffect(() => {
    let active = true;
    if (!value) {
      setSvgMarkup("");
      return;
    }

    QRCode.toString(value, {
      type: "svg",
      width: size,
      margin: 2,
      errorCorrectionLevel: "M",
      color: {
        dark: "#141416",
        light: "#ffffff",
      },
    })
      .then((svg) => {
        if (active) setSvgMarkup(svg);
      })
      .catch(() => {
        if (active) setSvgMarkup("");
      });

    return () => {
      active = false;
    };
  }, [value, size]);

  return (
    <div
      className={cn(
        "inline-flex items-center justify-center rounded-2xl bg-white p-3 shadow-lg border border-black/10",
        className
      )}
      style={{ width: size + 24, height: size + 24 }}
    >
      {svgMarkup ? (
        <div
          className="w-full h-full [&>svg]:w-full [&>svg]:h-full"
          dangerouslySetInnerHTML={{ __html: svgMarkup }}
          aria-label="Rolling attendance QR code"
        />
      ) : (
        <Loader2 className="w-6 h-6 animate-spin text-neutral-500" />
      )}
    </div>
  );
};
