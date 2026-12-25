// A DOM just big enough to run the app's custom elements in Node: elements, attributes, bubbling events and
// connect/disconnect callbacks. Call `installDom()` before importing a module that defines an element.

type Listener = (e: Event) => void;

export interface Rect { left: number; top: number; right: number; bottom: number }

export class FakeElement {
  tagName = "";
  className = "";
  parent: FakeElement | null = null;
  children: (FakeElement | string)[] = [];
  value = "";
  rect: Rect = { left: 0, top: 0, right: 10, bottom: 10 };
  readonly attributes = new Map<string, string>();
  readonly #listeners = new Map<string, Set<Listener>>();

  readonly classList = {
    contains: (name: string): boolean => this.className.split(" ").includes(name),
    add: (name: string): void => this.classList.toggle(name, true),
    remove: (name: string): void => this.classList.toggle(name, false),
    toggle: (name: string, on: boolean): void => {
      const names = this.className.split(" ").filter((n) => n && n !== name);
      this.className = (on ? [...names, name] : names).join(" ");
    },
  };

  get dataset(): Record<string, string | undefined> {
    return { index: this.attributes.get("data-index") };
  }

  get isConnected(): boolean {
    return this.tagName === "body" || (this.parent?.isConnected ?? false);
  }

  get elements(): FakeElement[] {
    return this.children.filter((c): c is FakeElement => typeof c !== "string");
  }

  get textContent(): string {
    return this.children.map((c) => (typeof c === "string" ? c : c.textContent)).join("");
  }

  set textContent(text: string) {
    this.replaceChildren(text);
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  append(...nodes: (FakeElement | string)[]): void {
    for (const node of nodes) {
      if (typeof node !== "string") {
        node.remove();
        node.parent = this;
      }
      this.children.push(node);
      if (typeof node !== "string" && node.isConnected) notify(node, "connectedCallback");
    }
  }

  replaceChildren(...nodes: (FakeElement | string)[]): void {
    for (const child of this.elements) child.remove();
    this.children = [];
    this.append(...nodes);
  }

  remove(): void {
    const parent = this.parent;
    if (!parent) return;
    const was = this.isConnected;
    parent.children.splice(parent.children.indexOf(this), 1);
    this.parent = null;
    if (was) notify(this, "disconnectedCallback");
  }

  focus(): void {}

  getBoundingClientRect(): Rect {
    return this.rect;
  }

  closest(selector: string): FakeElement | null {
    const attribute = selector.slice(1, -1);
    return this.attributes.has(attribute) ? this : (this.parent?.closest(selector) ?? null);
  }

  addEventListener(type: string, listener: Listener): void {
    if (!this.#listeners.has(type)) this.#listeners.set(type, new Set());
    this.#listeners.get(type)!.add(listener);
  }

  removeEventListener(type: string, listener: Listener): void {
    this.#listeners.get(type)?.delete(listener);
  }

  dispatchEvent(e: Event): boolean {
    Object.defineProperty(e, "target", { value: this, configurable: true });
    for (let el: FakeElement | null = this; el; el = e.bubbles ? el.parent : null) {
      Object.defineProperty(e, "currentTarget", { value: el, configurable: true });
      for (const listener of el.#listeners.get(e.type) ?? []) listener(e);
    }
    return !e.defaultPrevented;
  }

  /** Every element below this one with the class, in document order. */
  all(className: string): FakeElement[] {
    return this.elements.flatMap((c) => [...(c.classList.contains(className) ? [c] : []), ...c.all(className)]);
  }

  /** Every element below this one with the tag. */
  tags(tag: string): FakeElement[] {
    return this.elements.flatMap((c) => [...(c.tagName === tag ? [c] : []), ...c.tags(tag)]);
  }
}

function notify(el: FakeElement, callback: "connectedCallback" | "disconnectedCallback"): void {
  (el as unknown as Record<string, (() => void) | undefined>)[callback]?.();
  for (const child of [...el.elements]) notify(child, callback);
}

/** Fires an event of `type` at `el`, with `props` on it, and returns it. A disabled button gets no clicks. */
export function fire(el: FakeElement, type: string, props: Record<string, unknown> = {}): Event {
  const e = new Event(type, { bubbles: type !== "pointerleave", cancelable: true });
  for (const [key, value] of Object.entries(props)) Object.defineProperty(e, key, { value });
  if (!(type === "click" && el.attributes.has("disabled"))) el.dispatchEvent(e);
  return e;
}

/** Sets the DOM globals the elements use. */
export function installDom(): { body: FakeElement; window: FakeElement; document: FakeElement & { hidden: boolean; createElement(tag: string): FakeElement } } {
  const registry = new Map<string, new () => FakeElement>();
  const body = new FakeElement();
  body.tagName = "body";
  const window = Object.assign(new FakeElement(), { setInterval: () => 0 });
  const document = Object.assign(new FakeElement(), {
    hidden: false,
    documentElement: new FakeElement(),
    createElement(tag: string): FakeElement {
      const el = new (registry.get(tag) ?? FakeElement)();
      el.tagName = tag;
      return el;
    },
  });
  const globals: Record<string, unknown> = {
    HTMLElement: FakeElement,
    customElements: { define: (tag: string, c: new () => FakeElement) => registry.set(tag, c) },
    document,
    window,
  };
  for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  return { body, window, document };
}
