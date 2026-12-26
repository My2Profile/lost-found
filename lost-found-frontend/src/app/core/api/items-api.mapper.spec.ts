import { apiItem } from '../../../testing/api-fakes';
import { ApiFoundItemStatus, ApiItemCategory } from './api.types';
import { formatNo, itemFromApi, splitCabinet, toCreateRequest } from './items-api.mapper';

describe('items-api.mapper', () => {
  it('maps a backend item to the frontend model', () => {
    const item = itemFromApi(
      apiItem({
        id: '3f2a9c1e-0000-4000-8000-000000000000',
        number: 412,
        userFoundId: 'user-guid',
        finderName: 'Daniyar K.',
        name: 'Student ID',
        description: 'Blue lanyard',
        cabinet: 'Main building · Room 304',
        heldAt: 'Security desk',
        category: ApiItemCategory.Documents,
        status: ApiFoundItemStatus.Claimed,
        photoUrl: '/api/items/3f2a/photo',
      }),
    );

    expect(item).toMatchObject({
      id: '3f2a9c1e-0000-4000-8000-000000000000',
      no: '0412',
      title: 'Student ID',
      category: 'Cards & IDs',
      place: 'Main building',
      placeDetail: 'Room 304',
      held: 'Security desk',
      status: 'open', // Claimed has no UI state yet
      finderId: 'user-guid',
      finderName: 'Daniyar K.',
      photos: ['/api/items/3f2a/photo'],
    });
  });

  it('builds a create request the API accepts', () => {
    const request = toCreateRequest({
      title: '  Keys  ',
      description: 'Red lanyard ',
      category: 'Books & notes',
      place: 'Dorm',
      placeDetail: '305',
      held: 'Library desk',
      foundAt: '2026-09-30T10:00:00.000Z',
    });

    expect(request).toEqual({
      name: 'Keys',
      description: 'Red lanyard',
      category: ApiItemCategory.BooksAndNotes,
      cabinet: 'Dorm, 305',
      heldAt: 'Library desk',
      foundAt: '2026-09-30T10:00:00.000Z',
    });
  });

  it('reads both cabinet formats and never moves an unknown building', () => {
    expect(splitCabinet('New building, 412')).toEqual({
      place: 'New building',
      placeDetail: '412',
    });
    expect(splitCabinet('Dorms · 305')).toEqual({ place: 'Dorm', placeDetail: '305' });
    expect(splitCabinet('Library · 2nd floor')).toEqual({
      place: 'Library',
      placeDetail: '2nd floor',
    });
  });

  it('formats the short Nº', () => {
    expect(formatNo(7)).toBe('0007');
    expect(formatNo(12345)).toBe('12345');
  });
});
