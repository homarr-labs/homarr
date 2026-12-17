import type { Notification } from "@homarr/integrations";

export const maximumTrackedNotificationIds = 5_000;

interface NotificationSnapshot {
  integration: {
    id: string;
    kind: string;
    readStartedAtMs?: number;
    readStartUpperBoundMs?: number;
    sourceReadStartedAtMs?: number;
    sourceRevision?: string;
  };
  data: Pick<Notification, "id" | "time" | "revision">[];
  error?: string;
}

interface SeenNotificationIds {
  ids: Map<string, string | undefined>;
  overflowCounts?: Uint32Array;
}

type NotificationHistory = { readStartUpperBoundMs: number; sourceReadStartedAtMs: number; sourceRevision?: string } & (
  | { kind: "gotify"; highestId: number; newestTime: number }
  | { kind: "ids"; seen: SeenNotificationIds }
);

const getOverflowBucket = (id: string) => {
  let hash = 2_166_136_261;
  for (let index = 0; index < id.length; index++) {
    hash = Math.imul(hash ^ id.charCodeAt(index), 16_777_619);
  }
  return (hash >>> 0) % maximumTrackedNotificationIds;
};

const getOverflowBuckets = (id: string, revision?: string) => {
  const buckets = [getOverflowBucket(id)];
  if (revision !== undefined) buckets.push(getOverflowBucket(JSON.stringify([id, revision])));
  return buckets;
};

export const updateSeenNotificationIds = (
  data: Pick<Notification, "id" | "revision">[],
  previous?: SeenNotificationIds,
) => {
  const seen: SeenNotificationIds = { ids: new Map() };
  const remaining = previous?.overflowCounts?.slice();
  let firstNewId: string | undefined;
  for (const { id, revision } of data) {
    if (previous && firstNewId === undefined) {
      if (previous.ids.has(id)) {
        if (revision !== undefined && previous.ids.get(id) !== revision) firstNewId = id;
      } else {
        for (const bucket of getOverflowBuckets(id, revision)) {
          if (remaining?.[bucket]) remaining[bucket]--;
          else firstNewId = id;
        }
      }
    }

    if (seen.ids.size < maximumTrackedNotificationIds) {
      seen.ids.set(id, revision);
    } else {
      seen.overflowCounts ??= new Uint32Array(maximumTrackedNotificationIds);
      for (const bucket of getOverflowBuckets(id, revision)) {
        seen.overflowCounts[bucket] = (seen.overflowCounts[bucket] ?? 0) + 1;
      }
    }
  }
  return { seen, firstNewId };
};

const subscriptions = new Map<string, { count: number; history?: NotificationHistory }>();
let audioContext: AudioContext | undefined;

export const subscribeToNotificationSound = (integrationIds: string[]) => {
  for (const id of integrationIds) {
    const subscription = subscriptions.get(id);
    if (subscription) subscription.count++;
    else subscriptions.set(id, { count: 1 });
  }
  return () => {
    for (const id of integrationIds) {
      const subscription = subscriptions.get(id);
      if (subscription) subscription.count--;
    }
    queueMicrotask(() => {
      for (const id of integrationIds) {
        if (subscriptions.get(id)?.count === 0) subscriptions.delete(id);
      }
      if (subscriptions.size || !audioContext) return;
      if (audioContext.state !== "closed") void audioContext.close();
      audioContext = undefined;
    });
  };
};

export const updateNotificationSound = (snapshots: NotificationSnapshot[]) => {
  let shouldPlay = false;
  for (const { integration, data, error } of snapshots) {
    const subscription = subscriptions.get(integration.id);
    if (error || !subscription?.count) continue;
    const { readStartedAtMs, sourceReadStartedAtMs, sourceRevision } = integration;
    if (readStartedAtMs === undefined || sourceReadStartedAtMs === undefined) continue;
    const readStartUpperBoundMs = integration.readStartUpperBoundMs ?? readStartedAtMs;
    if (![readStartedAtMs, readStartUpperBoundMs, sourceReadStartedAtMs].every(Number.isFinite)) continue;
    const history = subscription.history;
    const previous = history?.sourceRevision === sourceRevision ? history : undefined;
    if (previous) {
      previous.sourceReadStartedAtMs = Math.max(sourceReadStartedAtMs, previous.sourceReadStartedAtMs);
      if (readStartedAtMs <= previous.readStartUpperBoundMs) continue;
    } else if (history && sourceReadStartedAtMs <= history.sourceReadStartedAtMs) continue;
    const snapshot = {
      readStartUpperBoundMs,
      sourceReadStartedAtMs: previous?.sourceReadStartedAtMs ?? sourceReadStartedAtMs,
      sourceRevision,
    };

    if (integration.kind === "gotify") {
      let highestId = 0;
      let newestTime = 0;
      for (const { id, time } of data) {
        highestId = Math.max(highestId, Number(id));
        newestTime = Math.max(newestTime, time.getTime());
      }
      if (previous?.kind === "gotify") {
        const restarted = highestId < previous.highestId && newestTime > previous.newestTime;
        if (highestId > previous.highestId || restarted) shouldPlay = true;
      }
      subscription.history = { ...snapshot, kind: "gotify", highestId, newestTime };
      continue;
    }

    const { seen, firstNewId } = updateSeenNotificationIds(data, previous?.kind === "ids" ? previous.seen : undefined);
    if (firstNewId !== undefined) shouldPlay = true;
    subscription.history = { ...snapshot, kind: "ids", seen };
  }
  if (shouldPlay && audioContext?.state === "running") playChime(audioContext);
};

export const enableAndTestNotificationSound = async () => {
  if (typeof window.AudioContext === "undefined") return;
  if (!audioContext || audioContext.state === "closed") audioContext = new window.AudioContext();
  const context = audioContext;
  if (context.state === "suspended") await context.resume();
  if (context === audioContext && context.state === "running") playChime(context);
};

const playChime = (context: AudioContext) => {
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
