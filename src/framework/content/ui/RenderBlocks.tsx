/**
 * Rendering blocks with plain React components: each block type maps to a
 * component that receives its content as props. No context, no editing
 * layer; works on the server and in the browser.
 *
 *   const blockComponents = { hero: Hero, faq: Faq } satisfies BlockComponents;
 *   <RenderBlocks blocks={page.sections} components={blockComponents} data={data} />
 *
 * A component marks what editors may change with `edit(...path)`:
 *
 *   <h2 {...edit("title")}>{content.title}</h2>                 a text: typed on the page
 *   <img {...edit("photo")} src={content.photo.src} />          an image: Replace
 *   <ul {...edit("quotes")}>                                    a list: "+ Add" at its end
 *     {content.quotes.map((quote, i) => <li key={i} {...edit("quotes", i)}>…)}   an item: ↑ ↓ + ×
 *
 * The field's type decides how it is edited. In the CMS preview (`preview`)
 * `edit` adds `data-cms-field="sections[b_x7k2].quotes.0"`, each block is
 * wrapped in an element carrying its own bar (move, add, hide…), and hidden
 * blocks show as a strip; on the public site `edit` returns nothing and the
 * blocks render as they are.
 */
import type { ComponentType } from "react";
import type { z } from "zod";
import type { AnyBlockDef } from "../blocks";
import type { Resolved } from "../resolve";

/** Marks an element as showing a field: `{...edit("items", 0, "quote")}`. Empty outside the CMS preview. */
export type EditMarker = (...path: (string | number)[]) => { "data-cms-field"?: string };

export interface BlockProps<B extends AnyBlockDef, TData = undefined> {
  /** The block's stable id (use it to build element ids). */
  id: string;
  /** The block's fields as readers get them (references resolved, links with their address). */
  content: Resolved<z.output<B["fields"]>>;
  /** From the block type's server loader (see defineBlockLoader); undefined without one. */
  data: TData;
  /** Spread on the element showing a field (`{...edit("title")}`) so editors can change it on the page. */
  edit: EditMarker;
}

export type BlockComponent<B extends AnyBlockDef, TData = undefined> = ComponentType<BlockProps<B, TData>>;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type BlockComponents = Record<string, ComponentType<BlockProps<any, any>>>;

const noMarker: EditMarker = () => ({});

/** An edit marker for the block `id` of the blocks field `fieldName`, or none outside the preview. */
export function editMarker(fieldName: string | undefined, id: string): EditMarker {
  if (!fieldName) return noMarker;
  return (...path) => ({ "data-cms-field": `${fieldName}[${id}]${path.length ? `.${path.join(".")}` : ""}` });
}

const hiddenStrip: React.CSSProperties = {
  margin: "8px 16px",
  padding: "10px 14px",
  border: "1px dashed #1f8ea0",
  borderRadius: 8,
  font: "500 13px/1.2 system-ui, sans-serif",
  color: "#1f8ea0",
  opacity: 0.8,
};

/**
 * The visible blocks, in order, each through its type's component (blocks of
 * an unknown type are skipped). `data` holds each type's loader result;
 * `preview` names the blocks field when rendering in the CMS preview, where
 * hidden blocks show as a strip (to show them again).
 */
export function RenderBlocks({
  blocks,
  components,
  data = {},
  preview,
}: {
  blocks: readonly { id: string; type: string; hidden?: boolean; content: unknown }[];
  components: BlockComponents;
  data?: Record<string, unknown>;
  preview?: { field: string };
}) {
  if (!preview)
    return (
      <>
        {blocks
          .filter((block) => !block.hidden)
          .map((block) => {
            const Component = components[block.type];
            return Component ? <Component key={block.id} id={block.id} content={block.content} data={data[block.type]} edit={noMarker} /> : null;
          })}
      </>
    );
  return (
    <>
      {blocks.map((block) => {
        const marker = editMarker(preview.field, block.id);
        if (block.hidden) return <div key={block.id} {...marker()} data-cms-block="" data-cms-hidden="" style={hiddenStrip} />;
        const Component = components[block.type];
        return (
          <div key={block.id} {...marker()} data-cms-block="">
            {Component ? <Component id={block.id} content={block.content} data={data[block.type]} edit={marker} /> : null}
          </div>
        );
      })}
    </>
  );
}
