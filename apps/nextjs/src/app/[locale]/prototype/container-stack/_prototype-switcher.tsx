"use client";

// PROTOTYPE (throwaway): floating variant switcher. Hidden in production builds.
import { useEffect } from "react";
import { ActionIcon, Affix, Group, Paper, Text } from "@mantine/core";
import { IconChevronLeft, IconChevronRight } from "@tabler/icons-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

export const PrototypeSwitcher = ({ variants }: { variants: { key: string; name: string }[] }) => {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const current = params.get("variant") ?? variants[0]?.key ?? "a";
  const index = Math.max(
    variants.findIndex((variant) => variant.key === current),
    0,
  );

  const go = (delta: number) => {
    const target = variants[(index + delta + variants.length) % variants.length];
    if (!target) return;
    const next = new URLSearchParams(params.toString());
    next.set("variant", target.key);
    router.replace(`${pathname}?${next.toString()}`);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, [contenteditable], [data-proto-stack]")) return;
      if (event.key === "ArrowLeft") go(-1);
      if (event.key === "ArrowRight") go(1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (process.env.NODE_ENV === "production") return null;
  const variant = variants[index];

  return (
    <Affix position={{ bottom: 16, left: "50%" }} style={{ transform: "translateX(-50%)" }} data-proto-switcher>
      <Paper radius="xl" px={6} py={4} bg="dark.9" c="white" shadow="xl" withBorder>
        <Group gap={6} wrap="nowrap">
          <ActionIcon variant="subtle" color="gray.0" radius="xl" aria-label="Previous variant" onClick={() => go(-1)}>
            <IconChevronLeft size={18} />
          </ActionIcon>
          <Text size="sm" fw={600} miw={190} ta="center">
            {variant?.key.toUpperCase()} ({variant?.name})
          </Text>
          <ActionIcon variant="subtle" color="gray.0" radius="xl" aria-label="Next variant" onClick={() => go(1)}>
            <IconChevronRight size={18} />
          </ActionIcon>
        </Group>
      </Paper>
    </Affix>
  );
};
