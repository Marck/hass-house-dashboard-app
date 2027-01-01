// Dragging in the editors: a card to another place, a room or part over the
// floor's grid, and a lamp inside its room. By finger, pen or mouse; everything it does has buttons as well.
// main.js says what a drop means. The decisions are pure so they can be tested.

/** Below this distance it is a tap. */
const START_PX = 6;
const EDGE_PX = 90;

/** Whether a drop at this point goes before the card there: its left half where cards are side by side, else its upper half. */
export const dropsBefore = ({ left, top, width, height }, x, y, sideBySide) => (sideBySide ? x < left + width / 2 : y < top + height / 2);

/** Which card the dropped one comes before: the target itself, or the one after it. ids: that place's cards, in order. */
export function cardAfter(ids, target, before, dragged) {
  const rest = ids.filter((id) => id !== dragged);
  return rest[rest.indexOf(target) + (before ? 0 : 1)] || null;
}

/** The position after a drag over dx, dy grid units: moved, or with sizing its far corner moved. Snapped to half units. */
export function draggedPos([x, y, w, h], dx, dy, sizing) {
  const half = (v) => Math.round(v * 2) / 2;
  return sizing ? [x, y, Math.max(1, w + half(dx)), Math.max(1, h + half(dy))] : [x + half(dx), y + half(dy), w, h];
}

/** Where a lamp is after a drag over dx, dy grid units: inside its room. [x, y] on the grid. */
export const draggedLamp = ([x, y], dx, dy, [rx, ry, w, h]) => [Math.max(rx, Math.min(rx + w, x + dx)), Math.max(ry, Math.min(ry + h, y + dy))];

export function enableDrag(root, { card, plan, planFree, lamp }) {
  let drag = null;

  const mark = (el, cls) => {
    if (drag.marked && drag.marked !== el) drag.marked.classList.remove('is-before', 'is-after', 'is-over');
    drag.marked = el;
    if (!el) return;
    ['is-before', 'is-after', 'is-over'].forEach((name) => el.classList.toggle(name, name === cls));
  };

  function overCard(x, y) {
    const { slot } = drag;
    const at = document.elementFromPoint(x, y);
    const grid = at && at.closest('.grid');
    drag.drop = null;
    if (!grid || !root.contains(grid) || (slot.parentNode.dataset.place && !grid.dataset.place)) return mark(null);
    const target = at.closest('[data-card]');
    const place = grid.dataset.place || '';
    if (!place && grid !== slot.parentNode) return mark(null);
    if (!target) {
      drag.drop = { place, before: null };
      return mark(grid, 'is-over');
    }
    if (target === slot) return mark(null);
    const box = target.getBoundingClientRect();
    const mates = Array.from(grid.children).filter((el) => el !== slot && el.dataset.card);
    // Alone in its row or in a column: above or below. Otherwise left or right of it.
    const sideBySide = mates.some((el) => el !== target && Math.abs(el.getBoundingClientRect().top - box.top) < 20) || (grid.clientWidth > box.width * 1.4);
    const before = dropsBefore(box, x, y, sideBySide);
    drag.drop = { place, before: cardAfter(Array.from(grid.children).map((el) => el.dataset.card).filter(Boolean), target.dataset.card, before, slot.dataset.card) };
    return mark(target, before ? 'is-before' : 'is-after');
  }

  function follow() {
    const { x, y } = drag;
    if (drag.kind === 'card') {
      drag.slot.style.transform = `translate(${x - drag.x0}px, ${y - drag.y0 + window.scrollY - drag.scroll0}px)`;
      overCard(x, y);
      return;
    }
    if (drag.kind === 'lamp') {
      drag.to = draggedLamp(drag.pos, (x - drag.x0) / drag.unit, (y - drag.y0 + window.scrollY - drag.scroll0) / drag.unit, drag.room);
      Object.assign(drag.slot.style, { left: `${((drag.to[0] + drag.margin) / drag.cols) * 100}%`, top: `${((drag.to[1] + drag.margin) / drag.rows) * 100}%` });
      return;
    }
    const pos = draggedPos(drag.pos, (x - drag.x0) / drag.unit, (y - drag.y0 + window.scrollY - drag.scroll0) / drag.unit, drag.kind === 'size');
    if (drag.to && pos.join() === drag.to.join()) return;
    drag.to = pos;
    const pct = (v, of) => `${(v / of) * 100}%`;
    Object.assign(drag.slot.style, { left: pct(pos[0] + drag.margin, drag.cols), top: pct(pos[1] + drag.margin, drag.rows), width: pct(pos[2], drag.cols), height: pct(pos[3], drag.rows) });
    drag.slot.classList.toggle('is-blocked', !planFree(drag.slot.dataset.item, pos));
  }

  function stop(done) {
    const was = drag;
    if (!was) return;
    window.clearInterval(was.timer);
    if (was.moving) {
      mark(null);
      was.slot.classList.remove('is-dragged', 'is-blocked');
      if (was.kind === 'card') was.slot.style.transform = '';
    }
    drag = null;
    if (!was.moving) return;
    if (was.kind === 'card') {
      if (done && was.drop) card(was.slot.dataset.card, was.drop.place, was.drop.before);
      return;
    }
    const back = was.slot.getAttribute('data-style');
    const drop = () => {
      if (was.kind !== 'lamp') return plan(was.slot.dataset.item, was.to);
      const [x, y, w, h] = was.room;
      return lamp(was.slot.dataset.item, [(was.to[0] - x) / w, (was.to[1] - y) / h]);
    };
    if (!done || !was.to || !drop()) was.slot.style.cssText = back;
  }

  root.addEventListener('pointerdown', (event) => {
    const grip = event.target.closest ? event.target.closest('[data-drag]') : null;
    if (!grip || drag || event.button > 0) return;
    const { clientX: x, clientY: y } = event;
    const kind = grip.dataset.drag;
    const slot = grip.closest(kind === 'card' ? '[data-card]' : '[data-item]');
    drag = { kind, slot, x, y, x0: x, y0: y, scroll0: window.scrollY, id: event.pointerId, moving: false };
    if (kind !== 'card') {
      const { cols, rows, margin } = slot.parentNode.dataset;
      Object.assign(drag, { cols: Number(cols), rows: Number(rows), margin: Number(margin), pos: slot.dataset.pos.split(',').map(Number), room: (slot.dataset.room || '').split(',').map(Number), unit: slot.parentNode.clientWidth / Number(cols) });
    }
    // Near the top or bottom edge the page scrolls along, so a card can go to a place that is not on the screen.
    drag.timer = window.setInterval(() => {
      if (!drag || !drag.moving || drag.kind !== 'card') return;
      const by = drag.y < EDGE_PX ? -14 : drag.y > window.innerHeight - EDGE_PX ? 14 : 0;
      if (by) {
        window.scrollBy(0, by);
        follow();
      }
    }, 25);
  });
  document.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    [drag.x, drag.y] = [event.clientX, event.clientY];
    if (!drag.moving) {
      if (Math.hypot(drag.x - drag.x0, drag.y - drag.y0) < START_PX) return;
      drag.moving = true;
      drag.slot.classList.add('is-dragged');
    }
    follow();
  });
  document.addEventListener('pointerup', (event) => { if (drag && event.pointerId === drag.id) stop(true); });
  document.addEventListener('pointercancel', () => stop(false));
  document.addEventListener('keydown', (event) => { if (drag && event.key === 'Escape') stop(false); });
}
