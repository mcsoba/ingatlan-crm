import { gzipSync } from "node:zlib";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Adatbázis-mentés: az összes (PostgREST-en elérhető) tábla minden sora egy tömörített JSON-ba,
 * a privát „backups” tárolóba. Naponta egy fájl (az utolsó 30 marad) + havonta egy (12 marad).
 * Benne van a belépési fiókok listája (auth.users: id, e-mail, metaadatok — jelszó nélkül) és a
 * tárolók fájljainak jegyzéke (útvonal, méret). Maguk a feltöltött fájlok nincsenek benne — azokat
 * a `scripts/full-backup.mjs` tölti le a gépre (Supabase-en kívüli másolat).
 *
 * Visszaállítás: a fájl `tables` mezője táblánként a sorokat tartalmazza, ugyanabban az
 * alakban, ahogy az adatbázisban vannak (insert-tel visszatölthető).
 */
export const BACKUP_BUCKET = "backups";
const PAGE = 1000;
const KEEP_DAILY = 30;
const KEEP_MONTHLY = 12;

async function listTables(url: string, key: string): Promise<string[]> {
  const res = await fetch(`${url}/rest/v1/`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
  if (!res.ok) throw new Error(`Táblalista: ${res.status}`);
  const spec = (await res.json()) as { definitions?: Record<string, unknown> };
  return Object.keys(spec.definitions ?? {}).sort();
}

async function dumpTable(db: SupabaseClient, table: string): Promise<{ rows: unknown[]; error?: string }> {
  const rows: unknown[] = [];
  // stabil lapozáshoz id szerint rendezünk; ha nincs id oszlop, rendezés nélkül
  let order: string | null = "id";
  for (let from = 0; ; from += PAGE) {
    let q = db.from(table).select("*");
    if (order) q = q.order(order);
    const { data, error } = await q.range(from, from + PAGE - 1);
    if (error) {
      if (order && from === 0) {
        order = null;
        from -= PAGE;
        continue;
      }
      return { rows, error: error.message };
    }
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) break;
  }
  return { rows };
}

/** Belépési fiókok (jelszó-hash nélkül — azt a Supabase nem is adja ki). */
async function dumpAuthUsers(db: SupabaseClient) {
  const users: unknown[] = [];
  for (let page = 1; ; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) return { users, error: error.message };
    for (const u of data.users) {
      users.push({
        id: u.id,
        email: u.email,
        phone: u.phone,
        created_at: u.created_at,
        last_sign_in_at: u.last_sign_in_at,
        email_confirmed_at: u.email_confirmed_at,
        user_metadata: u.user_metadata,
        app_metadata: u.app_metadata,
      });
    }
    if (data.users.length < 1000) break;
  }
  return { users };
}

export type StorageFileEntry = { bucket: string; path: string; size: number; updated_at: string | null };

/** A tárolók fájljainak jegyzéke (a „backups” tároló kivételével). */
export async function listStorageFiles(db: SupabaseClient) {
  const files: StorageFileEntry[] = [];
  const { data: buckets, error } = await db.storage.listBuckets();
  if (error) return { files, error: error.message };
  async function walk(bucket: string, prefix: string) {
    for (let offset = 0; ; offset += 1000) {
      const { data, error: e } = await db.storage.from(bucket).list(prefix, { limit: 1000, offset });
      if (e) throw new Error(`${bucket}/${prefix}: ${e.message}`);
      for (const f of data ?? []) {
        const path = prefix ? `${prefix}/${f.name}` : f.name;
        if (f.id) files.push({ bucket, path, size: Number(f.metadata?.size ?? 0), updated_at: f.updated_at ?? null });
        else await walk(bucket, path);
      }
      if (!data || data.length < 1000) break;
    }
  }
  try {
    for (const b of buckets ?? []) if (b.id !== BACKUP_BUCKET) await walk(b.id, "");
  } catch (e) {
    return { files, error: e instanceof Error ? e.message : String(e) };
  }
  return { files };
}

async function ensureBucket(db: SupabaseClient) {
  const { data } = await db.storage.getBucket(BACKUP_BUCKET);
  if (!data) {
    const { error } = await db.storage.createBucket(BACKUP_BUCKET, { public: false });
    if (error && !/exists/i.test(error.message)) throw error;
  }
}

async function prune(db: SupabaseClient, folder: string, keep: number) {
  const { data } = await db.storage.from(BACKUP_BUCKET).list(folder, { sortBy: { column: "name", order: "desc" }, limit: 1000 });
  const old = (data ?? []).filter((f) => f.id).slice(keep).map((f) => `${folder}/${f.name}`);
  if (old.length) await db.storage.from(BACKUP_BUCKET).remove(old);
  return old.length;
}

export async function runBackup(db: SupabaseClient, url: string, serviceKey: string, now = new Date()) {
  const tables = await listTables(url, serviceKey);
  const out: Record<string, unknown[]> = {};
  const errors: Record<string, string> = {};
  const counts: Record<string, number> = {};
  for (const t of tables) {
    const { rows, error } = await dumpTable(db, t);
    out[t] = rows;
    counts[t] = rows.length;
    if (error) errors[t] = error;
  }
  const auth = await dumpAuthUsers(db);
  if (auth.error) errors["auth.users"] = auth.error;
  const storage = await listStorageFiles(db);
  if (storage.error) errors["storage"] = storage.error;
  const payload = {
    created_at: now.toISOString(),
    format: 2,
    counts,
    errors,
    tables: out,
    auth_users: auth.users,
    storage_files: storage.files,
  };
  const gz = gzipSync(Buffer.from(JSON.stringify(payload)));
  await ensureBucket(db);
  const day = now.toISOString().slice(0, 10);
  for (const path of [`daily/${day}.json.gz`, `monthly/${day.slice(0, 7)}.json.gz`]) {
    const { error } = await db.storage.from(BACKUP_BUCKET).upload(path, gz, { contentType: "application/gzip", upsert: true });
    if (error) throw error;
  }
  const pruned = (await prune(db, "daily", KEEP_DAILY)) + (await prune(db, "monthly", KEEP_MONTHLY));
  return {
    file: `daily/${day}.json.gz`,
    bytes: gz.length,
    tables: tables.length,
    rows: Object.values(counts).reduce((s, n) => s + n, 0),
    users: auth.users.length,
    files: storage.files.length,
    errors,
    pruned,
  };
}
