"use client";

import { useMemo } from "react";

import { formatByteRate, formatBytes, formatBytesPair } from "@homarr/common";
import type { FormatBytesOptions } from "@homarr/common";

import { useSettings } from "./context";

type ByteDisplayOptions = Pick<FormatBytesOptions, "numberFormat">;

export const useByteFormatter = () => {
  const { byteUnitSystem } = useSettings();

  return useMemo(
    () => ({
      formatBytes: (bytes: number, options?: ByteDisplayOptions) =>
        formatBytes(bytes, { ...options, unit: byteUnitSystem }),
      formatBytesPair: (used: number, total: number) => formatBytesPair(used, total, { unit: byteUnitSystem }),
      formatByteRate: (bytes: number, options?: ByteDisplayOptions) =>
        formatByteRate(bytes, { ...options, unit: byteUnitSystem }),
    }),
    [byteUnitSystem],
  );
};
