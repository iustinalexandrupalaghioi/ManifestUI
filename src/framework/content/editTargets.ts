/**
 * What every editable spot of an entry is, for editing on the page: walks the
 * content type's fields with the form's current values and names each path the
 * way the preview marks it ("title", "sections[b_x7k2].items.0.q"). The CMS
 * sends the result to the preview frame, which then knows, for each element a
 * renderer marked with `edit(...)`, whether to type into it, replace an image,
 * or show list / block controls. React-free and serialisable.
 */
import type { z } from "zod";
import type { TranslatableText } from "@/framework/types/i18n-types";
import { resolveLabel } from "@/framework/lib/resolveLabel";
import { fieldMeta, shapeOf, type BlockDefLike } from "./fields";
import type { EditTarget, EditTargets } from "@/framework/preview/protocol";

export type { EditTarget, EditTargets };

/** What the CMS keeps for itself (schemas don't cross to the frame). */
export interface EditMap {
  targets: EditTargets;
  /** Each list's item schema, by the list's preview path (for "+ Add"). */
  listItems: Map<string, z.ZodType>;
  /** Each blocks field's allowed blocks, by its preview path (for "+ Add section"). */
  blockFields: Map<string, readonly BlockDefLike[]>;
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/**
 * The edit targets of an entry. `fields` is the content type's fields schema,
 * `values` the form's values (the content fields at their top level), `locale`
 * the CMS's interface language (for labels).
 */
export function editTargets(fields: z.ZodType, values: unknown, locale: string): EditMap {
  const map: EditMap = { targets: {}, listItems: new Map(), blockFields: new Map() };
  const label = (value: TranslatableText | undefined, key: string) =>
    value ? resolveLabel(value, locale) : key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase());
  const put = (path: string, target: Partial<EditTarget> & { label: string }) => {
    map.targets[path] = { ...map.targets[path], ...target };
  };

  const walk = (schema: z.ZodType, value: unknown, path: string, key: string) => {
    const meta = fieldMeta(schema);
    switch (meta?.kind) {
      case "text":
        put(path, { label: label(meta.label, key), text: { multiline: meta.multiline, maxLength: meta.maxLength } });
        return;
      case "media":
        put(path, { label: label(meta.label, key), media: { accept: meta.accept } });
        return;
      case "list": {
        const items = Array.isArray(value) ? value : [];
        const addLabel = label(meta.itemLabel ?? meta.label, key);
        put(path, { label: label(meta.label, key), list: { addLabel, count: items.length, fixed: meta.fixed } });
        map.listItems.set(path, meta.item);
        items.forEach((item, index) => {
          const itemPath = `${path}.${index}`;
          walk(meta.item, item, itemPath, addLabel);
          put(itemPath, { label: map.targets[itemPath]?.label ?? addLabel, item: { list: path, index, count: items.length, fixed: meta.fixed, addLabel } });
        });
        return;
      }
      case "group":
        for (const [child, childSchema] of Object.entries(meta.shape)) walk(childSchema, isRecord(value) ? value[child] : undefined, `${path}.${child}`, child);
        return;
      case "blocks": {
        const allowed = meta.blocks();
        const blocks = Array.isArray(value) ? value : [];
        const canAdd = meta.max === undefined || blocks.length < meta.max;
        put(path, { label: label(meta.label, key) });
        map.blockFields.set(path, allowed);
        blocks.forEach((block, index) => {
          if (!isRecord(block) || typeof block.id !== "string") return;
          const def = allowed.find((candidate) => candidate.type === block.type);
          const blockPath = `${path}[${block.id}]`;
          put(blockPath, {
            label: def ? resolveLabel(def.label, locale) : String(block.type),
            block: { field: path, index, count: blocks.length, hidden: !!block.hidden, known: !!def, canAdd },
          });
          const shape = def ? shapeOf(def.fields) : undefined;
          if (shape) for (const [child, childSchema] of Object.entries(shape)) walk(childSchema, isRecord(block.content) ? block.content[child] : undefined, `${blockPath}.${child}`, child);
        });
        return;
      }
      case undefined: {
        // A plain object (z.object without the group helper): walk into it.
        const shape = shapeOf(schema);
        if (shape) {
          for (const [child, childSchema] of Object.entries(shape)) walk(childSchema, isRecord(value) ? value[child] : undefined, `${path}.${child}`, child);
          return;
        }
        put(path, { label: label(undefined, key) });
        return;
      }
      default:
        // Choices, rich text, references, links: a click opens the field in the form.
        put(path, { label: label(meta?.label, key) });
    }
  };

  const shape = shapeOf(fields) ?? {};
  for (const [key, schema] of Object.entries(shape)) walk(schema, isRecord(values) ? values[key] : undefined, key, key);
  return map;
}
