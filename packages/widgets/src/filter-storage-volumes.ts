import { storageDeviceNamesMatch } from "@homarr/common/storage";
import type { IntegrationKind } from "@homarr/definitions";

export {
  isSameStorageDevice,
  normalizeStorageDeviceName,
  storageDeviceNamesMatch,
  storageVolumeNamesMatch,
} from "@homarr/common/storage";

interface StorageVolumeEntry {
  deviceName: string;
}

const storageVolumeSelectionIntegrationKinds = ["openmediavault", "synology"] as const satisfies IntegrationKind[];

export const canSelectStorageVolumes = (kind: IntegrationKind): boolean =>
  storageVolumeSelectionIntegrationKinds.some((supportedKind) => supportedKind === kind);

export const supportsStorageVolumeSelection = (integrationKinds: IntegrationKind[]): boolean =>
  integrationKinds.length > 0 && integrationKinds.every(canSelectStorageVolumes);

export const toScopedStorageVolumeValue = (integrationId: string, value: string): string => {
  const separatorIndex = value.indexOf(":");
  const volumeName = separatorIndex === -1 ? value : value.slice(separatorIndex + 1);
  return `${integrationId}:${volumeName}`;
};

export const filterStorageVolumes = <TEntry extends StorageVolumeEntry>(
  entries: TEntry[],
  visibleStorageVolumes: string[] | undefined,
  integrationId: string,
  namesMatch = storageDeviceNamesMatch,
): TEntry[] => {
  if (!visibleStorageVolumes || visibleStorageVolumes.length === 0) {
    return entries;
  }

  return entries.filter((entry) =>
    visibleStorageVolumes.some((visibleVolume) => {
      const separatorIndex = visibleVolume.indexOf(":");
      if (separatorIndex === -1) return namesMatch(visibleVolume, entry.deviceName);
      if (visibleVolume.slice(0, separatorIndex) !== integrationId) return false;
      return namesMatch(visibleVolume.slice(separatorIndex + 1), entry.deviceName);
    }),
  );
};
