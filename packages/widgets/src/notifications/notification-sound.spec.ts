import { describe, expect, test } from "vitest";

import { maximumTrackedNotificationIds, updateSeenNotificationIds } from "./notification-sound";

describe("notification sound deduplication", () => {
  test("detects new notification IDs and caps per integration", () => {
    const initial = updateSeenNotificationIds([{ id: "existing" }]);
    expect(initial.firstNewId).toBeUndefined();

    const updated = updateSeenNotificationIds([{ id: "existing" }, { id: "new" }], initial.seen);
    expect(updated.firstNewId).toBe("new");

    const initialIds = Array.from({ length: maximumTrackedNotificationIds + 2 }, (_, index) => ({ id: `id-${index}` }));
    const capped = updateSeenNotificationIds(initialIds, updated.seen);
    expect(capped.seen.ids.size).toBe(maximumTrackedNotificationIds);
  });
});
