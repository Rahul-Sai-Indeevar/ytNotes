/**
 * Keyboard firewall.
 *
 * Registered at document_start, before YouTube's own scripts. When a key
 * event originates inside the notes panel we stop it before any page-level
 * listener can see it. Native editing still happens because we do not cancel
 * the default action for ordinary keys.
 *
 * The editor is a light-DOM contenteditable element rendered through a shadow
 * slot, so even if a page listener was registered before this one, its own
 * "is the user typing?" check sees the real editing element.
 */
let getPanel = () => null;
let installed = false;

export function installKeyboardFirewall(panelGetter) {
  if (installed) return;
  installed = true;
  getPanel = panelGetter;

  const isPanelEvent = (event) => {
    const host = getPanel()?.getHost();
    if (!host) return false;
    if (event.target instanceof Node && host.contains(event.target)) return true;
    const path = event.composedPath?.() ?? [];
    return path.includes(host);
  };

  const onKeyDown = (event) => {
    if (!isPanelEvent(event)) return;
    if (event.isComposing || event.keyCode === 229) return;

    // Let the panel handle its own shortcuts and accessibility keys first.
    getPanel()?.handlePanelKey?.(event);

    // stopPropagation is not enough: YouTube may have a listener on the same
    // window-capture target. stopImmediatePropagation is what the spike
    // proved necessary.
    event.stopImmediatePropagation();
  };

  const onOtherKeyEvent = (event) => {
    if (!isPanelEvent(event)) return;
    if (event.isComposing || event.keyCode === 229) return;
    event.stopImmediatePropagation();
  };

  window.addEventListener("keydown", onKeyDown, {
    capture: true,
    passive: false,
  });
  window.addEventListener("keyup", onOtherKeyEvent, {
    capture: true,
    passive: false,
  });
  window.addEventListener("keypress", onOtherKeyEvent, {
    capture: true,
    passive: false,
  });
}
