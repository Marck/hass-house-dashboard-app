// Where something is: the page (live.js, model.js) and the backend (commands.js, for a device that may only use some
// rooms) go by the same rules. Pure.

/** The name without its device's name in front, for a tile under that device's heading; null when it has none. */
export function shortName(full, device) {
  if (!device || !full.toLowerCase().startsWith(device.toLowerCase())) return null;
  if (!/[\s\-–:·|/]/.test(full.charAt(device.length))) return null; // the whole word: "Desk clocks" is another name
  const rest = full.slice(device.length).replace(/^[\s\-–:·|/]+/, '');
  return rest && rest !== full ? rest : null;
}
/**
 * The area a speaker, scene or script is named after, for one that has none in Home Assistant: a speaker group or a
 * scene has no device, and a speaker is often only called "Kitchen". A speaker's name is the area's name as a
 * whole; a scene's name starts with it ("Kitchen - Cooking").
 */
export function areaByName(kind, name, areas) {
  const same = (a) => String(a.name || '').trim().toLowerCase() === name.trim().toLowerCase();
  if (kind === 'speaker') return areas.find(same) || null;
  if (kind !== 'scene') return null;
  return areas.filter((a) => shortName(name, String(a.name || ''))).sort((a, b) => b.name.length - a.name.length)[0] || null;
}

/** Whether something is in a room of the household: by its area or added by hand, unless it was taken out. */
export const inRoom = (room, id, area) => !(room.exclude || []).includes(id)
  && ((Boolean(area) && (room.areas || []).includes(area)) || (room.include || []).includes(id));
