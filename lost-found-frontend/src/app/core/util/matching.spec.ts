import { Item } from '../models/models';
import { defaultSearchName, matchesFilter, nextItemNo, placeLabel, sameFilter } from './matching';
import { normalizeRoom, readPlacesParam } from './locations';

// Pure functions are the easiest thing to test: input in, output out.

const item = (overrides: Partial<Item> = {}): Item => ({
  no: '0412',
  title: 'AirPods Pro case, white',
  category: 'Electronics',
  place: 'New building',
  placeDetail: '2nd floor',
  held: 'With finder',
  foundAt: new Date().toISOString(),
  description: 'Has a sticker on the back',
  photos: [],
  finderId: 'u2',
  status: 'open',
  ...overrides,
});

describe('matchesFilter', () => {
  it('matches everything with an empty filter', () => {
    expect(matchesFilter(item(), { category: 'All', places: [] })).toBe(true);
  });

  it('filters by category', () => {
    expect(matchesFilter(item(), { category: 'Keys', places: [] })).toBe(false);
    expect(matchesFilter(item(), { category: 'Electronics', places: [] })).toBe(true);
  });

  it('matches any of the selected places', () => {
    expect(matchesFilter(item(), { category: 'All', places: ['Dorm', 'New building'] })).toBe(true);
    expect(matchesFilter(item(), { category: 'All', places: ['Dorm'] })).toBe(false);
  });

  it('searches title and description, case-insensitive', () => {
    expect(matchesFilter(item(), { category: 'All', places: [], query: 'AIRPODS' })).toBe(true);
    expect(matchesFilter(item(), { category: 'All', places: [], query: 'sticker' })).toBe(true);
    expect(matchesFilter(item(), { category: 'All', places: [], query: 'wallet' })).toBe(false);
  });
});

describe('sameFilter', () => {
  it('ignores place order and query case', () => {
    expect(
      sameFilter(
        { category: 'Keys', places: ['Dorm', 'New building'], query: 'Red' },
        { category: 'Keys', places: ['New building', 'Dorm'], query: 'red ' },
      ),
    ).toBe(true);
  });
});

describe('helpers', () => {
  it('names a search after its query, then its category', () => {
    expect(defaultSearchName({ category: 'Keys', places: [], query: 'red lanyard' })).toBe(
      'Red lanyard',
    );
    expect(defaultSearchName({ category: 'Keys', places: [] })).toBe('Keys');
  });

  it('builds "place · detail" labels', () => {
    expect(placeLabel({ place: 'New building', placeDetail: '2nd floor' })).toBe(
      'New building, 2nd floor',
    );
    expect(placeLabel({ place: 'Dorm' })).toBe('Dorm');
  });

  it('computes the next zero-padded Nº', () => {
    expect(nextItemNo([item({ no: '0412' }), item({ no: '0099' })])).toBe('0413');
    expect(nextItemNo([])).toBe('0001');
  });
});

describe('places', () => {
  it('matches a building or one room in it', () => {
    const inRoom = item({ place: 'Main building', placeDetail: '210' });
    const match = (places: string[]) => matchesFilter(inRoom, { category: 'All', places });
    expect(match(['Main building'])).toBe(true);
    expect(match(['Main building, 210'])).toBe(true);
    expect(match(['Main building, 211'])).toBe(false);
    expect(match(['Dorm', 'KBTU Building'])).toBe(true);
  });

  it('reads places from the URL, including the old comma lists', () => {
    expect(readPlacesParam(['Main building, 210', 'Dorm'])).toEqual(['Main building, 210', 'Dorm']);
    expect(readPlacesParam('Main building, 210')).toEqual(['Main building, 210']);
    expect(readPlacesParam('Dorms,New building')).toEqual(['Dorm', 'New building']);
    expect(readPlacesParam('Library')).toEqual([]);
    expect(normalizeRoom(' 349а ')).toBe('349А');
    expect(normalizeRoom('Library')).toBeUndefined();
  });
});
