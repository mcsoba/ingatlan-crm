// Mentés visszatöltése egy Supabase-projektbe (a full-backup.mjs vagy a szerver napi mentésének fájljából).
//
//   node scripts/restore-backup.mjs <mentés.json.gz> --env <célprojekt .env fájlja>            ← próba, NEM ír
//   node scripts/restore-backup.mjs <mentés.json.gz> --env <...> --files <fajlok mappa> --apply  ← visszatöltés
//
// A célprojektben előbb a sémának (supabase/migrations) le kell futnia.
// Ha a célban már vannak adatok (vagy a cél = a mentés forrása), a --overwrite is kell: ilyenkor a
// mentésben szereplő sorok felülírják az azonos azonosítójúakat, a mentésben nem szereplő sorok
// megmaradnak (semmit nem töröl).
// Fiókok: azonos azonosítóval jönnek létre, véletlen jelszóval → mindenki „Elfelejtett jelszó”-val lép be.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { gunzipSync } from "node:zlib";
import { createClient } from "@supabase/supabase-js";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const arg = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const file = args.find((a, i) => !a.startsWith("--") && !(i > 0 && args[i - 1].startsWith("--") && ["--env", "--files"].includes(args[i - 1])));
const envFile = arg("--env");
if (!file || !envFile) {
  console.error("Használat: node scripts/restore-backup.mjs <mentés.json.gz> --env <.env fájl> [--files <mappa>] [--apply] [--overwrite]");
  process.exit(2);
}
const APPLY = flag("--apply"), OVERWRITE = flag("--overwrite"), filesDir = arg("--files");

const env = Object.fromEntries(
  fs.readFileSync(path.resolve(root, envFile), "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim().replace(/^"|"$/g, "")]),
);
const url = env.NEXT_PUBLIC_SUPABASE_URL, key = env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error(`Hiányzik a NEXT_PUBLIC_SUPABASE_URL vagy a SUPABASE_SERVICE_ROLE_KEY (${envFile})`);
const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

const backup = JSON.parse(gunzipSync(fs.readFileSync(file)).toString("utf8"));
const tables = backup.tables ?? {};
const users = backup.auth_users ?? [];
const storageFiles = backup.storage_files ?? [];
const safe = (p) => p.split("/").map((s) => s.replace(/[<>:"\\|?*]/g, "_")).join(path.sep);

async function targetSpec() {
  const res = await fetch(`${url}/rest/v1/`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
  if (!res.ok) throw new Error(`Célprojekt táblalistája: ${res.status}`);
  return (await res.json()).definitions ?? {};
}

async function check() {
  console.log(`Mentés: ${file}\n  készült ${backup.created_at}, forrás ${backup.source ?? "?"}, formátum ${backup.format}`);
  console.log(`  ${Object.keys(tables).length} tábla, ${Object.values(tables).reduce((s, r) => s + r.length, 0)} sor, ${users.length} fiók, ${storageFiles.length} fájl`);
  console.log(`Cél: ${url}${backup.source === url ? "  (UGYANAZ, mint a forrás!)" : ""}`);
  const spec = await targetSpec();
  const problems = [];
  let nonEmpty = 0;
  for (const [t, rows] of Object.entries(tables)) {
    if (!rows.length) continue;
    if (!spec[t]) { problems.push(`hiányzó tábla: ${t} (${rows.length} sor) — lefutott minden migráció?`); continue; }
    const cols = new Set(Object.keys(spec[t].properties ?? {}));
    const missing = [...new Set(rows.flatMap((r) => Object.keys(r)))].filter((c) => !cols.has(c));
    if (missing.length) problems.push(`${t}: a célban hiányzó oszlop(ok): ${missing.join(", ")}`);
    const { count } = await db.from(t).select("*", { count: "exact", head: true });
    if (count) nonEmpty++;
  }
  if (filesDir) {
    const absent = storageFiles.filter((f) => !fs.existsSync(path.join(filesDir, f.bucket, safe(f.path))));
    if (absent.length) problems.push(`${absent.length} fájl nincs meg a(z) ${filesDir} mappában (pl. ${absent[0].bucket}/${absent[0].path})`);
  }
  for (const p of problems) console.log(`  ! ${p}`);
  if (nonEmpty) console.log(`  ! A célban ${nonEmpty} táblában már van adat.`);
  if (!problems.length) console.log("  Szerkezet rendben: minden tábla és oszlop megvan a célban.");
  return { problems, nonEmpty };
}

async function restoreUsers() {
  let created = 0, existed = 0;
  for (const u of users) {
    const { data } = await db.auth.admin.getUserById(u.id);
    if (data?.user) { existed++; continue; }
    const { error } = await db.auth.admin.createUser({
      id: u.id, email: u.email, phone: u.phone || undefined, email_confirm: true,
      password: crypto.randomBytes(24).toString("base64url"),
      user_metadata: u.user_metadata ?? {}, app_metadata: u.app_metadata ?? {},
    });
    if (error) throw new Error(`Fiók ${u.email}: ${error.message}`);
    created++;
  }
  console.log(`Fiókok: ${created} létrehozva, ${existed} már megvolt`);
}

// Idegen kulcsok miatt a táblák sorrendje nem ismert → több körben próbálkozunk; ami egy körben
// nem megy be (még hiányzik a hivatkozott sor), a következőben újra próbálkozik.
async function restoreTables() {
  let pending = Object.entries(tables).filter(([, r]) => r.length).map(([t, rows]) => ({ t, rows }));
  for (let pass = 1; pending.length && pass <= 12; pass++) {
    const next = [];
    for (const { t, rows } of pending) {
      const left = [];
      for (let i = 0; i < rows.length; i += 500) {
        const chunk = rows.slice(i, i + 500);
        const { error } = await db.from(t).upsert(chunk, { defaultToNull: false });
        if (!error) continue;
        for (const r of chunk) { // a hibás csomagot soronként
          const { error: e } = await db.from(t).upsert(r, { defaultToNull: false });
          if (e) left.push({ r, e: e.message });
        }
      }
      if (left.length) next.push({ t, rows: left.map((x) => x.r), lastError: left[0].e });
    }
    const before = pending.reduce((s, p) => s + p.rows.length, 0), after = next.reduce((s, p) => s + p.rows.length, 0);
    console.log(`  ${pass}. kör: ${before - after} sor betöltve, ${after} vár`);
    if (after === before) { pending = next; break; }
    pending = next;
  }
  for (const p of pending) console.log(`  ! ${p.t}: ${p.rows.length} sor nem tölthető be — ${p.lastError}`);
  return pending.length === 0;
}

async function restoreFiles() {
  const { data: existing } = await db.storage.listBuckets();
  const have = new Set((existing ?? []).map((b) => b.id));
  for (const b of backup.storage_buckets ?? [...new Set(storageFiles.map((f) => f.bucket))].map((id) => ({ id, public: false }))) {
    if (!have.has(b.id)) await db.storage.createBucket(b.id, { public: !!b.public });
  }
  let ok = 0, fail = 0;
  for (const f of storageFiles) {
    const local = path.join(filesDir, f.bucket, safe(f.path));
    if (!fs.existsSync(local)) { fail++; continue; }
    const { error } = await db.storage.from(f.bucket).upload(f.path, fs.readFileSync(local), { upsert: true });
    if (error) { fail++; console.log(`  ! ${f.bucket}/${f.path}: ${error.message}`); } else ok++;
  }
  console.log(`Fájlok: ${ok} feltöltve${fail ? `, ${fail} HIBA` : ""}`);
}

const { problems, nonEmpty } = await check();
if (!APPLY) {
  console.log("\nPróbafuttatás volt, semmi nem íródott. Visszatöltéshez: --apply");
  process.exit(problems.length ? 1 : 0);
}
if (problems.length) { console.error("\nA fenti problémák miatt nem töltök vissza."); process.exit(1); }
if ((nonEmpty || backup.source === url) && !OVERWRITE) {
  console.error("\nA célban már van adat (vagy a cél a forrás). Ha biztosan felül akarod írni: --overwrite");
  process.exit(1);
}
console.log("\nVisszatöltés…");
await restoreUsers();
const tablesOk = await restoreTables();
if (filesDir) await restoreFiles();
console.log(tablesOk ? "\nKész." : "\nKész, de nem minden sor töltődött be (ld. fent).");
