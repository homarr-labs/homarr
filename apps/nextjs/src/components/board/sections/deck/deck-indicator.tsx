"use client";

import type { ReactNode } from "react";
import { useState } from "react";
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
  maxWidth: number;
}

const dotGap = 6;
const dotSize = 6;
const activeDotWidth = 22;

const getDotsWidth = (count: number) => (count - 1) * (dotSize + dotGap) + activeDotWidth;

interface IndicatorParts extends DeckIndicatorProps {
  position: string;
}

const Timer = ({ deadline, intervalSeconds }: { deadline: number; intervalSeconds: number }) => {
  const [elapsed] = useState(() => Math.max(0, intervalSeconds * 1000 - (deadline - Date.now())));
  return (
    <Box
      component="span"
      className={classes.timer}
      pos="absolute"
      inset={0}
      style={{ animationDuration: `${intervalSeconds}s`, animationDelay: `-${elapsed}ms` }}
    />
  );
};

const Progress = ({ count, index, deadline, intervalSeconds }: IndicatorParts) => {
  if (deadline !== null) return <Timer key={deadline} deadline={deadline} intervalSeconds={intervalSeconds} />;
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
  <Text component="span" size="xs" fw={500} flex="none">
    {position}
  </Text>
);

const renderers: Record<DeckIndicatorKind, (parts: IndicatorParts) => ReactNode> = {
  fill: (parts) => (
    <>
      <Box
        component="span"
        className={classes.track}
        pos="absolute"
        bottom={0}
        left={0}
        right={0}
        data-deck-progress="fill"
      >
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
    <Group component="span" pos="relative" gap={dotGap} wrap="nowrap" flex="none">
      {Array.from({ length: count }, (_, dotIndex) => {
        const active = dotIndex === index;
        return (
          <Box
            key={dotIndex}
            component="span"
            className={classes.dot}
            pos="relative"
            w={active ? activeDotWidth : dotSize}
            h={dotSize}
            data-active={active || undefined}
            data-static={(active && deadline === null) || undefined}
          >
            {active && deadline !== null && (
              <Timer key={deadline} deadline={deadline} intervalSeconds={intervalSeconds} />
            )}
          </Box>
        );
      })}
    </Group>
  ),
  count: ({ position }) => (
    <Text component="span" size="xs" fw={700} flex="none">
      {position}
    </Text>
  ),
  none: () => null,
};

export const DeckIndicator = (props: DeckIndicatorProps) => {
  const t = useI18n("section.container.deck");
  if (props.count < 2) return null;
  const position = t("shortPosition", { index: String(props.index + 1), count: String(props.count) });
  const dotsOverflow = props.kind === "dots" && getDotsWidth(props.count) > props.maxWidth;
  const kind = dotsOverflow ? "count" : props.kind;
  return renderers[kind]({ ...props, position });
};
