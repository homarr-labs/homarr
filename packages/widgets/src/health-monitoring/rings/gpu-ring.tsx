import { Center, RingProgress, Stack, Text, Tooltip } from "@mantine/core";
import { IconDeviceDesktop } from "@tabler/icons-react";

import { useI18n } from "@homarr/translation/client";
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
  const t = useI18n("widget.stats");
  const tempDisplay =
    gpu.temperature != null
      ? fahrenheit
        ? `${(gpu.temperature * 1.8 + 32).toFixed(0)}°F`
        : `${gpu.temperature}°C`
      : null;

  const utilization = gpu.processorUtilization;
  const percentage = utilization === null ? null : Math.max(0, Math.min(100, Number(utilization.toFixed(2))));
  const utilizationLabel = utilization === null ? "—" : `${utilization.toFixed(0)}%`;
  const accessibility =
    percentage === null
      ? { role: "img", "aria-label": `${ariaLabel} (${t("unavailable")})` }
      : {
          role: "meter",
          "aria-label": ariaLabel,
          "aria-valuemin": 0,
          "aria-valuemax": 100,
          "aria-valuenow": percentage,
          "aria-valuetext": utilizationLabel,
        };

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
        {...accessibility}
        roundCaps
        size={isTiny ? 50 : 100}
        thickness={isTiny ? 4 : 8}
        sections={percentage === null ? [] : [{ value: percentage, color: progressColor(percentage) }]}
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
