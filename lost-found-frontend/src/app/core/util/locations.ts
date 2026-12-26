import { PLACES, ROOM_PATTERN } from '../models/models';

// Buildings and rooms: the API stores "Main building, 210". Pure functions.

/** Names used before the API moved to three buildings. */
const ALIASES: Record<string, string> = { dorms: 'Dorm', 'kbtu building': 'Main building' };

export function normalizeBuilding(value: string): string | undefined {
  const name = value.trim().toLowerCase();
  return PLACES.find((p) => p.toLowerCase() === name) ?? ALIASES[name];
}

export function formatPlace(building: string, room?: string): string {
  return room?.trim() ? `${building}, ${room.trim()}` : building;
}

/** "Dorm, 305" or the old "Dorm · 305". Unknown buildings are kept as they are. */
export function splitPlace(value: string): { building: string; room?: string } {
  const [head, ...rest] = value.split(/[,·]/).map((s) => s.trim());
  const building = normalizeBuilding(head) ?? head;
  const room = rest.filter(Boolean).join(', ');
  return room ? { building, room } : { building };
}

export function normalizeRoom(value: string | undefined): string | undefined {
  const room = value?.trim().toUpperCase() ?? '';
  return room.length <= 10 && ROOM_PATTERN.test(room) ? room : undefined;
}

/** No places = anywhere. A building covers all of its rooms. */
export function matchesPlaces(item: { place: string; placeDetail?: string }, places: string[]) {
  if (places.length === 0) return true;
  return places.some((value) => {
    const { building, room } = splitPlace(value);
    return (
      building === item.place && (!room || room.toUpperCase() === item.placeDetail?.toUpperCase())
    );
  });
}

/**
 * Known places only, without duplicates; a room is dropped when its whole building is there.
 * So the list never overlaps: each entry can be searched on its own and the results added up.
 */
export function cleanPlaces(values: readonly string[]): string[] {
  const parsed = values
    .map(splitPlace)
    .filter((p) => normalizeBuilding(p.building) && (!p.room || normalizeRoom(p.room)));
  const whole = new Set(parsed.filter((p) => !p.room).map((p) => p.building));
  const result = parsed
    .filter((p) => !p.room || !whole.has(p.building))
    .map((p) => formatPlace(p.building, normalizeRoom(p.room)));
  return [...new Set(result)];
}

/**
 * The `places` query parameter. Repeated (?places=Dorm&places=Main%20building,%20210);
 * old links used one comma-separated value.
 */
export function readPlacesParam(value: string | readonly string[] | undefined): string[] {
  const values = value === undefined ? [] : typeof value === 'string' ? [value] : [...value];
  return cleanPlaces(
    values.flatMap((v) => {
      const { building, room } = splitPlace(v);
      const isOnePlace = normalizeBuilding(building) && (!room || normalizeRoom(room));
      return isOnePlace ? [v] : v.split(',');
    }),
  );
}
