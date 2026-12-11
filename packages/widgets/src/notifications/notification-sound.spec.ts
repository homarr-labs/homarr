import { describe, expect, test, vi } from "vitest";

import {
  enableAndTestNotificationSound,
  isNotificationSoundAudioReady,
  maximumTrackedNotificationIds,
  playNotificationSound,
  subscribeToNotificationSoundAudio,
  updateSeenNotificationIds,
} from "./notification-sound";

describe("notification sound deduplication", () => {
  test("seeds integrations on their first successful snapshot and detects later notifications", () => {
    const seenNotificationIds = new Map<string, Map<string, number>>();
    const now = 1_000;

    expect(
      updateSeenNotificationIds(
        [
          { integrationId: "gotify", notificationIds: ["existing"], isSuccessful: true },
          { integrationId: "home-assistant", notificationIds: [], isSuccessful: false },
        ],
        seenNotificationIds,
        now,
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
        now + 30_000,
      ),
    ).toEqual(["gotify:new"]);
  });

  test("seeds recurring IDs again after their retention window", () => {
    const seenNotificationIds = new Map<string, Map<string, number>>();
    const initiallySeen = [{ integrationId: "gotify", notificationIds: ["123"], isSuccessful: true }];

    expect(updateSeenNotificationIds(initiallySeen, seenNotificationIds, 1_000)).toEqual([]);
    expect(
      updateSeenNotificationIds(
        [{ integrationId: "gotify", notificationIds: [], isSuccessful: true }],
        seenNotificationIds,
        11 * 60_000,
      ),
    ).toEqual([]);
    expect(updateSeenNotificationIds(initiallySeen, seenNotificationIds, 11 * 60_000)).toEqual(["gotify:123"]);
  });

  test("keeps notifications seen across monitoring gaps while present", () => {
    const seenNotificationIds = new Map<string, Map<string, number>>();
    const existing = [{ integrationId: "gotify", notificationIds: ["123"], isSuccessful: true }];

    expect(updateSeenNotificationIds(existing, seenNotificationIds, 1_000)).toEqual([]);
    expect(updateSeenNotificationIds(existing, seenNotificationIds, 11 * 60_000)).toEqual([]);
    expect(
      updateSeenNotificationIds(
        [{ integrationId: "gotify", notificationIds: [], isSuccessful: true }],
        seenNotificationIds,
        20 * 60_000,
      ),
    ).toEqual([]);
    expect(updateSeenNotificationIds(existing, seenNotificationIds, 20 * 60_000)).toEqual([]);
    expect(
      updateSeenNotificationIds(
        [{ integrationId: "gotify", notificationIds: [], isSuccessful: true }],
        seenNotificationIds,
        31 * 60_000,
      ),
    ).toEqual([]);
    expect(updateSeenNotificationIds(existing, seenNotificationIds, 31 * 60_000)).toEqual(["gotify:123"]);
  });

  test("bounds remembered notification IDs per integration and prunes removed integrations", () => {
    const seenNotificationIds = new Map<string, Map<string, number>>();
    const initialIds = Array.from({ length: maximumTrackedNotificationIds }, (_, index) => `id-${index}`);

    expect(
      updateSeenNotificationIds(
        [
          { integrationId: "gotify", notificationIds: initialIds, isSuccessful: true },
          { integrationId: "home-assistant", notificationIds: ["ha-1"], isSuccessful: true },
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
            notificationIds: [...initialIds.slice(2), "id-new-1", "id-new-2"],
            isSuccessful: true,
          },
        ],
        seenNotificationIds,
        2_000,
      ),
    ).toEqual(["gotify:id-new-1", "gotify:id-new-2"]);

    const trackedIds = seenNotificationIds.get("gotify");
    expect(trackedIds?.size).toBe(maximumTrackedNotificationIds);
    expect(trackedIds?.has("id-0")).toBe(false);
    expect(trackedIds?.has("id-1")).toBe(false);
    expect(trackedIds?.has("id-new-1")).toBe(true);
    expect(trackedIds?.has("id-new-2")).toBe(true);
    expect(seenNotificationIds.has("home-assistant")).toBe(false);
  });

  test("closes the shared audio context after the last widget unmounts", () => {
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
      playNotificationSound();
      expect(contexts[0]?.createOscillator).toHaveBeenCalledTimes(4);

      releaseAudio();
      expect(contexts[0]?.state).toBe("closed");
      expect(contexts[0]?.close).toHaveBeenCalledOnce();
      expect(isNotificationSoundAudioReady()).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
