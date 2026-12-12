import { Center, RingProgress, Stack, Text, Tooltip } from "@mantine/core";
import { IconDeviceDesktop } from "@tabler/icons-react";

import { zoomCompensatedSize } from "@homarr/ui";

import { progressColor } from "../system-health";

interface GpuRingProps {
  gpu: {
    gpuId: string;
    name: string;
    memoryUtilization: number | null;
    processorUtilization: number | null;
    temperature: number | null;
    fanSpeed: number | null;
  };
  isTiny: boolean;
  fahrenheit: boolean;
  ariaLabel: string;
}

export const GpuRing = ({ gpu, isTiny, fahrenheit, ariaLabel }: GpuRingProps) => {
  const tempDisplay =
    gpu.temperature != null
      ? fahrenheit
        ? `${(gpu.temperature * 1.8 + 32).toFixed(0)}°F`
        : `${gpu.temperature}°C`
      : null;

  const utilization = gpu.processorUtilization;
  let percentage = 0;
  let valueNow: number | undefined;
  let utilizationLabel = "—";
  if (utilization !== null) {
    percentage = Math.max(0, Math.min(100, Number(utilization.toFixed(2))));
    valueNow = percentage;
    utilizationLabel = `${utilization.toFixed(0)}%`;
  }

  return (
    <Tooltip
      label={
        <Stack gap={2}>
          <Text size="xs" fw={600}>
            {gpu.name}
          </Text>
          {gpu.memoryUtilization !== null && <Text size="xs">VRAM: {gpu.memoryUtilization.toFixed(1)}%</Text>}
          {tempDisplay && <Text size="xs">Temp: {tempDisplay}</Text>}
          {gpu.fanSpeed != null && <Text size="xs">Fan: {gpu.fanSpeed} RPM</Text>}
        </Stack>
      }
      multiline
    >
      <RingProgress
        className={`health-monitoring-gpu health-monitoring-gpu-${gpu.gpuId}`}
        aria-label={ariaLabel}
        roundCaps
        size={isTiny ? 50 : 100}
        thickness={isTiny ? 4 : 8}
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- RingProgress renders the custom meter graphic.
        role="meter"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={valueNow}
        aria-valuetext={utilizationLabel}
        sections={[{ value: percentage, color: progressColor(percentage) }]}
        label={
          <Center style={{ flexDirection: "column" }}>
            <Text className="health-monitoring-gpu-utilization-value" size={isTiny ? "8px" : "xs"}>
              {utilizationLabel}
            </Text>
            <IconDeviceDesktop
              className="health-monitoring-gpu-utilization-icon"
              style={zoomCompensatedSize(isTiny ? 8 : 16)}
            />
          </Center>
        }
      />
    </Tooltip>
  );
};
