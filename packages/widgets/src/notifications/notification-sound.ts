const notificationSoundRetentionMs = 10 * 60_000;
export const maximumTrackedNotificationIds = 5_000;

export interface NotificationSoundIntegrationSnapshot {
  integrationId: string;
  notificationIds: string[];
  isSuccessful: boolean;
}

export const updateSeenNotificationIds = (
  snapshots: NotificationSoundIntegrationSnapshot[],
  seenNotificationIds: Map<string, Map<string, number>>,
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

    let seenIds = seenNotificationIds.get(snapshot.integrationId);
    const hasSnapshot = seenIds !== undefined;
    if (!seenIds) {
      seenIds = new Map();
      seenNotificationIds.set(snapshot.integrationId, seenIds);
    }

    const currentNotificationIds = new Set(snapshot.notificationIds);
    for (const [notificationId, seenAt] of seenIds) {
      if (!currentNotificationIds.has(notificationId) && now - seenAt >= notificationSoundRetentionMs) {
        seenIds.delete(notificationId);
      }
    }

    for (const notificationId of snapshot.notificationIds) {
      if (hasSnapshot && !seenIds.has(notificationId)) {
        newNotificationIds.push(`${snapshot.integrationId}:${notificationId}`);
      }

      rememberSeenNotification(seenIds, notificationId, now);
    }
  }

  return newNotificationIds;
};

let sharedAudioContext: AudioContext | null = null;
let audioSubscribers = 0;

export const isNotificationSoundAudioReady = () => sharedAudioContext?.state === "running";

export const subscribeToNotificationSoundAudio = (): (() => void) => {
  audioSubscribers += 1;
  return () => {
    audioSubscribers -= 1;
    if (audioSubscribers !== 0 || !sharedAudioContext) return;

    const context = sharedAudioContext;
    sharedAudioContext = null;
    if (context.state !== "closed") void context.close();
  };
};

export const playNotificationSound = () => {
  const context = sharedAudioContext;
  if (!context || context.state === "closed") return;
  void resumeAndPlay(context);
};

export const enableAndTestNotificationSound = async () => {
  if (typeof window === "undefined" || typeof window.AudioContext === "undefined") return;
  if (!sharedAudioContext || sharedAudioContext.state === "closed") {
    sharedAudioContext = new window.AudioContext();
  }

  const context = sharedAudioContext;
  await resumeAndPlay(context);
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

const resumeAndPlay = (context: AudioContext): Promise<void> => {
  if (context.state !== "suspended") {
    playChime(context);
    return Promise.resolve();
  }

  return context.resume().then(
    () => playChime(context),
    (error: unknown) => console.error("Could not resume notification audio", error),
  );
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
