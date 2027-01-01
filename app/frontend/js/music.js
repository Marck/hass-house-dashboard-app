// Music over several speakers: which players are managed, what is playing
// where, and the commands on one target. A target is a speaker, a permanent
// speaker group (its own media player in Home Assistant) or a temporary group
// made here.
//
// Everything is pure and works on the normalized data, so Phase 2 only has to
// fill d.speakers and d.tempGroups from Home Assistant.
import { clamp } from './util.js';

export const ACTIVE_STATES = ['playing', 'paused'];
/** At least this many speakers make a group. */
export const GROUP_MIN = 2;

const isActive = (p) => Boolean(p) && ACTIVE_STATES.includes(p.state);
// Keys are translation keys in the demo and literal names ({ text }) when live.
const keyOf = (k) => (k && typeof k === 'object' ? `=${k.text}` : k);
const sameMedia = (a, b) => keyOf(a.titleKey) === keyOf(b.titleKey) && keyOf(a.artistKey) === keyOf(b.artistKey);

/** Whether a player offers a control right now. An unavailable player offers none. */
export const can = (p, feature) => Boolean(p) && p.state !== 'unavailable' && p.features.includes(feature);

export const tempGroup = (d, id) => d.tempGroups.find((g) => g.id === id) || null;

/**
 * Resolve an id to a target: { id, kind, player, members }. For a temporary
 * group the player is its first member, which leads the group.
 */
export function target(d, cfg, id) {
  const temp = tempGroup(d, id);
  if (temp) return { id, kind: 'temp', player: d.speakers[temp.members[0]] || null, members: temp.members };
  const p = d.speakers[id];
  if (!p || !cfg.music.players.includes(id)) return null;
  const members = p.kind === 'group' ? (cfg.music.members[id] || []).filter((m) => d.speakers[m]) : [];
  return { id, kind: p.kind, player: p, members };
}

/**
 * The speakers of a group that plays, for a volume of their own. Empty when
 * nothing plays or when none of them can be set from here.
 */
export function volumeMembers(d, t) {
  if (!t || !isActive(t.player)) return [];
  return t.members.some((m) => hasVolume(d.speakers[m])) ? t.members : [];
}

/** Whether a player's volume is known and can be set. Home Assistant leaves the volume out for a player that is off. */
export const hasVolume = (p) => can(p, 'volume') && p.state !== 'off';

/** The volume after a tap on plus (1) or minus (-1), from the one on the screen; null when it cannot go there. */
export function stepVolume(p, by) {
  if (!p || !hasVolume(p)) return null;
  const next = clamp(p.volume + Number(by), 0, 100);
  return Number.isFinite(next) && next !== p.volume ? next : null;
}

/** Managed players that exist, in the user's order, and the configured ones that do not. */
export function managed(d, cfg) {
  return {
    list: cfg.music.players.filter((id) => d.speakers[id]),
    missing: cfg.music.players.filter((id) => !d.speakers[id]),
  };
}

/**
 * The player shown when nothing chose otherwise: the preferred one, else the
 * first managed. While that one is unavailable, the first that is not: a card
 * with only "unavailable" on it hides the speakers that work.
 */
export function defaultPlayer(d, cfg) {
  const { list } = managed(d, cfg);
  const usable = (id) => d.speakers[id].state !== 'unavailable';
  const first = list.includes(cfg.music.preferred) ? cfg.music.preferred : list[0] || null;
  return first === null || usable(first) ? first : list.find(usable) || first;
}

/**
 * Everything that is playing or paused, one entry per target. A member of a
 * group is left out while it plays what the group plays; a member doing
 * something of its own stays. With multi-speaker support off, only the default
 * player counts.
 */
export function sessions(d, cfg) {
  const { list } = managed(d, cfg);
  if (!cfg.music.multi) {
    const only = defaultPlayer(d, cfg);
    return only && isActive(d.speakers[only]) ? [only] : [];
  }
  const hidden = new Set();
  const leaders = {};
  d.tempGroups.forEach((g) => {
    g.members.forEach((m) => hidden.add(m));
    leaders[g.members[0]] = g.id;
  });
  list.forEach((id) => {
    const p = d.speakers[id];
    if (p.kind !== 'group' || !isActive(p)) return;
    (cfg.music.members[id] || []).forEach((m) => {
      if (isActive(d.speakers[m]) && sameMedia(d.speakers[m], p)) hidden.add(m);
    });
  });
  const out = [];
  list.forEach((id) => {
    if (leaders[id] && isActive(d.speakers[id])) out.push(leaders[id]);
    else if (!hidden.has(id) && isActive(d.speakers[id])) out.push(id);
  });
  return out;
}

/** Which session the card shows: the one asked for, else the default player, else one that plays. */
export function selected(d, cfg, wanted) {
  const list = sessions(d, cfg);
  if (list.includes(wanted)) return wanted;
  const preferred = defaultPlayer(d, cfg);
  if (list.includes(preferred)) return preferred;
  return list.find((id) => target(d, cfg, id).player.state === 'playing') || list[0] || null;
}

/** The speakers and groups that can start a favourite now. With multi-speaker support off that is the default player only. */
export function favPlayers(d, cfg) {
  const list = cfg.music.multi ? managed(d, cfg).list : [defaultPlayer(d, cfg)];
  return list.filter((id) => can(d.speakers[id], 'media'));
}

/** Where a favourite plays: the speaker chosen on this device, else the one the card shows, else the first that can. */
export function favTarget(d, cfg, chosen, shown) {
  const list = favPlayers(d, cfg);
  return [chosen, shown].find((id) => list.includes(id)) || list[0] || null;
}

/** The dashboard rooms a target plays in: where its entity is shown, or its members' rooms. */
export function playerRooms(d, cfg, id) {
  const t = target(d, cfg, id);
  const own = t && t.members.length ? t.members : [id];
  return Object.keys(d.rooms).filter((roomId) => own.some((m) => (d.rooms[roomId].speakers || []).includes(m)));
}

/**
 * The music of a room: one entry per target with the room's own speakers in it. A speaker that plays along with
 * a group is played and paused through that group, as on the music card; its volume stays its own.
 */
export function roomPlayers(d, cfg, roomId) {
  const groups = sessions(d, cfg).map((id) => target(d, cfg, id)).filter((t) => t.members.length);
  const out = [];
  (d.rooms[roomId].speakers || []).filter((id) => d.speakers[id]).forEach((id) => {
    const p = d.speakers[id];
    const t = groups.find((g) => g.members.includes(id) && (g.kind === 'temp' || (isActive(p) && sameMedia(p, g.player)))) || target(d, cfg, id);
    if (!t) return;
    const known = out.find((o) => o.target.id === t.id);
    if (known) known.speakers.push(id);
    else out.push({ target: t, speakers: [id] });
  });
  return out;
}

/** Rooms in which a managed speaker is playing right now. */
export function playingRooms(d, cfg) {
  const playing = managed(d, cfg).list.filter((id) => d.speakers[id].state === 'playing');
  return Object.keys(d.rooms).filter((roomId) => (d.rooms[roomId].speakers || []).some((id) => playing.includes(id)));
}

/** Managed single speakers that can join a temporary group, and why the others cannot. */
export function groupable(d, cfg) {
  const taken = new Set();
  d.tempGroups.forEach((g) => g.members.forEach((m) => taken.add(m)));
  return managed(d, cfg).list.filter((id) => d.speakers[id].kind === 'speaker').map((id) => {
    const p = d.speakers[id];
    let reason = null;
    if (p.state === 'unavailable') reason = 'unavailable';
    else if (!p.features.includes('group')) reason = 'unsupported';
    else if (taken.has(id)) reason = 'grouped';
    return { id, reason };
  });
}

/** Temporary grouping is offered only when enough speakers report the capability. */
export const canGroup = (d, cfg) => cfg.music.multi
  && managed(d, cfg).list.filter((id) => d.speakers[id].kind === 'speaker' && d.speakers[id].features.includes('group')).length >= GROUP_MIN;

function setState(d, ids, state) {
  ids.forEach((id) => {
    d.speakers[id].state = state;
  });
}

/** The players a command on this target reaches, and never any other. */
function reach(d, t) {
  if (t.kind === 'temp') return t.members;
  if (t.kind === 'group') return [t.id, ...t.members.filter((m) => sameMedia(d.speakers[m], t.player) && isActive(d.speakers[m]))];
  return [t.id];
}

// Each command returns false when the target cannot do it, so the caller can say so.
export const musicCommands = {
  toggle(d, cfg, id) {
    const t = target(d, cfg, id);
    if (!t || !can(t.player, 'play')) return false;
    const next = t.player.state === 'playing' ? 'paused' : 'playing';
    if (t.kind === 'group' && !isActive(t.player)) {
      // Starting a group puts its media on every member that is free.
      t.members.forEach((m) => {
        const p = d.speakers[m];
        if (p.state === 'unavailable' || isActive(p)) return;
        Object.assign(p, { titleKey: t.player.titleKey, artistKey: t.player.artistKey, art: t.player.art });
      });
      setState(d, [t.id, ...t.members.filter((m) => sameMedia(d.speakers[m], t.player) && d.speakers[m].state !== 'unavailable')], next);
      return true;
    }
    setState(d, reach(d, t), next);
    return true;
  },
  /** Stop casting: ends the session on this target only. */
  stop(d, cfg, id) {
    const t = target(d, cfg, id);
    if (!t || !can(t.player, 'stop')) return false;
    setState(d, reach(d, t), 'off');
    return true;
  },
  setVolume(d, cfg, id, value) {
    const t = target(d, cfg, id);
    const v = Math.round(Number(value));
    // A speaker of a managed group counts, also when it is not managed itself.
    const member = cfg.music.players.some((g) => (cfg.music.members[g] || []).includes(id));
    if ((!t && !member) || !Number.isFinite(v)) return false;
    const ids = (t && t.kind === 'temp' ? t.members : [id]).filter((m) => can(d.speakers[m], 'volume'));
    ids.forEach((m) => {
      d.speakers[m].volume = clamp(v, 0, 100);
    });
    return ids.length > 0;
  },
  /**
   * Make a temporary group and start playing on it. Speakers that cannot be
   * grouped are ignored; fewer than two usable speakers make no group.
   */
  group(d, cfg, ids) {
    const ok = groupable(d, cfg).filter((x) => !x.reason).map((x) => x.id);
    const members = [...new Set(ids)].filter((id) => ok.includes(id));
    if (members.length < GROUP_MIN) return null;
    let n = 1;
    while (tempGroup(d, `temp_${String(n).padStart(2, '0')}`)) n += 1;
    const id = `temp_${String(n).padStart(2, '0')}`;
    const lead = d.speakers[members[0]];
    members.forEach((m) => {
      Object.assign(d.speakers[m], { titleKey: lead.titleKey, artistKey: lead.artistKey, art: lead.art, state: 'playing' });
    });
    d.tempGroups.push({ id, members });
    return id;
  },
  /** Dissolve a temporary group: the first speaker keeps playing, the others stop. */
  dissolve(d, id) {
    const g = tempGroup(d, id);
    if (!g) return false;
    setState(d, g.members.slice(1).filter((m) => d.speakers[m].state !== 'unavailable'), 'off');
    d.tempGroups.splice(d.tempGroups.indexOf(g), 1);
    return true;
  },
};
