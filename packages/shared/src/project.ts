import { sanitizeBackdrop } from './backdrops';
import { applyPairing, getPairing } from './fonts';
import { makeFormat, surfacesFor } from './formats';
import { defaultYearFor, getOccasion, PLACEHOLDER_FAMILY } from './holidays';
import { applyTemplate, getTemplate, surfaceKind, templatesFor } from './templates/apply';
import type { CardFormat, CardProject, GreetingStyle, Surface, SurfaceId, Theme } from './types';
import { uid } from './units';

export const SCHEMA_VERSION = 1;

export function themeForOccasion(occasionId: string, paletteIndex = 0): Theme {
  const occ = getOccasion(occasionId);
  const pal = occ.palettes[paletteIndex % occ.palettes.length];
  const pairing = getPairing(occ.pairing);
  return applyPairing(
    {
      paletteId: pal.id,
      paletteName: pal.name,
      colors: { ...pal.colors },
      fonts: { display: pairing.display, body: pairing.body, accent: pairing.accent },
      foil: occ.defaultFoil ?? 'gold',
    },
    pairing.id,
  );
}

/** Effective theme for a single surface, merging any per-page colour overrides onto the card's theme. */
export function surfaceTheme(project: Pick<CardProject, 'theme'>, surface?: Pick<Surface, 'colorOverrides'> | null): Theme {
  const ov = surface?.colorOverrides;
  if (!ov || !Object.keys(ov).length) return project.theme;
  return { ...project.theme, colors: { ...project.theme.colors, ...ov } };
}

export function defaultTemplateFor(surfaceId: SurfaceId, occasionId: string, style: GreetingStyle, fold: CardFormat['fold']): string {
  const occ = getOccasion(occasionId);
  if (surfaceId === 'front') return occ.frontTemplate;
  if (surfaceId === 'back') {
    if (fold === 'folded') return 'back-monogram';
    return style === 'family-update' ? 'back-letter' : 'back-collage-note';
  }
  if (surfaceId === 'inside-left') return style === 'family-update' ? 'back-collage-note' : 'inside-quote';
  return style === 'family-update' ? 'back-letter' : 'inside-message';
}

function emptySurface(id: SurfaceId, templateId: string): Surface {
  const t = getTemplate(templateId);
  return {
    id,
    templateId: t.id,
    templateParams: { ...t.defaults },
    background: { color: '@background', texture: null, textureMode: 'tile', textureScaleIn: 2, textureOpacity: 1 },
    elements: [],
    photoStash: [],
    textStash: {},
  };
}

export interface NewProjectOptions {
  name?: string;
  occasionId: string;
  greetingStyle?: GreetingStyle;
  familyName?: string;
  sizeId?: string;
  orientation?: 'portrait' | 'landscape';
  vendorId?: string;
  fold?: CardFormat['fold'];
  includeBack?: boolean;
  customW?: number;
  customH?: number;
  /** Folded cards only: leave inside-left and inside-right completely blank white for handwriting. */
  blankInside?: boolean;
  now?: Date;
}

/** Returns a surface cleared to a blank white page (no elements, no texture/backdrop). */
export function blankSurface(s: Surface): Surface {
  return {
    ...s,
    templateId: 'blank',
    background: { color: '#ffffff', texture: null, textureMode: 'tile', textureScaleIn: 2, textureOpacity: 1, backdrop: null },
    colorOverrides: { background: '#ffffff' },
    elements: [],
  };
}

/** True when a folded card's inside surfaces are both empty (blank for handwriting). */
export function isInsideBlank(project: CardProject): boolean {
  if (project.format.fold !== 'folded') return false;
  const insides = project.surfaces.filter((s) => s.id === 'inside-left' || s.id === 'inside-right');
  return insides.length > 0 && insides.every((s) => s.elements.length === 0 && !s.background.texture && !s.background.backdrop);
}

/** Clears both inside surfaces of a folded card to blank white pages. */
export function makeInsideBlank(project: CardProject): CardProject {
  return {
    ...project,
    surfaces: project.surfaces.map((s) => (s.id === 'inside-left' || s.id === 'inside-right' ? blankSurface(s) : s)),
  };
}

/** Restores default inside templates on a folded card whose inside pages were blanked. */
export function populateInsideSurfaces(project: CardProject): CardProject {
  let next: CardProject = {
    ...project,
    surfaces: project.surfaces.map((s) => {
      if (s.id !== 'inside-left' && s.id !== 'inside-right') return s;
      const tpl = defaultTemplateFor(s.id, project.occasionId, project.greetingStyle, project.format.fold);
      const { colorOverrides: _ov, ...rest } = s;
      return { ...rest, templateId: tpl, background: { color: '@background', texture: null, textureMode: 'tile', textureScaleIn: 2, textureOpacity: 1 } };
    }),
  };
  for (const sid of ['inside-left', 'inside-right'] as const) {
    const s = next.surfaces.find((x) => x.id === sid);
    if (s) next = { ...next, surfaces: next.surfaces.map((x) => (x.id === sid ? applyTemplate(next, sid, s.templateId) : x)) };
  }
  return next;
}

export function createProject(o: NewProjectOptions): CardProject {
  const occ = getOccasion(o.occasionId);
  const now = (o.now ?? new Date()).toISOString();
  const style = o.greetingStyle ?? 'warm';
  const format = makeFormat({
    sizeId: o.sizeId ?? '5x7',
    orientation: o.orientation ?? 'portrait',
    vendorId: o.vendorId,
    fold: o.fold ?? 'flat',
    includeBack: o.includeBack ?? true,
    customW: o.customW,
    customH: o.customH,
  });
  let project: CardProject = {
    id: uid(),
    schemaVersion: SCHEMA_VERSION,
    name: o.name?.trim() || `${occ.name} ${defaultYearFor(occ, o.now)}`,
    createdAt: now,
    updatedAt: now,
    occasionId: occ.id,
    greetingStyle: style,
    familyName: o.familyName?.trim() ?? '',
    year: defaultYearFor(occ, o.now),
    format,
    theme: themeForOccasion(occ.id),
    surfaces: surfacesFor(format).map((sid) => emptySurface(sid, defaultTemplateFor(sid, occ.id, style, format.fold))),
    photos: [],
  };
  for (const s of project.surfaces) {
    if (format.fold === 'folded' && o.blankInside && (s.id === 'inside-left' || s.id === 'inside-right')) {
      project = { ...project, surfaces: project.surfaces.map((x) => (x.id === s.id ? blankSurface(x) : x)) };
    } else {
      project = { ...project, surfaces: project.surfaces.map((x) => (x.id === s.id ? applyTemplate(project, s.id, s.templateId) : x)) };
    }
  }
  return project;
}

/** Change size/vendor/fold. Surfaces are added/removed and every template is re-laid-out. */
export function changeFormat(project: CardProject, format: CardFormat, opts?: { blankInside?: boolean }): CardProject {
  const wanted = surfacesFor(format);
  const existing = new Map(project.surfaces.map((s) => [s.id, s]));
  let next: CardProject = {
    ...project,
    format,
    surfaces: wanted.map((sid) => existing.get(sid) ?? emptySurface(sid, defaultTemplateFor(sid, project.occasionId, project.greetingStyle, format.fold))),
  };
  for (const s of next.surfaces) {
    const isInside = s.id === 'inside-left' || s.id === 'inside-right';
    if (format.fold === 'folded' && isInside && (opts?.blankInside === true || (opts?.blankInside === undefined && s.templateId === 'blank'))) {
      next = { ...next, surfaces: next.surfaces.map((x) => (x.id === s.id ? blankSurface(x) : x)) };
      continue;
    }
    const kind = surfaceKind(s.id);
    const valid =
      s.templateId !== 'blank' && templatesFor(kind).some((t) => t.id === s.templateId)
        ? s.templateId
        : defaultTemplateFor(s.id, project.occasionId, project.greetingStyle, format.fold);
    next = { ...next, surfaces: next.surfaces.map((x) => (x.id === s.id ? applyTemplate(next, s.id, valid) : x)) };
  }
  return next;
}

/** Switch occasion: new palette, pairing and greeting copy; photos are kept. */
export function changeOccasion(project: CardProject, occasionId: string, style?: GreetingStyle): CardProject {
  const occ = getOccasion(occasionId);
  let next: CardProject = {
    ...project,
    occasionId: occ.id,
    greetingStyle: style ?? project.greetingStyle,
    year: defaultYearFor(occ),
    theme: themeForOccasion(occ.id),
  };
  for (const s of next.surfaces) {
    if (s.templateId === 'blank') continue;
    const tpl = s.id === 'front' ? occ.frontTemplate : s.templateId;
    next = { ...next, surfaces: next.surfaces.map((x) => (x.id === s.id ? applyTemplate(next, s.id, tpl, { resetText: true }) : x)) };
  }
  return next;
}

/** Re-generate greeting copy for all surfaces (keeps layout + photos). */
export function changeGreeting(project: CardProject, style: GreetingStyle, variant = 0): CardProject {
  let next: CardProject = { ...project, greetingStyle: style };
  for (const s of next.surfaces) {
    if (s.templateId === 'blank') continue;
    next = { ...next, surfaces: next.surfaces.map((x) => (x.id === s.id ? applyTemplate(next, s.id, s.templateId, { resetText: true, greetingVariant: variant }) : x)) };
  }
  return next;
}

/* ---------------- Tokens ---------------- */

export interface MailMergeRecipient {
  name: string;
  salutation?: string;
}

const MAIL_MERGE_RE = /\{\{\s*(salutation|recipient_name|recipient)\s*\}\}/i;

export function resolveTokens(
  text: string,
  project: Pick<CardProject, 'familyName' | 'year'>,
  recipient?: MailMergeRecipient | null,
): string {
  if (!text || text.indexOf('{{') < 0) return text;
  const fam = project.familyName?.trim() || PLACEHOLDER_FAMILY;
  const initial = (project.familyName?.trim().replace(/^the\s+/i, '') || 'S').charAt(0).toUpperCase();
  const recipientName = recipient?.name?.trim() || recipient?.salutation?.trim() || 'The Rivera Family';
  const salutation = recipient?.salutation?.trim() || recipient?.name?.trim() || 'Friends';
  return text
    .replace(/\{\{\s*family\s*\}\}/gi, fam)
    .replace(/\{\{\s*year\s*\}\}/gi, String(project.year))
    .replace(/\{\{\s*nextYear\s*\}\}/gi, String(project.year + 1))
    .replace(/\{\{\s*lastYear\s*\}\}/gi, String(project.year - 1))
    .replace(/\{\{\s*initial\s*\}\}/gi, initial)
    .replace(/\{\{\s*salutation\s*\}\}/gi, salutation)
    .replace(/\{\{\s*recipient_name\s*\}\}/gi, recipientName)
    .replace(/\{\{\s*recipient\s*\}\}/gi, recipientName);
}

/** True when any visible text element on the card uses {{salutation}} or {{recipient_name}}. */
export function hasMailMergeTokens(project: CardProject): boolean {
  for (const s of project.surfaces) {
    for (const el of s.elements) {
      if (el.type === 'text' && !el.hidden && MAIL_MERGE_RE.test(el.text)) return true;
    }
  }
  return false;
}

/** Returns a cloned project with mail-merge tokens resolved for one specific recipient. */
export function applyMailMergeToProject(project: CardProject, recipient: MailMergeRecipient): CardProject {
  const copy: CardProject = JSON.parse(JSON.stringify(project));
  const recipientName = recipient.name?.trim() || recipient.salutation?.trim() || 'The Rivera Family';
  const salutation = recipient.salutation?.trim() || recipient.name?.trim() || 'Friends';
  for (const s of copy.surfaces) {
    for (const el of s.elements) {
      if (el.type !== 'text' || !el.text || el.text.indexOf('{{') < 0) continue;
      el.text = el.text
        .replace(/\{\{\s*salutation\s*\}\}/gi, salutation)
        .replace(/\{\{\s*recipient_name\s*\}\}/gi, recipientName)
        .replace(/\{\{\s*recipient\s*\}\}/gi, recipientName);
    }
  }
  return copy;
}

/**
 * Deep clone a project as a new variation. A copy of a card from an earlier year moves to this
 * year's default, so reusing last year's card shows the right {{year}} everywhere; copies made in
 * the same season keep the year the card already has.
 */
export function duplicateProject(p: CardProject, name?: string, at = new Date()): CardProject {
  const now = at.toISOString();
  const copy: CardProject = JSON.parse(JSON.stringify(p));
  copy.id = uid();
  copy.name = name?.trim() || `${p.name} (copy)`;
  copy.createdAt = now;
  copy.updatedAt = now;
  const year = defaultYearFor(getOccasion(p.occasionId), at);
  if (!(p.year >= year)) copy.year = year;
  for (const s of copy.surfaces) for (const e of s.elements) e.id = uid('el');
  return copy;
}

export function migrateProject(raw: any): CardProject {
  const p = raw as CardProject;
  if (!p.schemaVersion) p.schemaVersion = SCHEMA_VERSION;
  if (!p.photos) p.photos = [];
  for (const s of p.surfaces ?? []) {
    s.photoStash ??= [];
    s.textStash ??= {};
    s.templateParams ??= { gutter: 0.08, radius: 0, margin: 0.3 };
    // Backdrops are turned into SVG markup: re-validate them on every load (shared copies included).
    if (s.background) s.background.backdrop = s.background.backdrop ? sanitizeBackdrop(s.background.backdrop) : null;
  }
  return p;
}
