/**
 * A small menu under a button, like the library cards' ⋯: arrow keys move in
 * it, Escape or a press anywhere else closes it. One at a time.
 */
export interface MenuItem {
  key: string;
  label: string;
  danger?: boolean;
}

let close: (() => void) | null = null;

/** Opens the menu, or closes it when it is this button's and open already. "-" between groups. */
export function openMenu(button: HTMLElement, items: (MenuItem | "-")[], pick: (key: string) => void): void {
  const wasOpen = button.getAttribute("aria-expanded") === "true";
  close?.();
  if (wasOpen) return;
  const menu = document.createElement("div");
  menu.className = "card-menu";
  menu.setAttribute("role", "menu");
  for (const item of items) {
    if (item === "-") {
      menu.append(document.createElement("hr"));
      continue;
    }
    const b = document.createElement("button");
    b.setAttribute("role", "menuitem");
    b.dataset.menu = item.key;
    b.textContent = item.label;
    b.classList.toggle("danger-item", !!item.danger);
    menu.append(b);
  }
  document.body.append(menu);
  // Under the button, kept on screen.
  const at = button.getBoundingClientRect();
  const box = menu.getBoundingClientRect();
  menu.style.left = `${Math.min(window.innerWidth - box.width - 8, Math.max(8, at.right - box.width))}px`;
  menu.style.top = `${at.bottom + 4 + box.height <= window.innerHeight - 8 ? at.bottom + 4 : Math.max(8, at.top - 4 - box.height)}px`;
  button.setAttribute("aria-expanded", "true");
  const buttons = [...menu.querySelectorAll<HTMLElement>("button")];
  buttons[0]?.focus();

  const away = (e: Event) => {
    if (e instanceof KeyboardEvent) {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      button.focus();
    } else if (menu.contains(e.target as Node) || button.contains(e.target as Node)) {
      return;
    }
    shut();
  };
  const shut = () => {
    document.removeEventListener("pointerdown", away, true);
    document.removeEventListener("wheel", away, true);
    document.removeEventListener("keydown", away, true);
    button.setAttribute("aria-expanded", "false");
    menu.remove();
    if (close === shut) close = null;
  };
  close = shut;
  document.addEventListener("pointerdown", away, true);
  document.addEventListener("wheel", away, { capture: true, passive: true });
  document.addEventListener("keydown", away, true);
  menu.addEventListener("keydown", (e) => {
    // Its keys are its own: none of them counts a row.
    e.stopPropagation();
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const i = buttons.indexOf(document.activeElement as HTMLElement);
    buttons[(i + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length]?.focus();
  });
  menu.addEventListener("click", (e) => {
    const key = (e.target as HTMLElement).closest<HTMLElement>("button")?.dataset.menu;
    if (!key) return;
    shut();
    pick(key);
  });
}
