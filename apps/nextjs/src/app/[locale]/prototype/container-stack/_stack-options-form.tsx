"use client";

// PROTOTYPE (throwaway): the container options every variant exposes, in memory only.
import { NumberInput, SegmentedControl, Select, Stack, Switch, Text } from "@mantine/core";

import { getWidgetName } from "@homarr/definitions";
import { useI18n } from "@homarr/translation/client";

import type { StackApi, StackOptions } from "./_stack-model";

const defaultIndicatorChoices: { value: StackOptions["indicator"]; label: string }[] = [
  { value: "dots", label: "Dots" },
  { value: "count", label: "1 / 3" },
  { value: "bar", label: "Bar" },
  { value: "none", label: "None" },
];

export const StackOptionsForm = ({
  stack,
  extra,
  indicatorChoices = defaultIndicatorChoices,
}: {
  stack: StackApi;
  extra?: React.ReactNode;
  indicatorChoices?: { value: StackOptions["indicator"]; label: string }[];
}) => {
  const t = useI18n();
  const { options, setOptions } = stack;
  const update = <TKey extends keyof StackOptions>(key: TKey, value: StackOptions[TKey]) =>
    setOptions((current) => ({ ...current, [key]: value }));

  return (
    <Stack gap="sm">
      <Switch
        label="Smart rotate"
        description="Roll to the next widget on a timer"
        checked={options.rotate}
        onChange={(event) => update("rotate", event.currentTarget.checked)}
      />
      <NumberInput
        label="Rotate every (seconds)"
        min={3}
        max={300}
        disabled={!options.rotate}
        value={options.intervalSeconds}
        onChange={(value) => update("intervalSeconds", Number(value) || 8)}
      />
      <Switch
        label="Pause while hovered or focused"
        disabled={!options.rotate}
        checked={options.pauseOnHover}
        onChange={(event) => update("pauseOnHover", event.currentTarget.checked)}
      />
      <NumberInput
        label="Resume after a manual change (seconds)"
        min={0}
        max={600}
        disabled={!options.rotate}
        value={options.resumeAfterSeconds}
        onChange={(value) => update("resumeAfterSeconds", Number(value) || 0)}
      />
      <Select
        label="Show first"
        value={options.firstWidget}
        allowDeselect={false}
        onChange={(value) => value && update("firstWidget", value as StackOptions["firstWidget"])}
        data={[
          {
            value: "first",
            label: `First widget${stack.entries[0] ? ` (${getWidgetName(stack.entries[0].kind, t)})` : ""}`,
          },
          { value: "last-viewed", label: "Last viewed" },
          { value: "random", label: "Random" },
        ]}
      />
      <div>
        <Text size="sm" fw={500} mb={4}>
          Indicator
        </Text>
        <SegmentedControl
          fullWidth
          size="xs"
          value={options.indicator}
          onChange={(value) => update("indicator", value as StackOptions["indicator"])}
          data={indicatorChoices}
        />
      </div>
      <div>
        <Text size="sm" fw={500} mb={4}>
          Transition
        </Text>
        <SegmentedControl
          fullWidth
          size="xs"
          value={options.transition}
          onChange={(value) => update("transition", value as StackOptions["transition"])}
          data={[
            { value: "roll", label: "Roll" },
            { value: "fade", label: "Fade" },
            { value: "none", label: "None" },
          ]}
        />
      </div>
      <Switch
        label="Show widget title"
        checked={options.showTitle}
        onChange={(event) => update("showTitle", event.currentTarget.checked)}
      />
      {extra}
    </Stack>
  );
};
