const notificationSoundRetentionMs = 10 * 60_000;
export const maximumTrackedNotificationIds = 5_000;

export interface NotificationSoundIntegrationSnapshot {
  integrationId: string;
  notifications: { id: string; time: Date }[];
  isSuccessful: boolean;
}

export interface NotificationSoundHistory {
  seenIds: Map<string, number>;
  overflowTime?: number;
}

export const updateSeenNotificationIds = (
  snapshots: NotificationSoundIntegrationSnapshot[],
  seenNotificationIds: Map<string, NotificationSoundHistory>,
  now = Date.now(),
): string[] => {
  const newNotificationIds: string[] = [];
  const activeIntegrationIds = new Set(snapshots.map((snapshot) => snapshot.integrationId));

  for (const integrationId of seenNotificationIds.keys()) {
    if (!activeIntegrationIds.has(integrationId)) {
      seenNotificationIds.delete(integrationId);
    }
  }

  for (const snapshot of snapshots) {
    if (!snapshot.isSuccessful) continue;

    const history = seenNotificationIds.get(snapshot.integrationId);
    const seenIds = history?.seenIds ?? new Map<string, number>();
    const currentIds = new Map(snapshot.notifications.map(({ id, time }) => [id, time.getTime()]));
    let overflowTime: number | undefined;
    if (currentIds.size > maximumTrackedNotificationIds) {
      // Keep the newest IDs. Deleting one can expose an older item that was already in the feed.
      const byTime = [...currentIds].toSorted((left, right) => right[1] - left[1]);
      overflowTime = byTime[maximumTrackedNotificationIds]?.[1];
      for (const [id] of byTime.slice(maximumTrackedNotificationIds)) currentIds.delete(id);
    }

    for (const [notificationId, seenAt] of seenIds) {
      if (!currentIds.has(notificationId) && now - seenAt >= notificationSoundRetentionMs) {
        seenIds.delete(notificationId);
      }
    }

    // Compare the entire batch before inserting anything that could evict a still-visible ID.
    for (const [notificationId, time] of currentIds) {
      if (!history || seenIds.has(notificationId)) continue;
      if (history.overflowTime !== undefined && time <= history.overflowTime) continue;
      newNotificationIds.push(`${snapshot.integrationId}:${notificationId}`);
    }

    for (const notificationId of currentIds.keys()) rememberSeenNotification(seenIds, notificationId, now);
    seenNotificationIds.set(snapshot.integrationId, { seenIds, overflowTime });
  }

  return newNotificationIds;
};

let sharedAudioContext: AudioContext | null = null;
let audioSubscribers = 0;
const playedNotificationIds = new Map<string, number>();

export const isNotificationSoundAudioReady = () => sharedAudioContext?.state === "running";

export const subscribeToNotificationSoundAudio = (): (() => void) => {
  audioSubscribers += 1;
  return () => {
    audioSubscribers -= 1;
    if (audioSubscribers !== 0) return;

    playedNotificationIds.clear();
    if (!sharedAudioContext) return;

    const context = sharedAudioContext;
    sharedAudioContext = null;
    if (context.state !== "closed") void context.close();
  };
};

export const playNotificationSound = (notificationIds: string[]) => {
  const context = sharedAudioContext;
  if (context?.state !== "running") return;

  // Widgets in this tab share audio, but each seeds its own first successful snapshot.
  const now = Date.now();
  const shouldPlay = notificationIds.some((id) => {
    const playedAt = playedNotificationIds.get(id);
    return playedAt === undefined || now - playedAt >= notificationSoundRetentionMs;
  });
  if (!shouldPlay) return;
  for (const id of notificationIds) rememberSeenNotification(playedNotificationIds, id, now);
  playChime(context);
};

export const enableAndTestNotificationSound = async () => {
  if (typeof window === "undefined" || typeof window.AudioContext === "undefined") {
    throw new Error("Web Audio is unavailable");
  }
  if (!sharedAudioContext || sharedAudioContext.state === "closed") {
    sharedAudioContext = new window.AudioContext();
  }

  const context = sharedAudioContext;
  if (context.state === "suspended") await context.resume();
  playChime(context);
};

const rememberSeenNotification = (seenIds: Map<string, number>, notificationId: string, seenAt: number) => {
  seenIds.delete(notificationId);
  seenIds.set(notificationId, seenAt);
  while (seenIds.size > maximumTrackedNotificationIds) {
    const oldestNotificationId = seenIds.keys().next().value;
    if (oldestNotificationId === undefined) break;
    seenIds.delete(oldestNotificationId);
  }
};

const playChime = (context: AudioContext) => {
  if (context.state !== "running") return;

  const startAt = context.currentTime;
  const notes: [frequency: number, delay: number, duration: number][] = [
    [660, 0, 0.24],
    [990, 0.08, 0.3],
  ];
  for (const [frequency, delay, duration] of notes) {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const noteStart = startAt + delay;
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(frequency, noteStart);
    gain.gain.setValueAtTime(0.001, noteStart);
    gain.gain.linearRampToValueAtTime(0.12, noteStart + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, noteStart + duration);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start(noteStart);
    oscillator.stop(noteStart + duration);
  }
};
