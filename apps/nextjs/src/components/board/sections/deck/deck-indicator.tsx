"use client";

import type { ReactNode } from "react";
import { Box, Group, Text } from "@mantine/core";

import { useI18n } from "@homarr/translation/client";
import type { DeckIndicatorKind } from "@homarr/validation/container-deck";

import classes from "./deck.module.css";

interface DeckIndicatorProps {
  kind: DeckIndicatorKind;
  count: number;
  index: number;
  deadline: number | null;
  intervalSeconds: number;
}

const maxVisibleDots = 8;

interface IndicatorParts extends DeckIndicatorProps {
  position: string;
}

const Timer = ({ deadline, intervalSeconds }: Pick<DeckIndicatorProps, "deadline" | "intervalSeconds">) => (
  <Box
    key={deadline}
    component="span"
    className={classes.timer}
    pos="absolute"
    inset={0}
    style={{ animationDuration: `${intervalSeconds}s` }}
  />
);

const Progress = ({ count, index, deadline, intervalSeconds }: IndicatorParts) => {
  if (deadline !== null) return <Timer deadline={deadline} intervalSeconds={intervalSeconds} />;
  return (
    <Box
      component="span"
      className={classes.position}
      pos="absolute"
      top={0}
      bottom={0}
      style={{ insetInlineStart: `${(index / count) * 100}%`, width: `${100 / count}%` }}
    />
  );
};

const PositionText = ({ position }: IndicatorParts) => (
  <Text pos="relative" size="xs" c="dimmed" flex="none">
    {position}
  </Text>
);

const renderers: Record<DeckIndicatorKind, (parts: IndicatorParts) => ReactNode> = {
  fill: (parts) => (
    <>
      <Box component="span" className={classes.track} pos="absolute" inset={0} data-deck-progress="fill">
        <Progress {...parts} />
      </Box>
      <PositionText {...parts} />
    </>
  ),
  bar: (parts) => (
    <>
      <Box
        component="span"
        className={classes.track}
        pos="absolute"
        top={0}
        left={0}
        right={0}
        h={3}
        data-deck-progress="bar"
      >
        <Progress {...parts} />
      </Box>
      <PositionText {...parts} />
    </>
  ),
  dots: ({ count, index, deadline, intervalSeconds }) => (
    <Group pos="relative" gap={6} wrap="nowrap" flex="none">
      {Array.from({ length: count }, (_, dotIndex) => {
        const active = dotIndex === index;
        return (
          <Box
            key={dotIndex}
            component="span"
            className={classes.dot}
            pos="relative"
            w={active ? 22 : 6}
            h={6}
            data-active={active || undefined}
            data-static={(active && deadline === null) || undefined}
          >
            {active && deadline !== null && <Timer deadline={deadline} intervalSeconds={intervalSeconds} />}
          </Box>
        );
      })}
    </Group>
  ),
  count: ({ position }) => (
    <Text pos="relative" size="sm" fw={700} flex="none">
      {position}
    </Text>
  ),
  none: () => null,
};

export const DeckIndicator = (props: DeckIndicatorProps) => {
  const t = useI18n("section.container.deck");
  if (props.count < 2) return null;
  const position = t("shortPosition", { index: String(props.index + 1), count: String(props.count) });
  const kind = props.kind === "dots" && props.count > maxVisibleDots ? "count" : props.kind;
  return renderers[kind]({ ...props, position });
};
