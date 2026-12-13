/**
 * Diff of two report configurations (sections, styling, language). Pure: no I/O, so the
 * controller and the spec call the same code.
 *
 * A section is matched by its type and title, and the Nth section with that pair matches the Nth
 * on the other side. A section whose title was renamed therefore reads as removed plus added,
 * and a reordering is not reported at all: the sections still match.
 *
 * Inside a matched section the text, comment and configuration are flattened to dotted paths.
 * A series inserted at the front of a list shifts the index of every later one, so it shows as
 * a change to each of them. That is a limit of the flat view, not a bug in the match.
 */

export interface ConfigurationSnapshotLike {
  sections: ReadonlyArray<SectionLike>;
  styling?: unknown;
  language?: string | null;
}

interface SectionLike {
  type: string;
  title?: string | null;
  text?: unknown;
  comment?: unknown;
  config?: unknown;
}

export interface FieldChange {
  path: string;
  from: unknown;
  to: unknown;
}

export interface SectionDiff {
  change: 'added' | 'removed' | 'changed';
  type: string;
  title: string | null;
  /** Filled for `changed` only. */
  fields: FieldChange[];
}

export interface ConfigurationDiff {
  language: { from: string | null; to: string | null } | null;
  styling: FieldChange[];
  sections: SectionDiff[];
  /** Sections identical on both sides. */
  unchanged: number;
}

function flatten(value: unknown, prefix = '', out = new Map<string, unknown>()): Map<string, unknown> {
  if (value !== null && typeof value === 'object') {
    const isArray = Array.isArray(value);
    const entries: Array<[string, unknown]> = isArray
      ? value.map((v, i) => [`[${i}]`, v] as [string, unknown])
      : Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) {
      out.set(prefix, isArray ? [] : {});
      return out;
    }
    for (const [key, child] of entries) {
      const path = isArray ? `${prefix}${key}` : prefix ? `${prefix}.${key}` : key;
      flatten(child, path, out);
    }
    return out;
  }
  out.set(prefix, value);
  return out;
}

function fieldChanges(before: unknown, after: unknown): FieldChange[] {
  const a = flatten(before);
  const b = flatten(after);
  const paths = [...new Set([...a.keys(), ...b.keys()])].sort();
  const changes: FieldChange[] = [];
  for (const path of paths) {
    const from = a.get(path);
    const to = b.get(path);
    if (JSON.stringify(from) !== JSON.stringify(to)) {
      changes.push({ path, from: from ?? null, to: to ?? null });
    }
  }
  return changes;
}

/** `type|title` plus the occurrence number, so repeated pairs keep their own identity. */
function keyed(sections: ReadonlyArray<SectionLike>): Array<{ key: string; section: SectionLike }> {
  const seen = new Map<string, number>();
  return sections.map((section) => {
    const base = `${section.type}|${section.title ?? ''}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return { key: `${base}#${n}`, section };
  });
}

function sectionBody(section: SectionLike): unknown {
  return { text: section.text ?? null, comment: section.comment ?? null, config: section.config ?? null };
}

export function diffConfigurations(
  before: ConfigurationSnapshotLike,
  after: ConfigurationSnapshotLike,
): ConfigurationDiff {
  const beforeLang = before.language ?? null;
  const afterLang = after.language ?? null;

  const beforeKeyed = keyed(before.sections);
  const afterKeyed = keyed(after.sections);
  const beforeByKey = new Map(beforeKeyed.map((k) => [k.key, k.section]));
  const afterKeys = new Set(afterKeyed.map((k) => k.key));

  const sections: SectionDiff[] = [];
  let unchanged = 0;

  for (const { key, section } of afterKeyed) {
    const previous = beforeByKey.get(key);
    if (!previous) {
      sections.push({ change: 'added', type: section.type, title: section.title ?? null, fields: [] });
      continue;
    }
    const fields = fieldChanges(sectionBody(previous), sectionBody(section));
    if (fields.length === 0) unchanged += 1;
    else sections.push({ change: 'changed', type: section.type, title: section.title ?? null, fields });
  }
  for (const { key, section } of beforeKeyed) {
    if (!afterKeys.has(key)) {
      sections.push({ change: 'removed', type: section.type, title: section.title ?? null, fields: [] });
    }
  }

  return {
    language: beforeLang === afterLang ? null : { from: beforeLang, to: afterLang },
    styling: fieldChanges(before.styling ?? {}, after.styling ?? {}),
    sections,
    unchanged,
  };
}
