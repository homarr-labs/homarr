"use client";

import { ActionIcon, Group, Select } from "@mantine/core";
import { IconAdjustments, IconPower, IconVolume, IconVolumeOff } from "@tabler/icons-react";

import { supportsSmartHomeAction } from "@homarr/integrations/types";
import { useI18n } from "@homarr/translation/client";

import { useDeviceControlDisabled, useRunner } from "./control-center/hooks";
import { isUnavailable } from "./semantics";
import type { HaAction, HaEntity } from "./types";

export const MEDIA_DETAILS_BUTTON_SIZE = 44;

export function MediaDetailsTrigger({ name, onOpen }: { name: string; onOpen: () => void }) {
  const t = useI18n("widget.smartHome-controls.media");
  const label = t("controls", { name });
  return (
    <ActionIcon
      vars={() => ({ root: { "--ai-size": `${MEDIA_DETAILS_BUTTON_SIZE}px` } })}
      variant="subtle"
      color="gray"
      aria-label={label}
      aria-haspopup="dialog"
      title={label}
      onClick={onOpen}
    >
      <IconAdjustments size={20} />
    </ActionIcon>
  );
}

export function MediaActions({ entity }: { entity: HaEntity }) {
  const t = useI18n("widget.smartHome-controls.media");
  const { run, pending } = useRunner(entity);
  const disabled = useDeviceControlDisabled(isUnavailable(entity) || entity.readOnly === true) || pending;
  const off = entity.state === "off";
  let power: HaAction = { type: "turnOff" };
  let powerLabel = t("turnOff", { name: entity.name });
  if (off) {
    power = { type: "turnOn" };
    powerLabel = t("turnOn", { name: entity.name });
  }
  const canPower = supportsSmartHomeAction(entity, power);
  const canMute = supportsSmartHomeAction(entity, { type: "setMuted", value: true });
  const sources = [...new Set(entity.attributes.sources ?? [])].filter(
    (value) => value.trim() && supportsSmartHomeAction(entity, { type: "selectSource", value }),
  );
  const muted = entity.attributes.isMuted ?? false;
  let MuteIcon = IconVolume;
  if (muted) MuteIcon = IconVolumeOff;
  const muteLabel = t("mute", { name: entity.name });
  const muteTitle = t(muted ? "unmute" : "mute", { name: entity.name });
  if (!canPower && !canMute && sources.length === 0) return null;

  return (
    <Group gap={8} mt={8} wrap="wrap">
      {canPower && (
        <ActionIcon
          vars={() => ({ root: { "--ai-size": "44px" } })}
          variant="default"
          aria-label={powerLabel}
          title={powerLabel}
          disabled={disabled}
          onClick={() => void run(power)}
        >
          <IconPower size={20} />
        </ActionIcon>
      )}
      {canMute && (
        <ActionIcon
          vars={() => ({ root: { "--ai-size": "44px" } })}
          variant="default"
          aria-label={muteLabel}
          title={muteTitle}
          aria-pressed={muted}
          disabled={disabled || off}
          onClick={() => void run({ type: "setMuted", value: !muted })}
        >
          <MuteIcon size={20} />
        </ActionIcon>
      )}
      {sources.length > 0 && (
        <Select
          aria-label={t("input", { name: entity.name })}
          placeholder={t("inputPlaceholder")}
          data={sources}
          value={entity.attributes.mediaSource ?? null}
          allowDeselect={false}
          disabled={disabled || off}
          miw={100}
          flex={1}
          size="md"
          styles={{ input: { textOverflow: "ellipsis" } }}
          onChange={(value) => {
            if (value !== null) void run({ type: "selectSource", value });
          }}
        />
      )}
    </Group>
  );
}
