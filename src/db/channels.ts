import { and, desc, eq, or, sql } from 'drizzle-orm';
import { db, isPostgresConfigured } from './index.ts';
import { channelListeners, channels, users, utcRewardLedger } from './schema.ts';

export interface CreateChannelInput {
  channelCode: string;
  hostUserId: number;
  hostName: string;
  title: string;
  genre: string;
  platform: string;
  playlistUrl: string;
  embedUrl: string;
  description: string;
  discoveryMode: 'wifi_network' | 'bluetooth' | 'both';
  networkSignature: string;
  networkLabel: string;
  bluetoothBeaconId: string | null;
  bluetoothDeviceName: string | null;
  currentTrackTitle: string;
  curatorSplitPercent: number;
}

type DbUserRow = typeof users.$inferSelect;
type DbChannelRow = typeof channels.$inferSelect;
type DbChannelListenerRow = typeof channelListeners.$inferSelect;

interface MemRewardRow {
  id: number;
  channelId: number;
  recipientUserId: number;
  role: string;
  concurrentListeners: number;
  multiplier: number;
  utcAmount: number;
  txHash: string;
  createdAt: Date;
}

// ============================================================================
// Graceful Cloud SQL Circuit Breaker + In-Memory Fallback Store
// ============================================================================
const DB_FALLBACK_COOLDOWN_MS = 5 * 60_000;
let fallbackUntilMs = 0;
let lastFallbackNoticeMs = 0;

let nextMemUserId = 1;
let nextMemChannelId = 1;
let nextMemListenerId = 1;
let nextMemRewardId = 1;

const memUsersByUid = new Map<string, DbUserRow>();
const memUsersById = new Map<number, DbUserRow>();
const memChannelsById = new Map<number, DbChannelRow>();
const memListenersByKey = new Map<string, DbChannelListenerRow>();
const memRewards: MemRewardRow[] = [];

const CONNECTION_ERROR_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EPIPE',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EAI_AGAIN',
  '57P01', // admin_shutdown
  '57P02', // crash_shutdown
  '57P03', // cannot_connect_now
  '08000', // connection_exception
  '08001', // sqlclient_unable_to_establish_sqlconnection
  '08003', // connection_does_not_exist
  '08006', // connection_failure
  '08P01', // protocol_violation
]);

const CONNECTION_ERROR_PATTERNS = [
  /connection terminated unexpectedly/i,
  /connection refused/i,
  /connection reset/i,
  /connect etimedout/i,
  /timeout exceeded when trying to connect/i,
  /terminating connection/i,
  /database system is starting up/i,
  /database system is shutting down/i,
  /socket hang up/i,
  /client has encountered a connection error/i,
  /cannot connect/i,
  /server closed the connection unexpectedly/i,
  /no pg_hba\.conf entry/i,
  /password authentication failed/i,
  /role .* does not exist/i,
  /database .* does not exist/i,
  /relation .* does not exist/i,
];

export function isDbConnectionError(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current; depth++) {
    if (typeof current === 'object') {
      const errObj = current as { code?: unknown; message?: unknown; cause?: unknown };
      if (typeof errObj.code === 'string' && CONNECTION_ERROR_CODES.has(errObj.code)) {
        return true;
      }
      if (typeof errObj.message === 'string') {
        if (CONNECTION_ERROR_PATTERNS.some((re) => re.test(errObj.message as string))) {
          return true;
        }
      }
      current = errObj.cause;
    } else if (typeof current === 'string') {
      const currentStr = current;
      if (CONNECTION_ERROR_PATTERNS.some((re) => re.test(currentStr))) {
        return true;
      }
      break;
    } else {
      break;
    }
  }
  return false;
}

export function isDbFallbackActive(): boolean {
  return !isPostgresConfigured() || Date.now() < fallbackUntilMs;
}

function tripDbFallback(): void {
  const now = Date.now();
  fallbackUntilMs = now + DB_FALLBACK_COOLDOWN_MS;
  if (now - lastFallbackNoticeMs > DB_FALLBACK_COOLDOWN_MS) {
    lastFallbackNoticeMs = now;
    console.log(
      'Cloud SQL instance is paused; serving live channels and user ledger via in-memory fallback.'
    );
  }
}

async function runWithDbFallback<T>(
  _context: string,
  dbOp: () => Promise<T>,
  fallbackOp: () => T
): Promise<T> {
  if (isDbFallbackActive()) {
    return fallbackOp();
  }
  try {
    const result = await dbOp();
    fallbackUntilMs = 0;
    return result;
  } catch (error) {
    if (isDbConnectionError(error)) {
      tripDbFallback();
      return fallbackOp();
    }
    throw error;
  }
}

export function _resetDbFallbackForTests(forceFallbackMs = 0): void {
  fallbackUntilMs = forceFallbackMs > 0 ? Date.now() + forceFallbackMs : 0;
  lastFallbackNoticeMs = 0;
  nextMemUserId = 1;
  nextMemChannelId = 1;
  nextMemListenerId = 1;
  nextMemRewardId = 1;
  memUsersByUid.clear();
  memUsersById.clear();
  memChannelsById.clear();
  memListenersByKey.clear();
  memRewards.length = 0;
}

// ============================================================================
// In-Memory Fallback Implementations
// ============================================================================
function memGetOrCreateUser(
  uid: string,
  email: string,
  displayName?: string | null,
  photoUrl?: string | null
): DbUserRow {
  const existing = memUsersByUid.get(uid);
  const now = new Date();
  if (existing) {
    existing.email = email;
    if (displayName) existing.displayName = displayName;
    if (photoUrl) existing.photoUrl = photoUrl;
    existing.updatedAt = now;
    return { ...existing };
  }
  const created: DbUserRow = {
    id: nextMemUserId++,
    uid,
    email,
    displayName: displayName || email.split('@')[0] || 'Listener',
    photoUrl: photoUrl || null,
    walletAddress: null,
    utcBalance: 0,
    utcEarnedHost: 0,
    utcEarnedListener: 0,
    createdAt: now,
    updatedAt: now,
  };
  memUsersByUid.set(uid, created);
  memUsersById.set(created.id, created);
  return { ...created };
}

function memCreateChannel(input: CreateChannelInput): DbChannelRow {
  const now = new Date();
  const created: DbChannelRow = {
    id: nextMemChannelId++,
    channelCode: input.channelCode,
    hostUserId: input.hostUserId,
    hostName: input.hostName,
    title: input.title,
    genre: input.genre,
    platform: input.platform,
    playlistUrl: input.playlistUrl,
    embedUrl: input.embedUrl,
    description: input.description,
    discoveryMode: input.discoveryMode,
    networkSignature: input.networkSignature,
    networkLabel: input.networkLabel,
    bluetoothBeaconId: input.bluetoothBeaconId,
    bluetoothDeviceName: input.bluetoothDeviceName,
    isLive: true,
    isPlaying: true,
    currentTrackTitle: input.currentTrackTitle,
    playbackPositionSec: 0,
    curatorSplitPercent: input.curatorSplitPercent,
    activeListenerCount: 0,
    peakListenerCount: 0,
    totalUtcEarned: 0,
    createdAt: now,
    updatedAt: now,
  };
  memChannelsById.set(created.id, created);
  return { ...created };
}

function memListLiveChannels(filters?: {
  networkSignature?: string;
  bluetoothBeaconId?: string;
}) {
  const live = Array.from(memChannelsById.values())
    .filter((ch) => ch.isLive)
    .sort((a, b) => {
      if (b.activeListenerCount !== a.activeListenerCount) {
        return b.activeListenerCount - a.activeListenerCount;
      }
      return (b.updatedAt?.getTime() || 0) - (a.updatedAt?.getTime() || 0);
    });

  return live.map((ch) => {
    const host = memUsersById.get(ch.hostUserId);
    const sameNetwork =
      Boolean(filters?.networkSignature) && ch.networkSignature === filters?.networkSignature;
    const bluetoothMatch =
      Boolean(filters?.bluetoothBeaconId) &&
      Boolean(ch.bluetoothBeaconId) &&
      ch.bluetoothBeaconId!.toLowerCase() === filters!.bluetoothBeaconId!.toLowerCase();

    return {
      id: ch.id,
      channelCode: ch.channelCode,
      hostUserId: ch.hostUserId,
      hostUid: host?.uid || `local-host-${ch.hostUserId}`,
      hostName: ch.hostName,
      title: ch.title,
      genre: ch.genre,
      platform: ch.platform,
      playlistUrl: ch.playlistUrl,
      embedUrl: ch.embedUrl,
      description: ch.description,
      discoveryMode: ch.discoveryMode,
      networkSignature: ch.networkSignature,
      networkLabel: ch.networkLabel,
      bluetoothBeaconId: ch.bluetoothBeaconId,
      bluetoothDeviceName: ch.bluetoothDeviceName,
      isLive: ch.isLive,
      isPlaying: ch.isPlaying,
      currentTrackTitle: ch.currentTrackTitle,
      playbackPositionSec: ch.playbackPositionSec,
      curatorSplitPercent: ch.curatorSplitPercent,
      activeListenerCount: ch.activeListenerCount,
      peakListenerCount: ch.peakListenerCount,
      totalUtcEarned: ch.totalUtcEarned,
      createdAt: ch.createdAt,
      isSameWifiOrNetwork: sameNetwork,
      isBluetoothNearby: bluetoothMatch,
    };
  });
}

// ============================================================================
// Public Database API (Cloud SQL Primary + Seamless In-Memory Fallback)
// ============================================================================
export async function getOrCreateUser(
  uid: string,
  email: string,
  displayName?: string | null,
  photoUrl?: string | null
) {
  return runWithDbFallback(
    'user upsert',
    async () => {
      const result = await db
        .insert(users)
        .values({
          uid,
          email,
          displayName: displayName || email.split('@')[0] || 'Listener',
          photoUrl: photoUrl || null,
        })
        .onConflictDoUpdate({
          target: users.uid,
          set: {
            email,
            ...(displayName ? { displayName } : {}),
            ...(photoUrl ? { photoUrl } : {}),
            updatedAt: new Date(),
          },
        })
        .returning();
      return result[0];
    },
    () => memGetOrCreateUser(uid, email, displayName, photoUrl)
  );
}

export async function getUserByUid(uid: string) {
  return runWithDbFallback(
    'fetch user by uid',
    async () => {
      const rows = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
      return rows[0] || null;
    },
    () => {
      const existing = memUsersByUid.get(uid);
      return existing ? { ...existing } : null;
    }
  );
}

export async function createChannelRecord(input: CreateChannelInput) {
  return runWithDbFallback(
    'create channel',
    async () => {
      const rows = await db
        .insert(channels)
        .values({
          channelCode: input.channelCode,
          hostUserId: input.hostUserId,
          hostName: input.hostName,
          title: input.title,
          genre: input.genre,
          platform: input.platform,
          playlistUrl: input.playlistUrl,
          embedUrl: input.embedUrl,
          description: input.description,
          discoveryMode: input.discoveryMode,
          networkSignature: input.networkSignature,
          networkLabel: input.networkLabel,
          bluetoothBeaconId: input.bluetoothBeaconId,
          bluetoothDeviceName: input.bluetoothDeviceName,
          isLive: true,
          isPlaying: true,
          currentTrackTitle: input.currentTrackTitle,
          playbackPositionSec: 0,
          curatorSplitPercent: input.curatorSplitPercent,
          activeListenerCount: 0,
          peakListenerCount: 0,
          totalUtcEarned: 0,
        })
        .returning();
      return rows[0];
    },
    () => memCreateChannel(input)
  );
}

export async function listLiveChannels(filters?: {
  networkSignature?: string;
  bluetoothBeaconId?: string;
}) {
  return runWithDbFallback(
    'list live channels',
    async () => {
      const allLive = await db
        .select({
          id: channels.id,
          channelCode: channels.channelCode,
          hostUserId: channels.hostUserId,
          hostUid: users.uid,
          hostName: channels.hostName,
          title: channels.title,
          genre: channels.genre,
          platform: channels.platform,
          playlistUrl: channels.playlistUrl,
          embedUrl: channels.embedUrl,
          description: channels.description,
          discoveryMode: channels.discoveryMode,
          networkSignature: channels.networkSignature,
          networkLabel: channels.networkLabel,
          bluetoothBeaconId: channels.bluetoothBeaconId,
          bluetoothDeviceName: channels.bluetoothDeviceName,
          isLive: channels.isLive,
          isPlaying: channels.isPlaying,
          currentTrackTitle: channels.currentTrackTitle,
          playbackPositionSec: channels.playbackPositionSec,
          curatorSplitPercent: channels.curatorSplitPercent,
          activeListenerCount: channels.activeListenerCount,
          peakListenerCount: channels.peakListenerCount,
          totalUtcEarned: channels.totalUtcEarned,
          createdAt: channels.createdAt,
        })
        .from(channels)
        .innerJoin(users, eq(channels.hostUserId, users.id))
        .where(eq(channels.isLive, true))
        .orderBy(desc(channels.activeListenerCount), desc(channels.updatedAt));

      return allLive.map((ch) => {
        const sameNetwork =
          Boolean(filters?.networkSignature) && ch.networkSignature === filters?.networkSignature;
        const bluetoothMatch =
          Boolean(filters?.bluetoothBeaconId) &&
          Boolean(ch.bluetoothBeaconId) &&
          ch.bluetoothBeaconId!.toLowerCase() === filters!.bluetoothBeaconId!.toLowerCase();
        return {
          ...ch,
          isSameWifiOrNetwork: sameNetwork,
          isBluetoothNearby: bluetoothMatch,
        };
      });
    },
    () => memListLiveChannels(filters)
  );
}

export async function getChannelById(channelId: number) {
  return runWithDbFallback(
    'get channel by id',
    async () => {
      const rows = await db
        .select({
          id: channels.id,
          channelCode: channels.channelCode,
          hostUserId: channels.hostUserId,
          hostUid: users.uid,
          hostName: channels.hostName,
          title: channels.title,
          genre: channels.genre,
          platform: channels.platform,
          playlistUrl: channels.playlistUrl,
          embedUrl: channels.embedUrl,
          description: channels.description,
          discoveryMode: channels.discoveryMode,
          networkSignature: channels.networkSignature,
          networkLabel: channels.networkLabel,
          bluetoothBeaconId: channels.bluetoothBeaconId,
          bluetoothDeviceName: channels.bluetoothDeviceName,
          isLive: channels.isLive,
          isPlaying: channels.isPlaying,
          currentTrackTitle: channels.currentTrackTitle,
          playbackPositionSec: channels.playbackPositionSec,
          curatorSplitPercent: channels.curatorSplitPercent,
          activeListenerCount: channels.activeListenerCount,
          peakListenerCount: channels.peakListenerCount,
          totalUtcEarned: channels.totalUtcEarned,
        })
        .from(channels)
        .innerJoin(users, eq(channels.hostUserId, users.id))
        .where(eq(channels.id, channelId))
        .limit(1);
      return rows[0] || null;
    },
    () => {
      const ch = memChannelsById.get(channelId);
      if (!ch) return null;
      const host = memUsersById.get(ch.hostUserId);
      return {
        id: ch.id,
        channelCode: ch.channelCode,
        hostUserId: ch.hostUserId,
        hostUid: host?.uid || `local-host-${ch.hostUserId}`,
        hostName: ch.hostName,
        title: ch.title,
        genre: ch.genre,
        platform: ch.platform,
        playlistUrl: ch.playlistUrl,
        embedUrl: ch.embedUrl,
        description: ch.description,
        discoveryMode: ch.discoveryMode,
        networkSignature: ch.networkSignature,
        networkLabel: ch.networkLabel,
        bluetoothBeaconId: ch.bluetoothBeaconId,
        bluetoothDeviceName: ch.bluetoothDeviceName,
        isLive: ch.isLive,
        isPlaying: ch.isPlaying,
        currentTrackTitle: ch.currentTrackTitle,
        playbackPositionSec: ch.playbackPositionSec,
        curatorSplitPercent: ch.curatorSplitPercent,
        activeListenerCount: ch.activeListenerCount,
        peakListenerCount: ch.peakListenerCount,
        totalUtcEarned: ch.totalUtcEarned,
      };
    }
  );
}

export async function updateChannelPlayback(
  channelId: number,
  hostUserId: number,
  updates: {
    isPlaying?: boolean;
    currentTrackTitle?: string;
    playbackPositionSec?: number;
    isLive?: boolean;
    bluetoothBeaconId?: string | null;
    bluetoothDeviceName?: string | null;
    networkSignature?: string;
    networkLabel?: string;
  }
) {
  return runWithDbFallback(
    'update channel playback',
    async () => {
      const rows = await db
        .update(channels)
        .set({
          ...updates,
          updatedAt: new Date(),
        })
        .where(and(eq(channels.id, channelId), eq(channels.hostUserId, hostUserId)))
        .returning();
      return rows[0] || null;
    },
    () => {
      const ch = memChannelsById.get(channelId);
      if (!ch || ch.hostUserId !== hostUserId) return null;
      Object.assign(ch, updates, { updatedAt: new Date() });
      return { ...ch };
    }
  );
}

export async function syncChannelListenerCount(channelId: number, activeCount: number) {
  return runWithDbFallback(
    'sync listener count',
    async () => {
      const rows = await db
        .update(channels)
        .set({
          activeListenerCount: activeCount,
          peakListenerCount: sql`GREATEST(${channels.peakListenerCount}, ${activeCount})`,
          updatedAt: new Date(),
        })
        .where(eq(channels.id, channelId))
        .returning();
      return rows[0] || null;
    },
    () => {
      const ch = memChannelsById.get(channelId);
      if (!ch) return null;
      ch.activeListenerCount = activeCount;
      ch.peakListenerCount = Math.max(ch.peakListenerCount, activeCount);
      ch.updatedAt = new Date();
      return { ...ch };
    }
  );
}

export async function upsertChannelListenerPresence(
  channelId: number,
  userId: number,
  connectionMode: 'wifi_network' | 'bluetooth',
  isActive: boolean
) {
  return runWithDbFallback(
    'update listener presence',
    async () => {
      const existing = await db
        .select()
        .from(channelListeners)
        .where(and(eq(channelListeners.channelId, channelId), eq(channelListeners.userId, userId)))
        .limit(1);

      if (existing[0]) {
        const updated = await db
          .update(channelListeners)
          .set({
            connectionMode,
            isActive,
            lastHeartbeatAt: new Date(),
          })
          .where(eq(channelListeners.id, existing[0].id))
          .returning();
        return updated[0];
      }

      const inserted = await db
        .insert(channelListeners)
        .values({
          channelId,
          userId,
          connectionMode,
          isActive,
        })
        .returning();
      return inserted[0];
    },
    () => {
      const key = `${channelId}:${userId}`;
      const now = new Date();
      const existing = memListenersByKey.get(key);
      if (existing) {
        existing.connectionMode = connectionMode;
        existing.isActive = isActive;
        existing.lastHeartbeatAt = now;
        return { ...existing };
      }
      const created: DbChannelListenerRow = {
        id: nextMemListenerId++,
        channelId,
        userId,
        connectionMode,
        isActive,
        joinedAt: now,
        lastHeartbeatAt: now,
      };
      memListenersByKey.set(key, created);
      return { ...created };
    }
  );
}

export async function recordCrowdUtcPayout(params: {
  channelId: number;
  hostUserId: number;
  listenerUserIds: number[];
  concurrentListeners: number;
  multiplier: number;
  hostUtcAmount: number;
  perListenerUtcAmount: number;
  txHash: string;
}) {
  return runWithDbFallback(
    'record crowd UTC payout',
    async () => {
      const totalChannelMint =
        params.hostUtcAmount + params.perListenerUtcAmount * params.listenerUserIds.length;

      await db.transaction(async (tx) => {
        if (params.hostUtcAmount > 0) {
          await tx
            .update(users)
            .set({
              utcBalance: sql`${users.utcBalance} + ${params.hostUtcAmount}`,
              utcEarnedHost: sql`${users.utcEarnedHost} + ${params.hostUtcAmount}`,
              updatedAt: new Date(),
            })
            .where(eq(users.id, params.hostUserId));

          await tx.insert(utcRewardLedger).values({
            channelId: params.channelId,
            recipientUserId: params.hostUserId,
            role: 'host',
            concurrentListeners: params.concurrentListeners,
            multiplier: params.multiplier,
            utcAmount: params.hostUtcAmount,
            txHash: params.txHash,
          });
        }

        if (params.perListenerUtcAmount > 0 && params.listenerUserIds.length > 0) {
          for (const listenerId of params.listenerUserIds) {
            await tx
              .update(users)
              .set({
                utcBalance: sql`${users.utcBalance} + ${params.perListenerUtcAmount}`,
                utcEarnedListener: sql`${users.utcEarnedListener} + ${params.perListenerUtcAmount}`,
                updatedAt: new Date(),
              })
              .where(eq(users.id, listenerId));

            await tx.insert(utcRewardLedger).values({
              channelId: params.channelId,
              recipientUserId: listenerId,
              role: 'listener',
              concurrentListeners: params.concurrentListeners,
              multiplier: params.multiplier,
              utcAmount: params.perListenerUtcAmount,
              txHash: params.txHash,
            });
          }
        }

        await tx
          .update(channels)
          .set({
            totalUtcEarned: sql`${channels.totalUtcEarned} + ${totalChannelMint}`,
            updatedAt: new Date(),
          })
          .where(eq(channels.id, params.channelId));
      });
    },
    () => {
      const now = new Date();
      const totalChannelMint =
        params.hostUtcAmount + params.perListenerUtcAmount * params.listenerUserIds.length;

      if (params.hostUtcAmount > 0) {
        const host = memUsersById.get(params.hostUserId);
        if (host) {
          host.utcBalance = Number((host.utcBalance + params.hostUtcAmount).toFixed(4));
          host.utcEarnedHost = Number((host.utcEarnedHost + params.hostUtcAmount).toFixed(4));
          host.updatedAt = now;
        }
        memRewards.unshift({
          id: nextMemRewardId++,
          channelId: params.channelId,
          recipientUserId: params.hostUserId,
          role: 'host',
          concurrentListeners: params.concurrentListeners,
          multiplier: params.multiplier,
          utcAmount: params.hostUtcAmount,
          txHash: params.txHash,
          createdAt: now,
        });
      }

      if (params.perListenerUtcAmount > 0 && params.listenerUserIds.length > 0) {
        for (const listenerId of params.listenerUserIds) {
          const listener = memUsersById.get(listenerId);
          if (listener) {
            listener.utcBalance = Number((listener.utcBalance + params.perListenerUtcAmount).toFixed(4));
            listener.utcEarnedListener = Number(
              (listener.utcEarnedListener + params.perListenerUtcAmount).toFixed(4)
            );
            listener.updatedAt = now;
          }
          memRewards.unshift({
            id: nextMemRewardId++,
            channelId: params.channelId,
            recipientUserId: listenerId,
            role: 'listener',
            concurrentListeners: params.concurrentListeners,
            multiplier: params.multiplier,
            utcAmount: params.perListenerUtcAmount,
            txHash: params.txHash,
            createdAt: now,
          });
        }
      }

      const ch = memChannelsById.get(params.channelId);
      if (ch) {
        ch.totalUtcEarned = Number((ch.totalUtcEarned + totalChannelMint).toFixed(4));
        ch.updatedAt = now;
      }

      if (memRewards.length > 200) {
        memRewards.length = 200;
      }
    }
  );
}

export async function getRecentRewardsForUser(userId: number, limit = 15) {
  return runWithDbFallback(
    'fetch recent UTC rewards',
    async () => {
      return await db
        .select({
          id: utcRewardLedger.id,
          channelId: utcRewardLedger.channelId,
          channelTitle: channels.title,
          role: utcRewardLedger.role,
          concurrentListeners: utcRewardLedger.concurrentListeners,
          multiplier: utcRewardLedger.multiplier,
          utcAmount: utcRewardLedger.utcAmount,
          txHash: utcRewardLedger.txHash,
          createdAt: utcRewardLedger.createdAt,
        })
        .from(utcRewardLedger)
        .innerJoin(channels, eq(utcRewardLedger.channelId, channels.id))
        .where(or(eq(utcRewardLedger.recipientUserId, userId), eq(channels.hostUserId, userId)))
        .orderBy(desc(utcRewardLedger.createdAt))
        .limit(limit);
    },
    () => {
      const results = [];
      for (const row of memRewards) {
        const ch = memChannelsById.get(row.channelId);
        if (!ch) continue;
        if (row.recipientUserId === userId || ch.hostUserId === userId) {
          results.push({
            id: row.id,
            channelId: row.channelId,
            channelTitle: ch.title,
            role: row.role,
            concurrentListeners: row.concurrentListeners,
            multiplier: row.multiplier,
            utcAmount: row.utcAmount,
            txHash: row.txHash,
            createdAt: row.createdAt,
          });
          if (results.length >= limit) break;
        }
      }
      return results;
    }
  );
}
