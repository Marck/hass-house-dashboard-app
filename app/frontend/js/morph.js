// Bring the live page in line with freshly rendered markup while keeping every
// node that did not change. A background update then leaves an open sheet, a
// pressed button, a loaded picture, a scrolled list and the field with the
// focus as the very same nodes; only what changed is touched.
//
// Pairs children by position. A pair only counts as the same node when its
// type, tag, id and data-fid agree; anything else is replaced whole, so one
// control never turns into another. Every listener lives on the root
// (main.js), so keeping or replacing a node never loses a handler.

const key = (node) => (node.nodeType === 1 ? `${node.nodeName}|${node.getAttribute('id') || ''}|${node.getAttribute('data-fid') || ''}` : `#${node.nodeType}`);

function syncAttributes(cur, next) {
  for (const { name, value } of Array.from(next.attributes)) {
    if (cur.getAttribute(name) !== value) cur.setAttribute(name, value);
  }
  // The style of a data-style node is applied after the patch (applyStyles).
  const styled = next.hasAttribute('data-style');
  for (const { name } of Array.from(cur.attributes)) {
    if (next.hasAttribute(name) || (styled && name === 'style')) continue;
    // Safari 15 takes removing the style attribute for an inline style, which the page does not allow: it refuses and keeps the style.
    if (name === 'style' && cur.style) cur.style.cssText = '';
    else cur.removeAttribute(name);
  }
}

/** A form control shows what the markup says, like after a full render. */
function syncField(cur, next) {
  const tag = cur.nodeName;
  if (tag === 'INPUT') {
    if (cur.value !== next.value) cur.value = next.value;
    if (cur.checked !== next.checked) cur.checked = next.checked;
  } else if (tag === 'TEXTAREA') {
    if (cur.value !== next.value) cur.value = next.value;
  } else if (tag === 'SELECT') {
    if (cur.selectedIndex !== next.selectedIndex) cur.selectedIndex = next.selectedIndex;
  }
}

function morphNode(cur, next, focused) {
  if (cur.nodeType !== 1) {
    if (cur.nodeValue !== next.nodeValue) cur.nodeValue = next.nodeValue;
    return;
  }
  // The field being used is left exactly as it is: its text, its open picker.
  if (cur === focused) return;
  syncAttributes(cur, next);
  morphChildren(cur, next, focused);
  syncField(cur, next);
}

/**
 * Make cur's children match next's. next is consumed: its new nodes move into
 * cur. focused is the element that must not be touched (document.activeElement).
 */
export function morphChildren(cur, next, focused) {
  const have = Array.from(cur.childNodes);
  const want = Array.from(next.childNodes);
  want.forEach((node, i) => {
    const old = have[i];
    if (!old) cur.appendChild(node);
    else if (key(old) === key(node)) morphNode(old, node, focused);
    else cur.replaceChild(node, old);
  });
  for (let i = want.length; i < have.length; i += 1) cur.removeChild(have[i]);
}
