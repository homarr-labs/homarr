import { describe, expect, test } from "vitest";

import { maximumTrackedNotificationIds, updateSeenNotificationIds } from "./notification-sound";

describe("notification sound deduplication", () => {
  test("detects new notification IDs and caps per integration", () => {
    const seenNotificationIds = new Map<string, Map<string, number>>();

    expect(
      updateSeenNotificationIds(
        [{ integrationId: "gotify", notificationIds: ["existing"], isSuccessful: true }],
        seenNotificationIds,
        1_000,
      ),
    ).toEqual([]);

    expect(
      updateSeenNotificationIds(
        [{ integrationId: "gotify", notificationIds: ["existing", "new"], isSuccessful: true }],
        seenNotificationIds,
        2_000,
      ),
    ).toEqual(["gotify:new"]);

    const initialIds = Array.from({ length: maximumTrackedNotificationIds + 2 }, (_, index) => `id-${index}`);
    updateSeenNotificationIds(
      [{ integrationId: "gotify", notificationIds: initialIds, isSuccessful: true }],
      seenNotificationIds,
      3_000,
    );

    expect(seenNotificationIds.get("gotify")?.size).toBe(maximumTrackedNotificationIds);
  });
});
