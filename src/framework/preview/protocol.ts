/**
 * The messages between the CMS and its preview frame (window.postMessage, same
 * origin only, checked on both sides). Plain TypeScript, no React and nothing
 * else from the framework, so a frontend in another repo can copy it.
 *
 *   frame → CMS  { type: "ready" }                        the page loaded the preview helper
 *   CMS → frame  { type: "draft", entry }                 the form's values, as the editor types
 *   CMS → frame  { type: "focus", path }                  a field was focused in the form: outline it
 *   CMS → frame  { type: "editing", targets, labels }     editing on the page is on (targets) or off (null)
 *   frame → CMS  { type: "select", path }                 open this field in the form
 *   frame → CMS  { type: "input", path, value }           a text typed on the page
 *   frame → CMS  { type: "op", op, path }                 a list item or block: add, move, duplicate, hide, remove
 *   frame → CMS  { type: "media", path }                  replace this image: the CMS asks for the file
 *
 * Paths: "title", or inside a blocks field "sections[b_x7k2].items.0.q"
 * (the block's id, so a path survives reordering).
 */

export const CMS_SOURCE = "manifest-cms";
export const PREVIEW_SOURCE = "manifest-preview";

export interface PreviewEntry {
  type: string;
  entryId: string;
  locale: string;
  data: Record<string, unknown>;
}

/** What one marked element is, for editing on the page (built by the CMS from the field's schema). */
export interface EditTarget {
  /** The field's label, shown on the outline and on empty texts. */
  label: string;
  /** A text typed on the page. */
  text?: { multiline: boolean; maxLength?: number };
  /** An image (or video) replaced on the page. */
  media?: { accept: "image" | "video" | "captions" };
  /** A list: "+ Add" at its end (unless its length is fixed). */
  list?: { addLabel: string; count: number; fixed: boolean };
  /** One item of a list: move, remove, add after. */
  item?: { list: string; index: number; count: number; fixed: boolean; addLabel: string };
  /** One block (section) of a blocks field: move, add, duplicate, hide, remove. */
  block?: { field: string; index: number; count: number; hidden: boolean; known: boolean; canAdd: boolean };
}

export type EditTargets = Record<string, EditTarget>;

/** The on-page controls' words, in the CMS's language. `{item}` is replaced by the item's name. */
export interface EditLabels {
  add: string;
  addSection: string;
  remove: string;
  moveUp: string;
  moveDown: string;
  duplicate: string;
  hide: string;
  show: string;
  hidden: string;
  replace: string;
  fields: string;
}

export type EditOp = "insertBefore" | "insertAfter" | "append" | "remove" | "moveUp" | "moveDown" | "duplicate" | "toggleHidden";
const EDIT_OPS: readonly EditOp[] = ["insertBefore", "insertAfter", "append", "remove", "moveUp", "moveDown", "duplicate", "toggleHidden"];

export type CmsMessage =
  | { source: typeof CMS_SOURCE; type: "draft"; entry: PreviewEntry }
  | { source: typeof CMS_SOURCE; type: "focus"; path: string }
  | { source: typeof CMS_SOURCE; type: "editing"; targets: EditTargets | null; labels: EditLabels };

export type PreviewMessage =
  | { source: typeof PREVIEW_SOURCE; type: "ready" }
  | { source: typeof PREVIEW_SOURCE; type: "select"; path: string }
  | { source: typeof PREVIEW_SOURCE; type: "input"; path: string; value: string }
  | { source: typeof PREVIEW_SOURCE; type: "op"; op: EditOp; path: string }
  | { source: typeof PREVIEW_SOURCE; type: "media"; path: string };

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/** A message from the CMS, or null when it comes from another origin or isn't one. */
export function readCmsMessage(event: { origin: string; data: unknown }, expectedOrigin: string): CmsMessage | null {
  if (event.origin !== expectedOrigin || !isRecord(event.data) || event.data.source !== CMS_SOURCE) return null;
  const message = event.data;
  if (message.type === "focus" && typeof message.path === "string") return { source: CMS_SOURCE, type: "focus", path: message.path };
  if (message.type === "draft" && isRecord(message.entry)) {
    const entry = message.entry;
    if (typeof entry.type === "string" && typeof entry.entryId === "string" && typeof entry.locale === "string" && isRecord(entry.data))
      return { source: CMS_SOURCE, type: "draft", entry: { type: entry.type, entryId: entry.entryId, locale: entry.locale, data: entry.data } };
  }
  if (message.type === "editing" && (message.targets === null || isRecord(message.targets)) && isRecord(message.labels))
    return { source: CMS_SOURCE, type: "editing", targets: message.targets as EditTargets | null, labels: message.labels as unknown as EditLabels };
  return null;
}

/** A message from the preview frame, or null when it comes from another origin or isn't one. */
export function readPreviewMessage(event: { origin: string; data: unknown }, expectedOrigin: string): PreviewMessage | null {
  if (event.origin !== expectedOrigin || !isRecord(event.data) || event.data.source !== PREVIEW_SOURCE) return null;
  const message = event.data;
  if (message.type === "ready") return { source: PREVIEW_SOURCE, type: "ready" };
  if (typeof message.path !== "string") return null;
  if (message.type === "select") return { source: PREVIEW_SOURCE, type: "select", path: message.path };
  if (message.type === "media") return { source: PREVIEW_SOURCE, type: "media", path: message.path };
  if (message.type === "input" && typeof message.value === "string") return { source: PREVIEW_SOURCE, type: "input", path: message.path, value: message.value };
  if (message.type === "op" && EDIT_OPS.includes(message.op as EditOp)) return { source: PREVIEW_SOURCE, type: "op", op: message.op as EditOp, path: message.path };
  return null;
}

/** True when this page runs inside another window's frame (the CMS preview pane). */
export function isInPreviewFrame(win: { parent: unknown } | undefined = typeof window === "undefined" ? undefined : window): boolean {
  return !!win && win.parent !== win;
}

/** Whether a draft is for the entry this page shows (any entry when `match` names none). */
export function draftMatches(entry: PreviewEntry, match: { type?: string; entryId?: string; locale?: string }): boolean {
  return (!match.type || entry.type === match.type) && (!match.entryId || entry.entryId === match.entryId) && (!match.locale || entry.locale === match.locale);
}

/** Sends a message to the CMS around this frame. */
export function postToCms(message: PreviewMessage) {
  window.parent.postMessage(message, window.location.origin);
}
