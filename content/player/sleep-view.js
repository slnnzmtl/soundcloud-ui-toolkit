/**
 * Standalone player — sleep timer button and its menu. Renders the plain state
 * sleep.js reports.
 */
(function (global) {
  if (global.window && global.window !== global.window.top) {
    return;
  }
  const NS = (global.__scxPlayer = global.__scxPlayer || {});

  /**
   * @param {{
   *   document: Document,
   *   player: HTMLElement,
   *   root: ShadowRoot,
   *   onPick: (choice: number|"track"|"off") => void,
   *   onMenuChange: () => void,
   * }} options
   */
  function createSleepControl(options) {
    const { document: doc, player, root } = options;
    const { el, icon, iconButton } = NS.dom;
    const { MINUTES, leftText } = NS.sleepUtil;
    let open = false;

    const button = iconButton(doc, "sleep", "Sleep timer", "sm sleep", {
      "aria-haspopup": "menu",
      "aria-expanded": "false",
    });
    const left = el(doc, "span", { className: "sleep-left", hidden: true });
    button.appendChild(left);

    const menu = el(doc, "div", { className: "menu sleep-menu", role: "menu", "aria-label": "Sleep timer", hidden: true });
    const fade = NS.vanishing(menu, { opacity: 0, transform: "translateY(-6px) scale(.97)" });
    menu.appendChild(el(doc, "p", { className: "menu-title", "aria-hidden": "true", text: "Pause the music after" }));

    function item(role, text, choice) {
      const node = el(doc, "button", { type: "button", role, className: "menu-item", tabindex: "-1" }, [
        el(doc, "span", { text }),
      ]);
      node.addEventListener("click", () => {
        setOpen(false, true);
        options.onPick(choice);
      });
      return node;
    }

    const choices = new Map();
    for (const choice of [...MINUTES, "track"]) {
      const node = item("menuitemradio", choice === "track" ? "End of this track" : `${choice} minutes`, choice);
      node.appendChild(icon(doc, "check"));
      choices.set(choice, node);
      menu.appendChild(node);
    }
    const offRule = el(doc, "div", { className: "menu-rule", role: "separator" });
    const off = item("menuitem", "Turn off timer", "off");
    menu.append(offRule, off);

    /** @returns {boolean} whether the menu was open */
    function setOpen(next, refocus) {
      if (open === next) {
        return false;
      }
      open = next;
      button.setAttribute("aria-expanded", String(open));
      if (open) {
        fade.show(true);
        const chosen = menu.querySelector('[aria-checked="true"]');
        (chosen || choices.get(MINUTES[0])).focus({ preventScroll: true });
      } else {
        if (refocus) {
          button.focus({ preventScroll: true });
        }
        fade.hide(!player.classList.contains("reduced"));
      }
      options.onMenuChange();
      return true;
    }

    button.addEventListener("click", () => setOpen(!open, true));
    menu.addEventListener("keydown", (event) => {
      const items = [...menu.querySelectorAll(".menu-item:not([hidden])")];
      const at = items.indexOf(root.activeElement);
      const moves = {
        ArrowDown: (at + 1) % items.length,
        ArrowUp: (at - 1 + items.length) % items.length,
        Home: 0,
        End: items.length - 1,
      };
      if (event.key in moves) {
        event.preventDefault();
        items[moves[event.key]].focus();
      } else if (event.key === "Tab") {
        // Back to the button; the player's own Tab handling then moves on.
        setOpen(false, true);
      }
    });
    player.addEventListener("pointerdown", (event) => {
      const path = event.composedPath();
      if (!path.includes(menu) && !path.includes(button)) {
        setOpen(false, false);
      }
    });

    function render(state) {
      const text = leftText(state);
      const on = state.mode !== "off";
      if (left.textContent !== text) {
        left.textContent = text;
        const spoken = state.mode === "track" ? "stops at the end of this track" : `${text} left`;
        button.setAttribute("aria-label", on ? `Sleep timer, ${spoken}` : "Sleep timer");
      }
      left.hidden = !on;
      button.classList.toggle("on", on);
      const chosen = state.mode === "track" ? "track" : state.minutes;
      for (const [choice, node] of choices) {
        node.setAttribute("aria-checked", String(choice === chosen));
      }
      if (!on && root.activeElement === off) {
        choices.get(MINUTES[0]).focus({ preventScroll: true });
      }
      offRule.hidden = !on;
      off.hidden = !on;
    }
    render({ mode: "off", minutes: null, leftSec: null });

    return { button, menu, render, isOpen: () => open, close: (refocus) => setOpen(false, refocus) };
  }

  NS.createSleepControl = createSleepControl;
})(typeof globalThis !== "undefined" ? globalThis : self);
