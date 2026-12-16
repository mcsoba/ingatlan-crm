"use client";

import { useState } from "react";
import { NEW_PERSON } from "@/lib/finance";


const ROLES = [
  { value: "owner", label: "Tulajdonos / tag" },
  { value: "director", label: "Ügyvezető" },
  { value: "employee", label: "Munkavállaló" },
  { value: "accountant", label: "Könyvelő" },
  { value: "other", label: "Egyéb" },
];

/**
 * Személy (tag) választó a kiadás / bevétel / törzs űrlapokhoz: a cég aktív személyei, plusz „+ Új tag”,
 * ami név- és szerepmezőt nyit — mentéskor a személy a cég adatlapjára is felkerül.
 */
export function PersonSelect({
  people,
  defaultValue = "",
  inputClass,
}: {
  people: { id: string; name: string }[];
  defaultValue?: string;
  inputClass: string;
}) {
  const [value, setValue] = useState(defaultValue);
  return (
    <div className="space-y-2">
      <select name="person_id" value={value} onChange={(e) => setValue(e.target.value)} className={inputClass}>
        <option value="">—</option>
        {people.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
        <option value={NEW_PERSON}>+ Új tag…</option>
      </select>
      {value === NEW_PERSON ? (
        <div className="grid gap-2 sm:grid-cols-2">
          <input name="new_person_name" required autoFocus placeholder="Név (pl. Kovács Péter)" className={inputClass} />
          <select name="new_person_role" defaultValue="owner" className={inputClass} aria-label="Szerep">
            {ROLES.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </select>
        </div>
      ) : null}
    </div>
  );
}
