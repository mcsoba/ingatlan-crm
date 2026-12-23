// Teljes mentés a Supabase-en KÍVÜLRE (pl. OneDrive-mappába): adatbázis + belépési fiókok + az összes
// feltöltött fájl. A szerver napi mentésétől független — akkor is működik, ha a Supabase-projekt
// elveszne, mert a másolat a gépen / felhőmappában van.
//
// Használat:
//   node scripts/full-backup.mjs [--env .env.bluegate] [--target "C:\...\OneDrive\Bluegate CRM mentés"]
//
// A célmappában:
//   adatbazis/<dátum>.json.gz   – minden tábla minden sora + fiókok + fájljegyzék (az utolsó 90 marad)
//   fajlok/<tároló>/<útvonal>   – a feltöltött fájlok tükre (csak az új / megváltozott töltődik le;
//                                 a Supabase-ben törölt fájl itt MEGMARAD, biztonsági okból)
//   mentes-naplo.txt            – minden futás egy sora
//   VISSZAALLITAS.txt           – mit kell kézzel újra beállítani + hogyan kell visszatölteni
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { createClient } from "@supabase/supabase-js";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const envFile = arg("--env") ?? (fs.existsSync(path.join(root, ".env.bluegate")) ? ".env.bluegate" : ".env.local");
const env = Object.fromEntries(
  fs.readFileSync(path.resolve(root, envFile), "utf8")
    .split(/\r?\n/)
    .filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim().replace(/^"|"$/g, "")]),
);
const url = env.NEXT_PUBLIC_SUPABASE_URL, key = env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error(`Hiányzik a NEXT_PUBLIC_SUPABASE_URL vagy a SUPABASE_SERVICE_ROLE_KEY (${envFile})`);
const oneDrive = process.env.OneDrive || path.join(os.homedir(), "OneDrive");
const target = arg("--target") ?? path.join(oneDrive, "Bluegate CRM mentés");
const KEEP = 90; // napi futásnál ~3 hónap
const SKIP_BUCKETS = new Set(["backups"]); // a szerver saját mentései — az adatbázis-mentés úgyis itt készül

const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const started = new Date();
const log = (s) => console.log(s);

async function listTables() {
  const res = await fetch(`${url}/rest/v1/`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
  if (!res.ok) throw new Error(`Táblalista: ${res.status}`);
  return Object.keys((await res.json()).definitions ?? {}).sort();
}

async function dumpTable(table) {
  const rows = [];
  let order = "id";
  for (let from = 0; ; from += 1000) {
    let q = db.from(table).select("*");
    if (order) q = q.order(order);
    const { data, error } = await q.range(from, from + 999);
    if (error) {
      if (order && from === 0) { order = null; from -= 1000; continue; }
      return { rows, error: error.message };
    }
    rows.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return { rows };
}

async function dumpUsers() {
  const users = [];
  for (let page = 1; ; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw new Error(`Fiókok: ${error.message}`);
    for (const u of data.users) {
      users.push({
        id: u.id, email: u.email, phone: u.phone, created_at: u.created_at, last_sign_in_at: u.last_sign_in_at,
        email_confirmed_at: u.email_confirmed_at, user_metadata: u.user_metadata, app_metadata: u.app_metadata,
      });
    }
    if (data.users.length < 1000) break;
  }
  return users;
}

async function listFiles() {
  const files = [];
  const { data: buckets, error } = await db.storage.listBuckets();
  if (error) throw new Error(`Tárolók: ${error.message}`);
  async function walk(bucket, prefix) {
    for (let offset = 0; ; offset += 1000) {
      const { data, error: e } = await db.storage.from(bucket).list(prefix, { limit: 1000, offset });
      if (e) throw new Error(`${bucket}/${prefix}: ${e.message}`);
      for (const f of data ?? []) {
        const p = prefix ? `${prefix}/${f.name}` : f.name;
        if (f.id) files.push({ bucket, path: p, size: Number(f.metadata?.size ?? 0), updated_at: f.updated_at ?? null });
        else await walk(bucket, p);
      }
      if (!data || data.length < 1000) break;
    }
  }
  for (const b of buckets ?? []) if (!SKIP_BUCKETS.has(b.id)) await walk(b.id, "");
  return { files, buckets: (buckets ?? []).map((b) => ({ id: b.id, public: b.public })) };
}

// Windows-on tiltott karakterek a fájlnevekben → csere (a jegyzékben az eredeti útvonal marad)
const safe = (p) => p.split("/").map((s) => s.replace(/[<>:"\\|?*]/g, "_")).join(path.sep);

async function main() {
  fs.mkdirSync(path.join(target, "adatbazis"), { recursive: true });
  fs.mkdirSync(path.join(target, "fajlok"), { recursive: true });

  // 1) adatbázis
  const tables = await listTables();
  const out = {}, counts = {}, errors = {};
  for (const t of tables) {
    const { rows, error } = await dumpTable(t);
    out[t] = rows; counts[t] = rows.length;
    if (error) errors[t] = error;
  }
  const users = await dumpUsers();
  const { files, buckets } = await listFiles();
  const payload = {
    created_at: started.toISOString(), format: 2, source: url, counts, errors,
    tables: out, auth_users: users, storage_files: files, storage_buckets: buckets,
  };
  const stamp = started.toISOString().slice(0, 10);
  const dbFile = path.join(target, "adatbazis", `${stamp}.json.gz`);
  fs.writeFileSync(dbFile, gzipSync(Buffer.from(JSON.stringify(payload))));
  const rows = Object.values(counts).reduce((s, n) => s + n, 0);
  log(`Adatbázis: ${tables.length} tábla, ${rows} sor, ${users.length} fiók → ${dbFile}`);
  if (Object.keys(errors).length) log(`  Hibás táblák: ${JSON.stringify(errors)}`);

  // régi adatbázis-mentések törlése (az utolsó KEEP marad)
  const old = fs.readdirSync(path.join(target, "adatbazis")).filter((f) => f.endsWith(".json.gz")).sort().reverse().slice(KEEP);
  for (const f of old) fs.unlinkSync(path.join(target, "adatbazis", f));

  // 2) fájlok — csak az új / eltérő méretű
  let downloaded = 0, bytes = 0, failed = 0;
  for (const f of files) {
    const local = path.join(target, "fajlok", f.bucket, safe(f.path));
    if (fs.existsSync(local) && fs.statSync(local).size === f.size) continue;
    const { data, error } = await db.storage.from(f.bucket).download(f.path);
    if (error || !data) { failed++; log(`  Nem sikerült: ${f.bucket}/${f.path} (${error?.message})`); continue; }
    const buf = Buffer.from(await data.arrayBuffer());
    fs.mkdirSync(path.dirname(local), { recursive: true });
    fs.writeFileSync(local, buf);
    downloaded++; bytes += buf.length;
  }
  log(`Fájlok: ${files.length} a tárolókban, ${downloaded} új/változott letöltve (${(bytes / 1048576).toFixed(1)} MB)${failed ? `, ${failed} HIBA` : ""}`);

  writeRestoreNotes();
  const ok = !Object.keys(errors).length && !failed;
  const line = `${started.toISOString()}  ${ok ? "OK  " : "HIBA"}  ${tables.length} tábla, ${rows} sor, ${users.length} fiók, ${files.length} fájl (${downloaded} új)\n`;
  fs.appendFileSync(path.join(target, "mentes-naplo.txt"), line);
  if (!ok) process.exitCode = 1;
}

function writeRestoreNotes() {
  const p = path.join(target, "VISSZAALLITAS.txt");
  fs.writeFileSync(p, `BLUEGATE CRM — MENTÉS ÉS VISSZAÁLLÍTÁS
=====================================

Ez a mappa a Bluegate CRM (https://bluegate-crm.vercel.app) teljes adatmentése.
Naponta automatikusan frissül (Windows Feladatütemező: "Bluegate CRM mentés"; ha a gép ki volt
kapcsolva, a következő bekapcsoláskor pótolja),
kézzel is futtatható:  cd C:\\Users\\csmar\\IdeaProjects\\ingatlan-crm  &&  node scripts/full-backup.mjs

MI VAN BENNE
- adatbazis\\<dátum>.json.gz : minden tábla minden sora (ügyfelek, ingatlanok, üzletek, teendők,
  pénzügyek, cégek…), a belépési fiókok listája (jelszó nélkül) és a fájlok jegyzéke.
- fajlok\\ : minden feltöltött fájl (blokkok, számlák, cégdokumentumok, ingatlanfotók, logó).

MI NINCS BENNE (újraépítéskor kézzel kell beállítani)
- Jelszavak: visszaállítás után mindenki „Elfelejtett jelszó”-val állít újat.
- Adatbázis-szerkezet: a GitHub-repóban van (mcsoba/ingatlan-crm, bluegate branch,
  supabase/migrations/*.sql — sorrendben lefuttatva).
- Supabase-beállítások: Authentication → URL Configuration (Site URL: https://bluegate-crm.vercel.app,
  Redirect: https://bluegate-crm.vercel.app/** és http://localhost:3000/**); SMTP: smtp.resend.com:465,
  felhasználó "resend", jelszó = Resend API-kulcs, feladó crm@bghiroda.hu; a 6 magyar levélsablon
  (meghívó, jelszó-visszaállítás, regisztráció, magic link, e-mail-csere, újrahitelesítés).
- Vercel-beállítások (bluegate-crm projekt, production branch: bluegate, függvényrégió: arn1):
  NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, ANTHROPIC_API_KEY,
  NEXT_PUBLIC_APP_EDITION=private, NEXT_PUBLIC_SIMPLE_MODE=1, NEXT_PUBLIC_SITE_URL, CRON_SECRET,
  RESEND_API_KEY, RESEND_FROM_EMAIL, RESEND_REPLY_TO. A titkos kulcsok értéke szándékosan NINCS itt.
- Számlázz.hu Agent-kulcsok: a cégek adatlapján vannak (az adatbázis-mentésben benne vannak).

VISSZAÁLLÍTÁS (új vagy sérült Supabase-projektbe)
1. Új Supabase-projekt → SQL Editorban a migrációk sorban.
2. Új .env fájl a projekt URL-jével és service_role kulcsával (pl. .env.restore).
3. Próbafuttatás (semmit nem ír):
     node scripts/restore-backup.mjs "<ez a mappa>\\adatbazis\\<dátum>.json.gz" --env .env.restore
4. Éles visszatöltés fájlokkal együtt:
     node scripts/restore-backup.mjs "<...>.json.gz" --env .env.restore --files "<ez a mappa>\\fajlok" --apply
5. Fenti Supabase- és Vercel-beállítások, majd mindenki új jelszót kér.
`);
}

main().catch((e) => {
  const line = `${started.toISOString()}  HIBA  ${e instanceof Error ? e.message : String(e)}\n`;
  try { fs.mkdirSync(target, { recursive: true }); fs.appendFileSync(path.join(target, "mentes-naplo.txt"), line); } catch {}
  console.error(e);
  process.exit(1);
});
