/**
 * Editing on the page, inside the CMS preview frame. Plain DOM (no React, nothing
 * else from the framework), started once by the page: `useEffect(() => enablePreviewEditing(), [])`.
 *
 * Renderers only mark elements with their field's path (`edit("title")` on a block,
 * `cmsEdit("title")` elsewhere). The CMS sends, for every path, what it is (an
 * "editing" message built from the field's schema), and this layer does the rest:
 *
 *   - a text field's element (only text inside) becomes typeable; each keystroke goes to the form;
 *   - an image field's element gets "Replace": the CMS asks for the file;
 *   - a list item (`edit("items", i)`) gets ↑ ↓ + ×, a list (`edit("items")`) "+ Add";
 *   - each section (block) gets a bar: move, add above / below, duplicate, hide, remove, Fields;
 *   - anything else marked (choices, links, references) opens its field in the form when clicked.
 *
 * With editing off (no targets) a click on a marked element only opens its field.
 * The controls live in a shadow root, so the site's CSS doesn't reach them.
 */
import { isInPreviewFrame, postToCms, readCmsMessage, type EditLabels, type EditOp, type EditTarget, type EditTargets } from "./protocol";

const ACCENT = "#1f8ea0";
const FIELD = "data-cms-field";

// ─── Typing: what React rendered is put back before the next draft renders ───

interface Snapshot {
  nodes: ChildNode[];
  values: (string | null)[];
}
const typed = new Map<HTMLElement, Snapshot>();

/** True while a text on the page has the caret: drafts wait, they only repeat what is typed. */
export function isTypingOnPage(): boolean {
  const active = typeof document === "undefined" ? null : document.activeElement;
  return !!active && active instanceof HTMLElement && active.hasAttribute("data-cms-editable");
}

/**
 * Puts back the text nodes React rendered in the elements typed into, so the next
 * render updates them in place (instead of leaving the typed copy beside them).
 * Call right before applying a draft.
 */
export function restoreTypedText() {
  for (const [element, snapshot] of typed) {
    if (element === document.activeElement) continue;
    element.replaceChildren(...snapshot.nodes);
    snapshot.nodes.forEach((node, index) => (node.nodeValue = snapshot.values[index]));
    typed.delete(element);
  }
}

/** Only text (and line breaks) inside: safe to type into without breaking the renderer's markup. */
const onlyText = (element: HTMLElement) => Array.from(element.childNodes).every((node) => node.nodeType === Node.TEXT_NODE || node.nodeName === "BR");

const plaintextOnly = (() => {
  if (typeof document === "undefined") return false;
  const probe = document.createElement("div");
  try {
    probe.contentEditable = "plaintext-only";
    return probe.contentEditable === "plaintext-only";
  } catch {
    return false;
  }
})();

function readText(element: HTMLElement, multiline: boolean): string {
  const text = element.innerText.replace(/\u00a0/g, " ");
  return multiline ? text.replace(/\n$/, "") : text.replace(/\s*\n\s*/g, " ");
}

// ─── Icons (lucide paths) ───

const svg = (paths: string) =>
  `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const ICONS = {
  up: svg('<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>'),
  down: svg('<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>'),
  plus: svg('<path d="M5 12h14"/><path d="M12 5v14"/>'),
  x: svg('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>'),
  copy: svg('<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>'),
  eye: svg('<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>'),
  eyeOff: svg('<path d="m2 2 20 20"/><path d="M6.7 6.7C3.9 8.4 2 12 2 12s3 7 10 7c1.9 0 3.6-.5 5-1.3"/><path d="M10.7 5.1C11.1 5 11.6 5 12 5c7 0 10 7 10 7s-.6 1.4-1.9 3"/>'),
  trash: svg('<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>'),
  fields: svg('<path d="M21 4h-7"/><path d="M10 4H3"/><path d="M21 12h-9"/><path d="M8 12H3"/><path d="M21 20h-5"/><path d="M12 20H3"/><path d="M14 2v4"/><path d="M8 10v4"/><path d="M16 18v4"/>'),
  image: svg('<rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/>'),
};

const LAYER_CSS = `
:host{all:initial}
.box{position:absolute;pointer-events:none;border:1px dashed ${ACCENT};border-radius:4px;display:none}
.bar{position:absolute;display:none;align-items:center;gap:2px;padding:2px;border-radius:8px;background:#0b1d22;color:#e9f3f6;
  box-shadow:0 4px 16px rgba(0,0,0,.3);font:500 12px/1 system-ui,sans-serif;pointer-events:auto;white-space:nowrap}
.bar .name{padding:0 8px;font-weight:600;color:#7fd3e0}
button{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:4px;min-width:26px;height:26px;
  padding:0 6px;border-radius:6px;cursor:pointer;font:500 12px/1 system-ui,sans-serif;color:inherit}
button:hover{background:rgba(127,211,224,.18)}
button:focus-visible{outline:2px solid #7fd3e0}
button[disabled]{opacity:.35;cursor:default;background:none}
button.danger:hover{background:rgba(239,68,68,.25)}
.pill{position:absolute;display:none;pointer-events:auto;transform:translate(-50%,-50%);height:28px;padding:0 12px;border-radius:999px;
  background:${ACCENT};color:#fff;box-shadow:0 4px 14px rgba(0,0,0,.25)}
.pill:hover{background:#17707e}
`;

const PAGE_CSS = (editing: boolean) =>
  editing
    ? `
[data-cms-leaf]{cursor:pointer}
[data-cms-leaf]:hover{outline:1px dashed ${ACCENT};outline-offset:3px}
[data-cms-editable]{cursor:text}
[data-cms-editable]:hover{outline:1px dashed ${ACCENT};outline-offset:3px}
[data-cms-editable]:focus{outline:2px solid ${ACCENT};outline-offset:3px}
[data-cms-editable]:empty::before{content:attr(data-cms-placeholder);opacity:.45;font-style:italic}
[data-cms-media]{cursor:pointer}
[data-cms-hidden]::before{content:attr(data-cms-hidden-label)}
a[href]{cursor:inherit}
`
    : `[${FIELD}]:not([data-cms-block]){cursor:pointer}[${FIELD}]:not([data-cms-block]):hover{outline:1px dashed ${ACCENT};outline-offset:3px}[data-cms-hidden]{display:none}`;

/**
 * Starts the preview's page side: click-to-open-field always, editing on the page
 * when the CMS turns it on. Returns a cleanup function. Does nothing outside the
 * CMS preview frame.
 */
export function enablePreviewEditing(): () => void {
  if (!isInPreviewFrame()) return () => {};

  let targets: EditTargets | null = null;
  let labels: EditLabels | null = null;
  const target = (element: Element | null): EditTarget | undefined => {
    const path = element?.getAttribute(FIELD);
    return path ? targets?.[path] : undefined;
  };

  // ── Page styles ──
  const pageStyle = document.createElement("style");
  document.head.appendChild(pageStyle);

  // ── The controls' layer ──
  const host = document.createElement("div");
  host.setAttribute("data-cms-edit-layer", "");
  Object.assign(host.style, { position: "absolute", top: "0", left: "0", width: "0", height: "0", zIndex: "2147483646" });
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>${LAYER_CSS}</style>`;
  document.documentElement.appendChild(host);

  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string) => {
    const element = document.createElement(tag);
    element.className = className;
    root.appendChild(element);
    return element;
  };
  // A control ends typing first, so the change it makes reaches the page (drafts wait while typing).
  const endTyping = () => {
    if (isTypingOnPage()) (document.activeElement as HTMLElement).blur();
  };
  const button = (parent: HTMLElement, icon: string, onClick: () => void, className = "") => {
    const element = document.createElement("button");
    element.type = "button";
    element.className = className;
    element.innerHTML = icon;
    element.addEventListener("mousedown", (event) => event.preventDefault());
    element.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      endTyping();
      onClick();
    });
    parent.appendChild(element);
    return element;
  };

  const box = make("div", "box");

  // Hovered things, kept so the controls follow scrolling and re-renders.
  const hovered: { leaf: HTMLElement | null; item: HTMLElement | null; list: HTMLElement | null; block: HTMLElement | null } = {
    leaf: null,
    item: null,
    list: null,
    block: null,
  };
  const pathOf = (element: HTMLElement | null) => element?.getAttribute(FIELD) ?? "";
  const op = (operation: EditOp, element: HTMLElement | null) => {
    const path = pathOf(element);
    if (path) postToCms({ source: "manifest-preview", type: "op", op: operation, path });
  };

  // Block bar: name · ↑ ↓ · duplicate · hide · remove · Fields
  const blockBar = make("div", "bar");
  const blockName = document.createElement("span");
  blockName.className = "name";
  blockBar.appendChild(blockName);
  const blockUp = button(blockBar, ICONS.up, () => op("moveUp", hovered.block));
  const blockDown = button(blockBar, ICONS.down, () => op("moveDown", hovered.block));
  const blockCopy = button(blockBar, ICONS.copy, () => op("duplicate", hovered.block));
  const blockHide = button(blockBar, ICONS.eyeOff, () => op("toggleHidden", hovered.block));
  const blockRemove = button(blockBar, ICONS.trash, () => op("remove", hovered.block), "danger");
  const blockFields = button(blockBar, ICONS.fields, () => {
    const path = pathOf(hovered.block);
    if (path) postToCms({ source: "manifest-preview", type: "select", path });
  });
  const addAbove = make("button", "pill");
  const addBelow = make("button", "pill");
  for (const [pill, operation] of [
    [addAbove, "insertBefore"],
    [addBelow, "insertAfter"],
  ] as const) {
    pill.type = "button";
    pill.addEventListener("mousedown", (event) => event.preventDefault());
    pill.addEventListener("click", () => {
      endTyping();
      op(operation, hovered.block);
    });
  }

  // Item bar: ↑ ↓ + ×
  const itemBar = make("div", "bar");
  const itemUp = button(itemBar, ICONS.up, () => op("moveUp", hovered.item));
  const itemDown = button(itemBar, ICONS.down, () => op("moveDown", hovered.item));
  const itemAdd = button(itemBar, ICONS.plus, () => op("insertAfter", hovered.item));
  const itemRemove = button(itemBar, ICONS.x, () => op("remove", hovered.item), "danger");

  // List: + Add …
  const listAdd = make("button", "pill");
  listAdd.type = "button";
  listAdd.addEventListener("mousedown", (event) => event.preventDefault());
  listAdd.addEventListener("click", () => {
    endTyping();
    op("append", hovered.list);
  });

  // Media: Replace
  const mediaBar = make("div", "bar");
  const mediaReplace = button(mediaBar, ICONS.image, () => {
    const path = pathOf(hovered.leaf);
    if (path) postToCms({ source: "manifest-preview", type: "media", path });
  });

  const show = (element: HTMLElement, visible: boolean) => (element.style.display = visible ? (element.classList.contains("box") ? "block" : "inline-flex") : "none");
  const place = (element: HTMLElement, x: number, y: number) => {
    element.style.left = `${Math.max(4, x)}px`;
    element.style.top = `${Math.max(4, y)}px`;
  };
  const rectOf = (element: HTMLElement) => {
    const rect = element.getBoundingClientRect();
    return { left: rect.left + window.scrollX, top: rect.top + window.scrollY, right: rect.right + window.scrollX, bottom: rect.bottom + window.scrollY, width: rect.width };
  };
  const t = (key: keyof EditLabels, item?: string) => (labels?.[key] ?? key).replace("{item}", item ?? "");
  const title = (element: HTMLElement, text: string) => {
    element.title = text;
    element.setAttribute("aria-label", text);
  };

  /** Draws the controls for what is hovered (or hides them). */
  const draw = () => {
    for (const key of ["leaf", "item", "list", "block"] as const) if (hovered[key] && !hovered[key]!.isConnected) hovered[key] = null;
    const editing = !!targets;

    // The leaf's outline (texts outline themselves).
    const leafTarget = target(hovered.leaf);
    if (editing && hovered.leaf && leafTarget && !hovered.leaf.hasAttribute("data-cms-editable")) {
      const rect = rectOf(hovered.leaf);
      Object.assign(box.style, { left: `${rect.left - 3}px`, top: `${rect.top - 3}px`, width: `${rect.width + 6}px`, height: `${rect.bottom - rect.top + 6}px` });
      show(box, true);
    } else show(box, false);

    // Media: Replace, centred on the image.
    if (editing && hovered.leaf && leafTarget?.media) {
      const rect = rectOf(hovered.leaf);
      mediaReplace.innerHTML = `${ICONS.image}<span>${t("replace")}</span>`;
      show(mediaBar, true);
      place(mediaBar, rect.left + rect.width / 2 - mediaBar.offsetWidth / 2, rect.top + (rect.bottom - rect.top) / 2 - 15);
    } else show(mediaBar, false);

    // Item bar at the item's top right.
    const item = target(hovered.item)?.item;
    if (editing && hovered.item && item) {
      const rect = rectOf(hovered.item);
      for (const [element, hidden] of [
        [itemAdd, item.fixed],
        [itemRemove, item.fixed],
      ] as const)
        element.style.display = hidden ? "none" : "";
      itemUp.disabled = item.index === 0;
      itemDown.disabled = item.index === item.count - 1;
      title(itemUp, t("moveUp"));
      title(itemDown, t("moveDown"));
      title(itemAdd, t("add", item.addLabel));
      title(itemRemove, t("remove"));
      show(itemBar, true);
      place(itemBar, rect.right - itemBar.offsetWidth, rect.top - 14);
    } else show(itemBar, false);

    // List: "+ Add …" under its last item.
    const list = target(hovered.list)?.list;
    if (editing && hovered.list && list && !list.fixed) {
      const rect = rectOf(hovered.list);
      listAdd.innerHTML = `${ICONS.plus}<span>${t("add", list.addLabel)}</span>`;
      show(listAdd, true);
      place(listAdd, rect.left + rect.width / 2, rect.bottom);
    } else show(listAdd, false);

    // Block bar on the block's top edge; "+ Add section" above the first and under each.
    const block = target(hovered.block);
    if (editing && hovered.block && block?.block) {
      const info = block.block;
      const rect = rectOf(hovered.block);
      blockName.textContent = info.hidden ? `${block.label} · ${t("hidden")}` : block.label;
      blockUp.disabled = info.index === 0;
      blockDown.disabled = info.index === info.count - 1;
      blockCopy.disabled = !info.known || !info.canAdd;
      blockHide.innerHTML = info.hidden ? ICONS.eye : ICONS.eyeOff;
      title(blockUp, t("moveUp"));
      title(blockDown, t("moveDown"));
      title(blockCopy, t("duplicate"));
      title(blockHide, info.hidden ? t("show") : t("hide"));
      title(blockRemove, t("remove"));
      title(blockFields, t("fields"));
      show(blockBar, true);
      place(blockBar, rect.left + 12, rect.top + 8);
      for (const [pill, visible, y] of [
        [addAbove, info.index === 0 && info.canAdd, rect.top],
        [addBelow, info.canAdd, rect.bottom],
      ] as const) {
        pill.innerHTML = `${ICONS.plus}<span>${t("addSection")}</span>`;
        show(pill, visible);
        place(pill, rect.left + rect.width / 2, y);
      }
    } else {
      show(blockBar, false);
      show(addAbove, false);
      show(addBelow, false);
    }
  };

  // ── Marking what can be typed into ──
  const decorate = () => {
    document.documentElement.classList.toggle("cms-editing", !!targets);
    pageStyle.textContent = PAGE_CSS(!!targets);
    for (const element of document.querySelectorAll<HTMLElement>(`[${FIELD}]`)) {
      const found = target(element);
      const typeable = !!found?.text && onlyText(element);
      if (typeable) {
        if (!element.hasAttribute("data-cms-editable")) {
          element.setAttribute("data-cms-editable", "");
          element.contentEditable = plaintextOnly ? "plaintext-only" : "true";
          element.spellcheck = true;
        }
        element.setAttribute("data-cms-placeholder", found!.label);
      } else if (element.hasAttribute("data-cms-editable")) {
        element.removeAttribute("data-cms-editable");
        element.removeAttribute("contenteditable");
      }
      element.toggleAttribute("data-cms-media", !!targets && !!found?.media);
      // Fields opened in the form by a click (choices, links…): outlined on hover.
      element.toggleAttribute("data-cms-leaf", !!targets && !!found && !typeable && !found.media && !found.item && !found.block && !found.list);
      if (element.hasAttribute("data-cms-hidden") && found) element.setAttribute("data-cms-hidden-label", `${t("hidden")}: ${found.label}`);
    }
    // Collapsed parts (FAQ answers) open, so every text can be reached.
    if (targets) for (const details of document.querySelectorAll("details:not([open])")) if (details.querySelector(`[${FIELD}]`)) (details as HTMLDetailsElement).open = true;
    draw();
  };

  let frame = 0;
  const schedule = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(decorate);
  };
  const observer = new MutationObserver(schedule);
  observer.observe(document.body, { childList: true, subtree: true });

  // ── Hover ──
  const onPointerMove = (event: PointerEvent) => {
    if (!targets) return;
    if (event.composedPath().includes(host)) return; // on the controls: keep them
    const next: typeof hovered = { leaf: null, item: null, list: null, block: null };
    for (let element = event.target as Element | null; element; element = element.parentElement) {
      if (!(element instanceof HTMLElement) || !element.hasAttribute(FIELD)) continue;
      const found = target(element);
      if (!found) continue;
      if (!next.leaf && !found.item && !found.block && !found.list) next.leaf = element;
      if (!next.item && found.item) next.item = element;
      if (!next.list && found.list) next.list = element;
      if (!next.block && found.block) next.block = element;
    }
    // A list's "+ Add" shows while its items are hovered too.
    if (!next.list && next.item) {
      const listPath = target(next.item)?.item?.list;
      next.list = listPath ? document.querySelector<HTMLElement>(`[${FIELD}="${CSS.escape(listPath)}"]`) : null;
    }
    if (next.leaf === hovered.leaf && next.item === hovered.item && next.list === hovered.list && next.block === hovered.block) return;
    Object.assign(hovered, next);
    draw();
  };

  // ── Clicks ──
  const onClick = (event: MouseEvent) => {
    if (event.composedPath().includes(host)) return;
    const element = event.target as Element | null;
    // Sections' wrappers aren't fields: a click on a section's background opens nothing.
    const marked = element?.closest<HTMLElement>(`[${FIELD}]:not([data-cms-block])`);
    // While editing, links don't navigate away from the page being edited.
    if (targets && element?.closest("a[href]")) event.preventDefault();
    if (!marked) return;
    const found = target(marked);
    if (targets && marked.hasAttribute("data-cms-editable")) {
      event.preventDefault(); // the caret is placed; don't follow a link or toggle a <summary>
      return;
    }
    if (targets && found?.media) {
      event.preventDefault();
      event.stopPropagation();
      postToCms({ source: "manifest-preview", type: "media", path: pathOf(marked) });
      return;
    }
    // A list item's or section's own background: nothing to open.
    if (targets && found && (found.item || found.block || found.list) && !found.text) return;
    event.preventDefault();
    event.stopPropagation();
    postToCms({ source: "manifest-preview", type: "select", path: pathOf(marked) });
  };

  // ── Typing ──
  const editableOf = (event: Event) => {
    const element = event.target as HTMLElement | null;
    return element?.hasAttribute?.("data-cms-editable") ? element : null;
  };
  const onFocusIn = (event: FocusEvent) => {
    const element = editableOf(event);
    if (element && !typed.has(element)) {
      const nodes = Array.from(element.childNodes);
      typed.set(element, { nodes, values: nodes.map((node) => node.nodeValue) });
    }
  };
  const onInput = (event: Event) => {
    const element = editableOf(event);
    if (!element) return;
    const found = target(element);
    postToCms({ source: "manifest-preview", type: "input", path: pathOf(element), value: readText(element, !!found?.text?.multiline) });
  };
  const insertText = (text: string) => document.execCommand("insertText", false, text);
  const onKeyDown = (event: KeyboardEvent) => {
    const element = editableOf(event);
    if (!element) return;
    const multiline = !!target(element)?.text?.multiline;
    if (event.key === "Escape" || (event.key === "Enter" && !multiline)) {
      event.preventDefault();
      element.blur();
    } else if (event.key === "Enter" && !plaintextOnly) {
      event.preventDefault();
      insertText("\n");
    } else if (event.key === " " && element.closest("button, summary")) {
      // A space would press the button or toggle the <summary> around the text.
      event.preventDefault();
      insertText(" ");
    }
    event.stopPropagation();
  };
  const onKeyUp = (event: KeyboardEvent) => {
    if (editableOf(event) && event.key === " ") event.preventDefault();
  };
  const onPaste = (event: ClipboardEvent) => {
    const element = editableOf(event);
    if (!element || plaintextOnly) return;
    event.preventDefault();
    insertText(event.clipboardData?.getData("text/plain") ?? "");
  };

  // ── Outline of the field focused in the form ──
  let outlined: HTMLElement | null = null;
  const clearOutline = () => {
    if (outlined) {
      outlined.style.outline = "";
      outlined.style.outlineOffset = "";
    }
    outlined = null;
  };

  const onMessage = (event: MessageEvent) => {
    const message = readCmsMessage(event, window.location.origin);
    if (message?.type === "editing") {
      targets = message.targets;
      labels = message.labels;
      if (!targets) Object.assign(hovered, { leaf: null, item: null, list: null, block: null });
      decorate();
    } else if (message?.type === "focus") {
      clearOutline();
      const element = document.querySelector<HTMLElement>(`[${FIELD}="${CSS.escape(message.path)}"]`);
      if (!element || element === document.activeElement) return;
      element.style.outline = `2px solid ${ACCENT}`;
      element.style.outlineOffset = "3px";
      outlined = element;
      element.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  };

  const onScroll = () => targets && draw();
  decorate();
  document.addEventListener("pointermove", onPointerMove, { passive: true });
  document.addEventListener("click", onClick, true);
  document.addEventListener("focusin", onFocusIn);
  document.addEventListener("input", onInput);
  document.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("keyup", onKeyUp, true);
  document.addEventListener("paste", onPaste, true);
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", onScroll);
  window.addEventListener("message", onMessage);
  return () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
    clearOutline();
    pageStyle.remove();
    host.remove();
    document.documentElement.classList.remove("cms-editing");
    for (const element of document.querySelectorAll<HTMLElement>("[data-cms-editable], [data-cms-leaf], [data-cms-media]")) {
      for (const name of ["data-cms-editable", "contenteditable", "data-cms-leaf", "data-cms-media", "data-cms-placeholder"]) element.removeAttribute(name);
    }
    document.removeEventListener("pointermove", onPointerMove);
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("focusin", onFocusIn);
    document.removeEventListener("input", onInput);
    document.removeEventListener("keydown", onKeyDown, true);
    document.removeEventListener("keyup", onKeyUp, true);
    document.removeEventListener("paste", onPaste, true);
    window.removeEventListener("scroll", onScroll);
    window.removeEventListener("resize", onScroll);
    window.removeEventListener("message", onMessage);
  };
}
