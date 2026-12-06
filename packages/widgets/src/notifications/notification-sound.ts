const maximumTrackedNotificationIds = 500;

export interface NotificationSoundIntegrationSnapshot {
  integrationId: string;
  notificationIds: string[];
  isSuccessful: boolean;
}

export const updateSeenNotificationIds = (
  snapshots: NotificationSoundIntegrationSnapshot[],
  seenNotificationIds: Map<string, Set<string>>,
): string[] => {
  const newNotificationIds: string[] = [];

  for (const snapshot of snapshots) {
    if (!snapshot.isSuccessful) continue;

    const seenIds = seenNotificationIds.get(snapshot.integrationId);
    if (!seenIds) {
      seenNotificationIds.set(snapshot.integrationId, new Set(snapshot.notificationIds));
      continue;
    }

    for (const notificationId of snapshot.notificationIds) {
      if (seenIds.has(notificationId)) continue;
      seenIds.add(notificationId);
      newNotificationIds.push(`${snapshot.integrationId}:${notificationId}`);
    }
  }

  return newNotificationIds;
};

export const createNotificationSoundDeduplicator = () => {
  const seenNotificationIds = new Set<string>();
  let evictionScheduled = false;

  return (notificationId: string): boolean => {
    if (seenNotificationIds.has(notificationId)) return false;

    seenNotificationIds.add(notificationId);
    if (seenNotificationIds.size > maximumTrackedNotificationIds && !evictionScheduled) {
      evictionScheduled = true;
      queueMicrotask(() => {
        while (seenNotificationIds.size > maximumTrackedNotificationIds) {
          const [oldestNotificationId] = seenNotificationIds;
          if (oldestNotificationId === undefined) break;
          seenNotificationIds.delete(oldestNotificationId);
        }
        evictionScheduled = false;
      });
    }
    return true;
  };
};

export const claimNotificationSound = createNotificationSoundDeduplicator();
