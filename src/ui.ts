export function element<K extends keyof HTMLElementTagNameMap>(tag: K, content = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.textContent = content;
  return node;
}

export function button(label: string, action: () => void): HTMLButtonElement {
  const node = element("button", label);
  node.type = "button";
  node.addEventListener("click", action);
  return node;
}

export function statusNode(): HTMLParagraphElement {
  const node = element("p");
  node.setAttribute("role", "status");
  return node;
}

export function message(error: unknown): string {
  return error instanceof Error ? error.message : "The request failed. Try again.";
}
