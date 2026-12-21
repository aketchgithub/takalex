// SQLite-backed outbox store (expo-sqlite). Every query that lists rows is
// scoped to one user id, so a shared phone never shows or syncs another
// user's deliveries.
//
// Schema versions (PRAGMA user_version):
//   1  outbox: one row per delivery, with its photo of the whole load.
//   2  outbox_photos: the optional scale and close-up photos (change 5).
//      Upgrading only adds this table, so deliveries waiting on the phone
//      are kept as they are (with no optional photos).

import * as SQLite from "expo-sqlite";

import type {
  ExtraPhoto,
  ExtraPhotoKind,
  ExtraPhotoState,
  OutboxRow,
  OutboxStore,
  SyncState,
  SyncStep,
} from "@/lib/outbox/types";

const DATABASE_NAME = "takalex-outbox.db";
const SCHEMA_VERSION = 2;

type DbPhoto = {
  client_record_id: string;
  kind: ExtraPhotoKind;
  photo_uuid: string;
  photo_path: string | null;
  state: ExtraPhotoState;
};

type DbRow = {
  client_record_id: string;
  user_id: string;
  site_id: string;
  material_code: string;
  reported_weight_kg: string;
  captured_at: string;
  device_latitude: number | null;
  device_longitude: number | null;
  device_accuracy_m: number | null;
  photo_uuid: string;
  photo_path: string | null;
  sync_state: SyncState;
  sync_step: SyncStep;
  collection_id: string | null;
  attempt_count: number;
  last_error: string | null;
  created_at: string;
  updated_at: string;
  last_attempt_at: string | null;
  synced_at: string | null;
};

const COLUMNS = `client_record_id, user_id, site_id, material_code, reported_weight_kg,
  captured_at, device_latitude, device_longitude, device_accuracy_m, photo_uuid,
  photo_path, sync_state, sync_step, collection_id, attempt_count, last_error,
  created_at, updated_at, last_attempt_at, synced_at`;

async function migrate(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.execAsync("PRAGMA journal_mode = WAL;");
  const current = await db.getFirstAsync<{ user_version: number }>("PRAGMA user_version;");
  const version = current?.user_version ?? 0;
  if (version >= SCHEMA_VERSION) return;

  await db.withExclusiveTransactionAsync(async (txn) => {
    if (version < 1) {
      await txn.execAsync(`
      CREATE TABLE IF NOT EXISTS outbox (
        client_record_id   TEXT PRIMARY KEY NOT NULL,
        user_id            TEXT NOT NULL,
        site_id            TEXT NOT NULL,
        material_code      TEXT NOT NULL,
        reported_weight_kg TEXT NOT NULL,
        captured_at        TEXT NOT NULL,
        device_latitude    REAL,
        device_longitude   REAL,
        device_accuracy_m  REAL,
        photo_uuid         TEXT NOT NULL,
        photo_path         TEXT,
        sync_state         TEXT NOT NULL DEFAULT 'pending'
                           CHECK (sync_state IN ('pending', 'failed', 'synced')),
        sync_step          TEXT NOT NULL DEFAULT 'record'
                           CHECK (sync_step IN ('record', 'photo', 'evidence', 'done')),
        collection_id      TEXT,
        attempt_count      INTEGER NOT NULL DEFAULT 0,
        last_error         TEXT,
        created_at         TEXT NOT NULL,
        updated_at         TEXT NOT NULL,
        last_attempt_at    TEXT,
        synced_at          TEXT
      );
      CREATE INDEX IF NOT EXISTS outbox_user_state_idx ON outbox (user_id, sync_state);
    `);
    }
    if (version < 2) {
      await txn.execAsync(`
      CREATE TABLE IF NOT EXISTS outbox_photos (
        client_record_id TEXT NOT NULL,
        kind             TEXT NOT NULL CHECK (kind IN ('scale', 'closeup')),
        photo_uuid       TEXT NOT NULL,
        photo_path       TEXT,
        state            TEXT NOT NULL DEFAULT 'waiting'
                         CHECK (state IN ('waiting', 'uploaded', 'skipped')),
        PRIMARY KEY (client_record_id, kind)
      );
    `);
    }
    await txn.execAsync(`PRAGMA user_version = ${SCHEMA_VERSION};`);
  });
}

let databasePromise: Promise<SQLite.SQLiteDatabase> | null = null;

function getDatabase(): Promise<SQLite.SQLiteDatabase> {
  if (!databasePromise) {
    databasePromise = (async () => {
      const db = await SQLite.openDatabaseAsync(DATABASE_NAME);
      await migrate(db);
      return db;
    })().catch((error: unknown) => {
      databasePromise = null;
      throw error;
    });
  }
  return databasePromise;
}

function photoFromDb(photo: DbPhoto): ExtraPhoto {
  return { kind: photo.kind, photoUuid: photo.photo_uuid, photoPath: photo.photo_path, state: photo.state };
}

// The optional photos of these rows, keyed by client_record_id.
async function extraPhotosFor(
  db: SQLite.SQLiteDatabase,
  ids: string[],
): Promise<Map<string, ExtraPhoto[]>> {
  const byRow = new Map<string, ExtraPhoto[]>();
  if (ids.length === 0) return byRow;
  const placeholders = ids.map(() => "?").join(", ");
  const photos = await db.getAllAsync<DbPhoto>(
    `SELECT client_record_id, kind, photo_uuid, photo_path, state FROM outbox_photos
     WHERE client_record_id IN (${placeholders}) ORDER BY kind DESC`,
    ids,
  );
  for (const photo of photos) {
    const list = byRow.get(photo.client_record_id) ?? [];
    list.push(photoFromDb(photo));
    byRow.set(photo.client_record_id, list);
  }
  return byRow;
}

// Rows with their optional photos ("scale" before "closeup").
async function withExtras(db: SQLite.SQLiteDatabase, rows: DbRow[]): Promise<OutboxRow[]> {
  const extras = await extraPhotosFor(db, rows.map((row) => row.client_record_id));
  return rows.map((row) => fromDb(row, extras.get(row.client_record_id) ?? []));
}

function fromDb(row: DbRow, extraPhotos: ExtraPhoto[]): OutboxRow {
  return {
    clientRecordId: row.client_record_id,
    userId: row.user_id,
    siteId: row.site_id,
    materialCode: row.material_code,
    reportedWeightKg: row.reported_weight_kg,
    capturedAt: row.captured_at,
    deviceLatitude: row.device_latitude,
    deviceLongitude: row.device_longitude,
    deviceAccuracyM: row.device_accuracy_m,
    photoUuid: row.photo_uuid,
    photoPath: row.photo_path,
    extraPhotos,
    syncState: row.sync_state,
    syncStep: row.sync_step,
    collectionId: row.collection_id,
    attemptCount: row.attempt_count,
    lastError: row.last_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastAttemptAt: row.last_attempt_at,
    syncedAt: row.synced_at,
  };
}

export type NewOutboxRow = Pick<
  OutboxRow,
  | "clientRecordId"
  | "userId"
  | "siteId"
  | "materialCode"
  | "reportedWeightKg"
  | "capturedAt"
  | "deviceLatitude"
  | "deviceLongitude"
  | "deviceAccuracyM"
  | "photoUuid"
  | "photoPath"
> & { extraPhotos: { kind: ExtraPhotoKind; photoUuid: string; photoPath: string }[] };

// The delivery and its optional photos, together or not at all.
export async function insertOutboxRow(row: NewOutboxRow, at: string): Promise<void> {
  const db = await getDatabase();
  await db.withExclusiveTransactionAsync(async (txn) => {
    await txn.runAsync(
      `INSERT INTO outbox (client_record_id, user_id, site_id, material_code,
         reported_weight_kg, captured_at, device_latitude, device_longitude,
         device_accuracy_m, photo_uuid, photo_path, sync_state, sync_step,
         attempt_count, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'record', 0, ?, ?)`,
      [
        row.clientRecordId,
        row.userId,
        row.siteId,
        row.materialCode,
        row.reportedWeightKg,
        row.capturedAt,
        row.deviceLatitude,
        row.deviceLongitude,
        row.deviceAccuracyM,
        row.photoUuid,
        row.photoPath,
        at,
        at,
      ],
    );
    for (const extra of row.extraPhotos) {
      await txn.runAsync(
        `INSERT INTO outbox_photos (client_record_id, kind, photo_uuid, photo_path, state)
         VALUES (?, ?, ?, ?, 'waiting')`,
        [row.clientRecordId, extra.kind, extra.photoUuid, extra.photoPath],
      );
    }
  });
}

// All of one user's rows, newest first (for history / status screens).
export async function listOutboxRowsForUser(userId: string): Promise<OutboxRow[]> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<DbRow>(
    `SELECT ${COLUMNS} FROM outbox WHERE user_id = ? ORDER BY created_at DESC`,
    [userId],
  );
  return withExtras(db, rows);
}

// One user's rows that are not on the server yet (pending or failed),
// newest first.
export async function listUnsyncedRowsForUser(userId: string): Promise<OutboxRow[]> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<DbRow>(
    `SELECT ${COLUMNS} FROM outbox
     WHERE user_id = ? AND sync_state IN ('pending', 'failed')
     ORDER BY created_at DESC`,
    [userId],
  );
  return withExtras(db, rows);
}

export async function getOutboxRowForUser(
  userId: string,
  clientRecordId: string,
): Promise<OutboxRow | null> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<DbRow>(
    `SELECT ${COLUMNS} FROM outbox WHERE user_id = ? AND client_record_id = ?`,
    [userId, clientRecordId],
  );
  return row ? (await withExtras(db, [row]))[0] : null;
}

// Failed -> pending, so the next sync tries it again from its saved step.
// Returns false if the row is not this user's failed row.
export async function retryFailedRow(
  userId: string,
  clientRecordId: string,
  at: string,
): Promise<boolean> {
  const db = await getDatabase();
  const result = await db.runAsync(
    `UPDATE outbox SET sync_state = 'pending', updated_at = ?
     WHERE user_id = ? AND client_record_id = ? AND sync_state = 'failed'`,
    [at, userId, clientRecordId],
  );
  return result.changes === 1;
}

// Deletes this user's failed row (and its optional photos' rows) and returns
// every photo path it had (for the caller to delete after the row is gone).
// Null if there was no such failed row.
export async function deleteFailedRow(
  userId: string,
  clientRecordId: string,
): Promise<{ photoPaths: string[] } | null> {
  const db = await getDatabase();
  let deleted: { photoPaths: string[] } | null = null;
  await db.withExclusiveTransactionAsync(async (txn) => {
    const row = await txn.getFirstAsync<{ photo_path: string | null }>(
      `SELECT photo_path FROM outbox
       WHERE user_id = ? AND client_record_id = ? AND sync_state = 'failed'`,
      [userId, clientRecordId],
    );
    if (!row) return;
    const extras = await txn.getAllAsync<{ photo_path: string | null }>(
      `SELECT photo_path FROM outbox_photos WHERE client_record_id = ?`,
      [clientRecordId],
    );
    await txn.runAsync(`DELETE FROM outbox_photos WHERE client_record_id = ?`, [clientRecordId]);
    await txn.runAsync(
      `DELETE FROM outbox WHERE user_id = ? AND client_record_id = ? AND sync_state = 'failed'`,
      [userId, clientRecordId],
    );
    deleted = {
      photoPaths: [row.photo_path, ...extras.map((extra) => extra.photo_path)].filter(
        (path): path is string => Boolean(path),
      ),
    };
  });
  return deleted;
}

// Every photo path still referenced, for every user on this phone (photo
// cleanup must never delete another user's waiting photo).
export async function listPhotoReferences(): Promise<
  { clientRecordId: string; photoPath: string; syncState: SyncState }[]
> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<{
    client_record_id: string;
    photo_path: string;
    sync_state: SyncState;
  }>(`SELECT client_record_id, photo_path, sync_state FROM outbox WHERE photo_path IS NOT NULL
      UNION ALL
      SELECT p.client_record_id, p.photo_path, o.sync_state
      FROM outbox_photos AS p JOIN outbox AS o ON o.client_record_id = p.client_record_id
      WHERE p.photo_path IS NOT NULL`);
  return rows.map((row) => ({
    clientRecordId: row.client_record_id,
    photoPath: row.photo_path,
    syncState: row.sync_state,
  }));
}

async function run(sql: string, params: SQLite.SQLiteBindValue[]): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(sql, params);
}

export const sqliteOutboxStore: OutboxStore = {
  async listSyncable(userId) {
    const db = await getDatabase();
    const rows = await db.getAllAsync<DbRow>(
      `SELECT ${COLUMNS} FROM outbox
       WHERE user_id = ? AND sync_state = 'pending'
       ORDER BY created_at ASC`,
      [userId],
    );
    return withExtras(db, rows);
  },

  recordAttempt: (id, at) =>
    run(
      `UPDATE outbox SET attempt_count = attempt_count + 1, last_attempt_at = ?, updated_at = ?
       WHERE client_record_id = ?`,
      [at, at, id],
    ),

  saveProgress: (id, progress, at) =>
    run(
      `UPDATE outbox SET sync_step = ?, collection_id = ?, updated_at = ?
       WHERE client_record_id = ?`,
      [progress.syncStep, progress.collectionId, at, id],
    ),

  markRetryable: (id, reason, at) =>
    run(
      `UPDATE outbox SET sync_state = 'pending', last_error = ?, updated_at = ?
       WHERE client_record_id = ?`,
      [reason, at, id],
    ),

  markFailed: (id, reason, at) =>
    run(
      `UPDATE outbox SET sync_state = 'failed', last_error = ?, updated_at = ?
       WHERE client_record_id = ?`,
      [reason, at, id],
    ),

  markSynced: (id, at) =>
    run(
      `UPDATE outbox SET sync_state = 'synced', sync_step = 'done', last_error = NULL,
         synced_at = ?, updated_at = ?
       WHERE client_record_id = ?`,
      [at, at, id],
    ),

  async saveExtraPhotoState(id, kind, state, at) {
    const db = await getDatabase();
    await db.withExclusiveTransactionAsync(async (txn) => {
      await txn.runAsync(`UPDATE outbox_photos SET state = ? WHERE client_record_id = ? AND kind = ?`, [state, id, kind]);
      await txn.runAsync(`UPDATE outbox SET updated_at = ? WHERE client_record_id = ?`, [at, id]);
    });
  },

  async clearPhotoPaths(id, at) {
    const db = await getDatabase();
    await db.withExclusiveTransactionAsync(async (txn) => {
      await txn.runAsync(`UPDATE outbox_photos SET photo_path = NULL WHERE client_record_id = ?`, [id]);
      await txn.runAsync(`UPDATE outbox SET photo_path = NULL, updated_at = ? WHERE client_record_id = ?`, [at, id]);
    });
  },
};
