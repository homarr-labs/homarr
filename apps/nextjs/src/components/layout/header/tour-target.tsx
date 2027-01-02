"use client";

import type { PropsWithChildren, ReactNode } from "react";
import { createContext, useContext } from "react";
import { Box } from "@mantine/core";

const TourTargetsEnabledContext = createContext(false);

export const TourTargetsProvider = ({ enabled = true, children }: PropsWithChildren<{ enabled?: boolean }>) => (
  <TourTargetsEnabledContext value={enabled}>{children}</TourTargetsEnabledContext>
);

export const TourTarget = ({ id, children }: { id: string; children: ReactNode }) => {
  const isEnabled = useContext(TourTargetsEnabledContext);
  if (!isEnabled) return children;

  return <Box data-tour-target={id}>{children}</Box>;
};
