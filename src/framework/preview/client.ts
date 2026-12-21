"use client";

/**
 * Live preview and editing on the page, for frontends: the CMS loads the
 * entry's page in a frame, sends the draft as the editor types, and lets them
 * edit the page itself. Self-contained (React only, nothing else from the
 * framework), so it can be published as a package.
 *
 *   const page = useLivePreview(initialPage, { type: "page", entryId, map: (data) => toPage(data) });
 *   <h1 {...cmsEdit("title")}>{page.title}</h1>
 *   useEffect(() => enablePreviewEditing(), []);
 *
 * The messages are in ./protocol; the on-page controls in ./editing.
 */
import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { draftMatches, isInPreviewFrame, postToCms, PREVIEW_SOURCE, readCmsMessage } from "./protocol";
import { isTypingOnPage, restoreTypedText } from "./editing";

export * from "./protocol";
export { enablePreviewEditing, isTypingOnPage } from "./editing";

/**
 * The live draft while this page runs in the CMS preview frame, else
 * `initialData`. `map` turns the draft's raw fields into what the page
 * renders (parse blocks, pick fields…). While a text on the page has the
 * caret, drafts are skipped: they only repeat what is being typed.
 */
export function useLivePreview<T>(
  initialData: T,
  options: { type?: string; entryId?: string; locale?: string; map?: (data: Record<string, unknown>) => T } = {},
): T {
  const [data, setData] = useState(initialData);
  const { type, entryId, locale, map } = options;
  useEffect(() => setData(initialData), [initialData]);
  useEffect(() => {
    if (!isInPreviewFrame()) return;
    const onMessage = (event: MessageEvent) => {
      const message = readCmsMessage(event, window.location.origin);
      if (message?.type !== "draft" || !draftMatches(message.entry, { type, entryId, locale })) return;
      if (isTypingOnPage()) return;
      const next = map ? map(message.entry.data) : (message.entry.data as T);
      // What was typed goes back to the nodes React owns, then the draft renders over them at once.
      restoreTypedText();
      flushSync(() => setData(next));
    };
    window.addEventListener("message", onMessage);
    postToCms({ source: PREVIEW_SOURCE, type: "ready" });
    return () => window.removeEventListener("message", onMessage);
    // `map` is read when a draft arrives; a new function each render shouldn't re-subscribe.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, entryId, locale]);
  return data;
}

/**
 * Marks an element as showing a field, for pages outside blocks (blocks get `edit`):
 * in the CMS preview a text can be typed into, an image replaced, others open their field.
 */
export function cmsEdit(path: string): { "data-cms-field": string } {
  return { "data-cms-field": path };
}
