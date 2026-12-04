import { describe, expect, test } from "vitest";

import { createNotificationSoundDeduplicator, updateSeenNotificationIds } from "./notification-sound";

describe("notification sound deduplication", () => {
  test("claims each notification only once across widget instances", () => {
    const claimNotification = createNotificationSoundDeduplicator();

    expect(claimNotification("gotify:123")).toBe(true);
    expect(claimNotification("gotify:123")).toBe(false);
    expect(claimNotification("homeAssistant:123")).toBe(true);
  });

  test("does not evict IDs before another widget can claim the same update", async () => {
    const claimNotification = createNotificationSoundDeduplicator();
    const updateNotificationIds = Array.from({ length: 600 }, (_, index) => `gotify:${index}`);

    for (const notificationId of updateNotificationIds) {
      expect(claimNotification(notificationId)).toBe(true);
    }
    for (const notificationId of updateNotificationIds) {
      expect(claimNotification(notificationId)).toBe(false);
    }

    await Promise.resolve();
    expect(claimNotification(updateNotificationIds[0] ?? "")).toBe(true);
  });

  test("seeds integrations on their first successful snapshot and detects later notifications", () => {
    const seenNotificationIds = new Map<string, Set<string>>();

    expect(
      updateSeenNotificationIds(
        [
          { integrationId: "gotify", notificationIds: ["existing"], isSuccessful: true },
          { integrationId: "home-assistant", notificationIds: [], isSuccessful: false },
        ],
        seenNotificationIds,
      ),
    ).toEqual([]);

    expect(seenNotificationIds.has("home-assistant")).toBe(false);
    expect(
      updateSeenNotificationIds(
        [
          { integrationId: "gotify", notificationIds: ["existing", "new"], isSuccessful: true },
          { integrationId: "home-assistant", notificationIds: ["existing"], isSuccessful: true },
        ],
        seenNotificationIds,
      ),
    ).toEqual(["gotify:new"]);
  });
});
