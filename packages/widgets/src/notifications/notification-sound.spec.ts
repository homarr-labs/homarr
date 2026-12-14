import { describe, expect, test, vi } from "vitest";

import {
  enableAndTestNotificationSound,
  isNotificationSoundAudioReady,
  maximumTrackedNotificationIds,
  playNotificationSound,
  subscribeToNotificationSoundAudio,
  updateSeenNotificationIds,
} from "./notification-sound";
import type { NotificationSoundHistory } from "./notification-sound";

const createNotifications = (ids: string[]) => ids.map((id, index) => ({ id, time: new Date(index) }));

describe("notification sound deduplication", () => {
  test("seeds integrations on their first successful snapshot and detects later notifications", () => {
    const seenNotificationIds = new Map<string, NotificationSoundHistory>();
    const now = 1_000;

    expect(
      updateSeenNotificationIds(
        [
          { integrationId: "gotify", notifications: createNotifications(["existing"]), isSuccessful: true },
          { integrationId: "home-assistant", notifications: [], isSuccessful: false },
        ],
        seenNotificationIds,
        now,
      ),
    ).toEqual([]);

    expect(seenNotificationIds.has("home-assistant")).toBe(false);
    expect(
      updateSeenNotificationIds(
        [
          { integrationId: "gotify", notifications: createNotifications(["existing", "new"]), isSuccessful: true },
          { integrationId: "home-assistant", notifications: createNotifications(["existing"]), isSuccessful: true },
        ],
        seenNotificationIds,
        now + 30_000,
      ),
    ).toEqual(["gotify:new"]);
  });

  test("seeds recurring IDs again after their retention window", () => {
    const seenNotificationIds = new Map<string, NotificationSoundHistory>();
    const initiallySeen = [
      { integrationId: "gotify", notifications: createNotifications(["123"]), isSuccessful: true },
    ];

    expect(updateSeenNotificationIds(initiallySeen, seenNotificationIds, 1_000)).toEqual([]);
    expect(
      updateSeenNotificationIds(
        [{ integrationId: "gotify", notifications: [], isSuccessful: true }],
        seenNotificationIds,
        11 * 60_000,
      ),
    ).toEqual([]);
    expect(updateSeenNotificationIds(initiallySeen, seenNotificationIds, 11 * 60_000)).toEqual(["gotify:123"]);
  });

  test("keeps notifications seen across monitoring gaps while present", () => {
    const seenNotificationIds = new Map<string, NotificationSoundHistory>();
    const existing = [{ integrationId: "gotify", notifications: createNotifications(["123"]), isSuccessful: true }];

    expect(updateSeenNotificationIds(existing, seenNotificationIds, 1_000)).toEqual([]);
    expect(updateSeenNotificationIds(existing, seenNotificationIds, 11 * 60_000)).toEqual([]);
    expect(
      updateSeenNotificationIds(
        [{ integrationId: "gotify", notifications: [], isSuccessful: true }],
        seenNotificationIds,
        20 * 60_000,
      ),
    ).toEqual([]);
    expect(updateSeenNotificationIds(existing, seenNotificationIds, 20 * 60_000)).toEqual([]);
    expect(
      updateSeenNotificationIds(
        [{ integrationId: "gotify", notifications: [], isSuccessful: true }],
        seenNotificationIds,
        31 * 60_000,
      ),
    ).toEqual([]);
    expect(updateSeenNotificationIds(existing, seenNotificationIds, 31 * 60_000)).toEqual(["gotify:123"]);
  });

  test("bounds remembered notification IDs per integration and prunes removed integrations", () => {
    const seenNotificationIds = new Map<string, NotificationSoundHistory>();
    const initialIds = Array.from({ length: maximumTrackedNotificationIds }, (_, index) => `id-${index}`);

    expect(
      updateSeenNotificationIds(
        [
          { integrationId: "gotify", notifications: createNotifications(initialIds), isSuccessful: true },
          { integrationId: "home-assistant", notifications: createNotifications(["ha-1"]), isSuccessful: true },
        ],
        seenNotificationIds,
        1_000,
      ),
    ).toEqual([]);

    expect(
      updateSeenNotificationIds(
        [
          {
            integrationId: "gotify",
            notifications: createNotifications([...initialIds.slice(2), "id-new-1", "id-new-2"]),
            isSuccessful: true,
          },
        ],
        seenNotificationIds,
        2_000,
      ),
    ).toEqual(["gotify:id-new-1", "gotify:id-new-2"]);

    const trackedIds = seenNotificationIds.get("gotify")?.seenIds;
    expect(trackedIds?.size).toBe(maximumTrackedNotificationIds);
    expect(trackedIds?.has("id-0")).toBe(false);
    expect(trackedIds?.has("id-1")).toBe(false);
    expect(trackedIds?.has("id-new-1")).toBe(true);
    expect(trackedIds?.has("id-new-2")).toBe(true);
    expect(seenNotificationIds.has("home-assistant")).toBe(false);
  });

  test("keeps oversized feeds silent when older items move back into view", () => {
    const history = new Map<string, NotificationSoundHistory>();
    const ids = Array.from({ length: maximumTrackedNotificationIds + 1 }, (_, index) => String(index));
    const notifications = createNotifications([...ids, "new"]);
    const observe = (items: typeof notifications) =>
      updateSeenNotificationIds(
        [{ integrationId: "home-assistant", notifications: items, isSuccessful: true }],
        history,
      );

    expect(observe(notifications.slice(0, -1))).toEqual([]);
    expect(observe(notifications.slice(0, -1))).toEqual([]);
    expect(observe(notifications.toReversed())).toEqual(["home-assistant:new"]);
    expect(history.get("home-assistant")?.seenIds.size).toBe(maximumTrackedNotificationIds);
    expect(observe(notifications.slice(0, -2))).toEqual([]);
  });

  test("shares playback across widgets and closes the audio context on unmount", () => {
    const contexts: FakeAudioContext[] = [];

    class FakeAudioContext {
      state = "running";
      close = vi.fn(async () => {
        this.state = "closed";
      });
      currentTime = 0;
      destination = {};
      createOscillator = vi.fn(() => ({
        type: "sine",
        frequency: { setValueAtTime: vi.fn() },
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      }));
      createGain = vi.fn(() => ({
        gain: {
          setValueAtTime: vi.fn(),
          linearRampToValueAtTime: vi.fn(),
          exponentialRampToValueAtTime: vi.fn(),
        },
        connect: vi.fn(),
      }));

      constructor() {
        contexts.push(this);
      }
    }

    vi.stubGlobal("AudioContext", FakeAudioContext);
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    const releaseAudio = subscribeToNotificationSoundAudio();

    try {
      enableAndTestNotificationSound();
      expect(contexts).toHaveLength(1);
      expect(contexts[0]?.state).toBe("running");
      expect(isNotificationSoundAudioReady()).toBe(true);
      expect(contexts[0]?.createOscillator).toHaveBeenCalledTimes(2);
      playNotificationSound(["gotify:first", "gotify:second"]);
      playNotificationSound(["gotify:second"]);
      expect(contexts[0]?.createOscillator).toHaveBeenCalledTimes(4);
      playNotificationSound(["home-assistant:second"]);
      expect(contexts[0]?.createOscillator).toHaveBeenCalledTimes(6);

      releaseAudio();
      expect(contexts[0]?.state).toBe("closed");
      expect(contexts[0]?.close).toHaveBeenCalledOnce();
      expect(isNotificationSoundAudioReady()).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
