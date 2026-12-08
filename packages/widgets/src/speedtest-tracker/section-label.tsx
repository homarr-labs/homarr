import type { ReactNode } from "react";
import { Text } from "@mantine/core";

export function SectionLabel({
  children,
  uppercase = false,
  noWrap = false,
}: {
  children: ReactNode;
  uppercase?: boolean;
  noWrap?: boolean;
}) {
  return (
    <Text
      size="xs"
      fw={600}
      c="dimmed"
      tt={uppercase ? "uppercase" : undefined}
      style={{
        letterSpacing: uppercase ? "0.05em" : undefined,
        whiteSpace: noWrap ? "nowrap" : undefined,
        flexShrink: noWrap ? 0 : undefined,
      }}
    >
      {children}
    </Text>
  );
}
