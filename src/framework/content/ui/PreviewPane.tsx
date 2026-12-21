"use client";

import { useEffect, useRef, useState } from "react";
import { useFormContext } from "react-hook-form";
import { useLocale, useTranslations } from "next-intl";
import { Loader2Icon, Maximize2Icon, Minimize2Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/framework/lib/utils";
import { CMS_SOURCE, readPreviewMessage, type CmsMessage, type EditLabels, type EditOp } from "@/framework/preview/protocol";
import type { ContentOptions } from "../options";
import { frameNeedsReload, toFormName, toPreviewPath } from "../previewPaths";
import { getContentType } from "../define";
import { editTargets, type EditMap } from "../editTargets";
import { emptyValue } from "../fields";
import { MEDIA_TYPES } from "../media";
import type { AnyBlockDef, StoredBlock } from "../blocks";
import { addBlock, duplicateBlock, moveBlock, removeBlock, toggleBlockHidden } from "../blockOps";
import { BlockPicker } from "./BlocksField";
import { useContentEditor } from "./context";
import { SidePane } from "./SidePane";

const DEBOUNCE_MS = 300;

const LABEL_KEYS = ["add", "addSection", "remove", "moveUp", "moveDown", "duplicate", "hide", "show", "hidden", "replace", "fields"] as const;

/** Moves the item at `from` to `to` in a copy of the list. */
const moveItem = <T,>(list: readonly T[], from: number, to: number) => {
  if (to < 0 || to >= list.length) return [...list];
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
};

/**
 * The entry's real page beside a record's tabs, in a frame, in draft mode:
 * where editors change the page. With the preview helper on the page
 * (`useLivePreview` + `enablePreviewEditing`), the form's values go to it as
 * the editor types (300 ms debounce), and in Edit mode the page itself is
 * editable: texts are typed into, images replaced, list items and sections
 * added, moved, hidden and removed. Every change goes into this form, so
 * Save draft, Publish and History work as for the fields. Preview mode only
 * shows the page (clicking a marked element opens its field). Without the
 * helper, the frame reloads after each Save draft.
 */
export function PreviewPane({
  options,
  rowId,
  entryId,
  locale,
  version,
  editable = false,
  onClose,
  onSelectField,
}: {
  options: ContentOptions;
  rowId: string;
  entryId: string;
  locale: string;
  /** The record's fetch time: the frame reloads when it changes and the page has no helper. */
  version: number;
  /** The user may change the entry: the page opens in Edit mode. */
  editable?: boolean;
  onClose: () => void;
  /** A marked element was clicked in the preview: open this form field. */
  onSelectField: (formName: string) => void;
}) {
  const t = useTranslations("Content.preview");
  const uiLocale = useLocale();
  const { actions, upload } = useContentEditor();
  const form = useFormContext();
  const frame = useRef<HTMLIFrameElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [device, setDevice] = useState<"desktop" | "phone">("desktop");
  const [frameKey, setFrameKey] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  const [editing, setEditing] = useState(editable);
  const [picker, setPicker] = useState<{ field: string; index: number; allowed: readonly AnyBlockDef[] } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // Permissions load after the record: the page opens in Edit mode once the user may change it.
  useEffect(() => setEditing(editable), [editable]);
  const mediaInput = useRef<HTMLInputElement>(null);
  const mediaPath = useRef<string | null>(null);
  const readyRef = useRef(false);
  readyRef.current = ready;
  const editingRef = useRef(editing);
  editingRef.current = editing;
  // What each marked path is, for the current values (rebuilt with every draft).
  const editMap = useRef<EditMap | null>(null);
  const fields = getContentType(options.type)?.fields;
  const labels = Object.fromEntries(LABEL_KEYS.map((key) => [key, t(`onPage.${key}`, { item: "{item}" })])) as unknown as EditLabels;

  const send = (message: CmsMessage) => frame.current?.contentWindow?.postMessage(message, window.location.origin);
  const sendDraft = () => {
    const values = form.getValues() as Record<string, unknown>;
    send({ source: CMS_SOURCE, type: "draft", entry: { type: options.type, entryId, locale, data: values } });
    editMap.current = editingRef.current && fields ? editTargets(fields, values, uiLocale) : null;
    send({ source: CMS_SOURCE, type: "editing", targets: editMap.current?.targets ?? null, labels });
  };

  const write = (name: string, value: unknown) => {
    form.setValue(name, value, { shouldDirty: true });
    // Controls answer at once; typing waits for the debounce.
    sendDraft();
  };

  /** A list item's or block's control, clicked on the page. */
  const runOp = (op: EditOp, path: string) => {
    const values = form.getValues();
    const target = editMap.current?.targets[path];
    if (target?.block) {
      const { field, index } = target.block;
      const name = toFormName(field, values);
      if (!name) return;
      const blocks = (form.getValues(name) as StoredBlock[] | undefined) ?? [];
      if (op === "insertBefore" || op === "insertAfter")
        return setPicker({ field: name, index: op === "insertBefore" ? index : index + 1, allowed: (editMap.current?.blockFields.get(field) ?? []) as readonly AnyBlockDef[] });
      if (op === "moveUp") write(name, moveBlock(blocks, index, index - 1));
      if (op === "moveDown") write(name, moveBlock(blocks, index, index + 1));
      if (op === "duplicate") write(name, duplicateBlock(blocks, index));
      if (op === "toggleHidden") write(name, toggleBlockHidden(blocks, index));
      if (op === "remove") write(name, removeBlock(blocks, index));
      return;
    }
    const listPath = target?.item?.list ?? (target?.list ? path : null);
    if (!listPath) return;
    const name = toFormName(listPath, values);
    const itemSchema = editMap.current?.listItems.get(listPath);
    if (!name) return;
    const items = (form.getValues(name) as unknown[] | undefined) ?? [];
    const index = target?.item?.index ?? items.length - 1;
    if (op === "append" || op === "insertAfter") {
      if (!itemSchema) return;
      write(name, [...items.slice(0, index + 1), emptyValue(itemSchema), ...items.slice(index + 1)]);
    }
    if (op === "moveUp") write(name, moveItem(items, index, index - 1));
    if (op === "moveDown") write(name, moveItem(items, index, index + 1));
    if (op === "remove") write(name, items.filter((_, at) => at !== index));
  };

  /** "Replace" on an image: ask for the file, upload it, put it in the field. */
  const pickMedia = (path: string) => {
    const name = toFormName(path, form.getValues());
    const accept = editMap.current?.targets[path]?.media?.accept;
    if (!name || !accept || !upload || !mediaInput.current) return onSelectField(name ?? path);
    mediaPath.current = path;
    mediaInput.current.accept = MEDIA_TYPES[accept].accept;
    mediaInput.current.click();
  };
  const onMediaChosen = async (file: File | undefined) => {
    const path = mediaPath.current;
    mediaPath.current = null;
    const name = path ? toFormName(path, form.getValues()) : null;
    const accept = path ? editMap.current?.targets[path]?.media?.accept : undefined;
    if (!file || !name || !accept || !upload) return;
    setUploading(true);
    setNotice(null);
    try {
      write(name, await upload(file, accept));
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setUploading(false);
    }
  };

  // The frame's address, signed on the server.
  useEffect(() => {
    let cancelled = false;
    setUrl(null);
    setError(null);
    void actions.previewUrl(options.type, rowId).then((result) => {
      if (cancelled) return;
      if (result.ok) setUrl(result.data.url);
      else setError(result.error.message);
    });
    return () => {
      cancelled = true;
    };
  }, [actions, options.type, rowId]);

  // Messages from the frame: same origin and from this frame only.
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow) return;
      const message = readPreviewMessage(event, window.location.origin);
      if (message?.type === "ready") {
        setReady(true);
        sendDraft();
      } else if (message?.type === "select") {
        onSelectField(toFormName(message.path, form.getValues()) ?? message.path);
      } else if (message?.type === "input" && editingRef.current) {
        const name = toFormName(message.path, form.getValues());
        if (name) form.setValue(name, message.value, { shouldDirty: true });
      } else if (message?.type === "op" && editingRef.current) {
        runOp(message.op, message.path);
      } else if (message?.type === "media" && editingRef.current) {
        pickMedia(message.path);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entryId, locale, onSelectField]);

  // The draft, as the editor types.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const subscription = form.watch(() => {
      if (!readyRef.current) return;
      clearTimeout(timer);
      timer = setTimeout(sendDraft, DEBOUNCE_MS);
    });
    return () => {
      clearTimeout(timer);
      subscription.unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form, entryId, locale]);

  // The field the editor focuses, outlined in the preview.
  useEffect(() => {
    const onFocus = (event: FocusEvent) => {
      if (!readyRef.current) return;
      const editor = (event.target as Element | null)?.closest<HTMLElement>("[data-cms-field-editor]");
      const name = editor?.dataset.cmsFieldEditor;
      if (name) send({ source: CMS_SOURCE, type: "focus", path: toPreviewPath(name, form.getValues()) });
    };
    document.addEventListener("focusin", onFocus);
    return () => document.removeEventListener("focusin", onFocus);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form]);

  // Edit / Preview: the page learns at once.
  useEffect(() => {
    if (readyRef.current) sendDraft();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);

  // A new frame (or address) starts not ready: it says so when its page loads the helper.
  useEffect(() => setReady(false), [frameKey, url]);

  // Without the helper the page can't update live: reload it after each save.
  useEffect(() => {
    if (frameNeedsReload(readyRef.current)) setFrameKey((key) => key + 1);
  }, [version]);

  // Esc leaves full screen.
  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setFullscreen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fullscreen]);

  const segment = "h-7 rounded-none border-0 px-2.5 text-xs";
  return (
    <SidePane
      wide
      title={t("title")}
      onClose={onClose}
      fullscreen={fullscreen}
      actions={
        <>
          {editable && (
            <div role="group" aria-label={t("title")} className="inline-flex overflow-hidden rounded-md border">
              {([true, false] as const).map((value) => (
                <Button key={String(value)} type="button" variant={editing === value ? "default" : "ghost"} className={segment} aria-pressed={editing === value} onClick={() => setEditing(value)}>
                  {value ? t("edit") : t("view")}
                </Button>
              ))}
            </div>
          )}
          <div role="group" aria-label={t("title")} className="inline-flex overflow-hidden rounded-md border">
            {(["desktop", "phone"] as const).map((value) => (
              <Button key={value} type="button" variant={device === value ? "default" : "ghost"} className={segment} aria-pressed={device === value} onClick={() => setDevice(value)}>
                {t(value)}
              </Button>
            ))}
          </div>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-pressed={fullscreen}
            aria-label={fullscreen ? t("exitFullscreen") : t("fullscreen")}
            title={fullscreen ? `${t("exitFullscreen")} (Esc)` : t("fullscreen")}
            onClick={() => setFullscreen((value) => !value)}
          >
            {fullscreen ? <Minimize2Icon aria-hidden /> : <Maximize2Icon aria-hidden />}
          </Button>
        </>
      }
    >
      <p className="m-0 mb-1.5 shrink-0 text-xs text-muted-foreground" aria-live="polite">
        {notice ? <span className="text-destructive">{notice}</span> : uploading ? t("uploading") : !ready ? t("afterSave") : editing ? t("editing") : t("live")}
      </p>
      <input ref={mediaInput} type="file" hidden onChange={(event) => {
        void onMediaChosen(event.target.files?.[0]);
        event.target.value = "";
      }} />
      <BlockPicker
        open={picker !== null}
        onOpenChange={(value) => !value && setPicker(null)}
        allowed={picker?.allowed ?? []}
        onPick={(def) => {
          if (!picker) return;
          const blocks = (form.getValues(picker.field) as StoredBlock[] | undefined) ?? [];
          write(picker.field, addBlock(blocks, def, locale, picker.index));
          setPicker(null);
        }}
      />
      <div className="flex min-h-0 flex-1 justify-center overflow-hidden rounded-md border bg-muted/30">
        {error ? (
          <p className="m-0 self-center p-4 text-center text-sm text-muted-foreground">{error}</p>
        ) : !url ? (
          <span className="flex items-center gap-2 self-center text-sm text-muted-foreground">
            <Loader2Icon className="size-4 animate-spin" aria-hidden />
            {t("loading")}
          </span>
        ) : (
          <iframe
            key={frameKey}
            ref={frame}
            src={url}
            title={t("title")}
            className={cn("h-full border-0 bg-background", device === "phone" ? "w-[390px] max-w-full border-x" : "w-full")}
          />
        )}
      </div>
    </SidePane>
  );
}
