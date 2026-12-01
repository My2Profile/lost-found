import { AppNotification, Place, SavedSearch } from '../models/models';
import { categoryFromApi, categoryToApi, formatNo } from './items-api.mapper';
import { ApiAlertNotification, ApiSaveSearchRequest, ApiSavedSearch } from './api.types';

// Adapter between the alerts API and the frontend models (same idea as items-api.mapper.ts).

export function searchFromApi(dto: ApiSavedSearch): SavedSearch {
  return {
    id: dto.id,
    name: dto.name,
    category: dto.category === null ? 'All' : categoryFromApi(dto.category),
    places: dto.places as Place[],
    query: dto.query || undefined,
    browserNotifications: dto.browserNotifications,
    on: dto.enabled,
    newMatches: dto.newMatches,
  };
}

export function toSaveRequest(search: SavedSearch): ApiSaveSearchRequest {
  return {
    name: search.name,
    category: search.category === 'All' ? null : categoryToApi(search.category),
    places: search.places,
    query: search.query?.trim() || null,
    browserNotifications: search.browserNotifications,
    enabled: search.on,
  };
}

export function notificationFromApi(dto: ApiAlertNotification): AppNotification {
  return {
    id: dto.id,
    title: `New match for “${dto.searchName}”: ${dto.itemName}`,
    sub: dto.cabinet,
    createdAt: dto.createdAt,
    read: dto.read,
    link: `/item/${formatNo(dto.itemNumber)}`,
  };
}
