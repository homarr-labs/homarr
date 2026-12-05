"use client";

import type { ReactNode } from "react";
import { Box, Text } from "@mantine/core";
import { useReducedMotion } from "@mantine/hooks";

import { useI18n } from "@homarr/translation/client";
import type { DeckIndicatorKind } from "@homarr/validation/container-deck";

import classes from "./deck.module.css";

interface DeckIndicatorProps {
  kind: DeckIndicatorKind;
  count: number;
  index: number;
  deadline: number | null;
  intervalSeconds: number;
  title?: string;
}

interface IndicatorParts extends DeckIndicatorProps {
  animated: boolean;
  position: string;
  label: string;
}

const Timer = ({ deadline, intervalSeconds }: Pick<DeckIndicatorProps, "deadline" | "intervalSeconds">) => (
  <span key={deadline} className={classes.timer} style={{ animationDuration: `${intervalSeconds}s` }} />
);

const Progress = ({ animated, count, index, deadline, intervalSeconds }: IndicatorParts) => {
  if (animated) return <Timer deadline={deadline} intervalSeconds={intervalSeconds} />;
  return (
    <span
      className={classes.position}
      style={{ insetInlineStart: `${(index / count) * 100}%`, width: `${100 / count}%` }}
    />
  );
};

const TitleLabel = ({ label }: IndicatorParts) => (
  <Text className={classes.label} size="xs" fw={600} truncate="end" ta="center">
    {label}
  </Text>
);

const renderers: Record<DeckIndicatorKind, (parts: IndicatorParts) => ReactNode> = {
  fill: (parts) => (
    <>
      <span className={classes.fillTrack} data-deck-progress="fill">
        <Progress {...parts} />
      </span>
      <TitleLabel {...parts} />
    </>
  ),
  bar: (parts) => (
    <>
      <span className={classes.barTrack} data-deck-progress="bar">
        <Progress {...parts} />
      </span>
      <TitleLabel {...parts} />
    </>
  ),
  dots: ({ count, index, animated, deadline, intervalSeconds }) => (
    <span className={classes.dots}>
      {Array.from({ length: count }, (_, dotIndex) => {
        const active = dotIndex === index;
        return (
          <span
            key={dotIndex}
            className={classes.dot}
            data-active={active || undefined}
            data-static={(active && !animated) || undefined}
          >
            {active && animated && <Timer deadline={deadline} intervalSeconds={intervalSeconds} />}
          </span>
        );
      })}
    </span>
  ),
  count: ({ position }) => (
    <Text className={classes.label} size="sm" fw={700} ta="center">
      {position}
    </Text>
  ),
  none: () => null,
};

export const DeckIndicator = (props: DeckIndicatorProps) => {
  const t = useI18n("section.container.deck");
  const reducedMotion = useReducedMotion();
  if (props.count < 2) return null;
  const index = String(props.index + 1);
  const count = String(props.count);
  const position = t("shortPosition", { index, count });
  let label = position;
  if (props.title) label = t("titledPosition", { title: props.title, index, count });
  return (
    <Box className={classes.center} aria-hidden>
      {renderers[props.kind]({ ...props, position, label, animated: props.deadline !== null && !reducedMotion })}
    </Box>
  );
};
