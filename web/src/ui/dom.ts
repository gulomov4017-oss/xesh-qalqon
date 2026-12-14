// The only way the interface builds elements. Text always becomes a Text
// node (never parsed as HTML), event-handler attributes are refused, and
// links may only point to https:, this site, or an in-page anchor.

export type Child = Node | string | null | undefined | false;
export type AttrValue = string | number | boolean | null | undefined;
export type Attrs = Readonly<Record<string, AttrValue>>;

const SAFE_HREF = /^(?:https:\/\/|#|db\/|\.\/|blob:)/;

export class DomSafetyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DomSafetyError';
  }
}

export function setAttr(element: Element, name: string, value: AttrValue): void {
  const lower = name.toLowerCase();
  if (lower.startsWith('on') || lower === 'style' || lower === 'srcdoc') {
    throw new DomSafetyError(`attribute not allowed: ${name}`);
  }
  if (value === null || value === undefined || value === false) {
    element.removeAttribute(name);
    return;
  }
  const text = value === true ? '' : String(value);
  if ((lower === 'href' || lower === 'src' || lower === 'action') && !SAFE_HREF.test(text)) {
    throw new DomSafetyError(`URL not allowed in ${name}`);
  }
  element.setAttribute(name, text);
}

export function append(parent: Node, ...children: readonly Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) {
      continue;
    }
    parent.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: readonly Child[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    setAttr(element, name, value);
  }
  append(element, ...children);
  return element;
}

/** Removes every child (no innerHTML). */
export function clear(node: Node): void {
  while (node.firstChild !== null) {
    node.removeChild(node.firstChild);
  }
}

export function replaceChildren(node: Node, ...children: readonly Child[]): void {
  clear(node);
  append(node, ...children);
}
