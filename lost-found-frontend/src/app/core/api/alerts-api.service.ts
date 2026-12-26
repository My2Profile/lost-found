import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { environment } from '../../../environments/environment';
import {
  AppNotification,
  CATEGORIES,
  Category,
  CategoryFilter,
  SavedSearch,
} from '../models/models';
import { placeLabel } from '../util/matching';
import { ApiFoundItemStatus, ApiItemCategory } from './api.types';
import { categoryFromApi, categoryToApi, formatNo, splitCabinet } from './items-api.mapper';

// ---- Wire format of AlertsController (src/LostAndFound.Api/Features/Alerts) ----

export interface ApiSavedSearch {
  id: string;
  name: string;
  category: ApiItemCategory | null;
  places: string[];
  query: string | null;
  browserNotifications: boolean;
  enabled: boolean;
  newMatches: number;
}

export interface ApiAlertNotification {
  id: string;
  searchId: string;
  searchName: string;
  itemId?: string;
  itemNumber: number;
  itemName: string;
  itemStatus?: number;
  isAvailable?: boolean;
  cabinet: string;
  createdAt: string;
  browserNotifications: boolean;
  read: boolean;
}

export interface ApiAlertsResponse {
  searches: ApiSavedSearch[];
  notifications: ApiAlertNotification[];
  unreadCount: number;
  hasMore?: boolean;
}

export interface ApiSaveSearchRequest {
  name: string;
  category: ApiItemCategory | null;
  places: string[];
  query: string | null;
  browserNotifications: boolean;
  enabled: boolean;
}

export interface ApiMatchCountRequest {
  name: string;
  description: string;
  category: ApiItemCategory;
  cabinet: string;
}

/** What the Alerts page needs, already in frontend shape. */
export interface AlertsSnapshot {
  searches: SavedSearch[];
  notifications: AppNotification[];
  unreadCount: number;
  hasMore: boolean;
}

/** Typed client for /api/alerts: saved searches and their notifications, stored on the server. */
@Injectable({ providedIn: 'root' })
export class AlertsApiService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiBaseUrl}/alerts`;

  /** Searches plus one page of notifications (100 per page, newest first). */
  list(userId: string, page = 1): Observable<AlertsSnapshot> {
    const params: Record<string, number> = page > 1 ? { page } : {};
    return this.http.get<ApiAlertsResponse>(this.baseUrl, { params }).pipe(
      map((res) => ({
        searches: res.searches.map((s) => searchFromApi(s, userId)),
        notifications: res.notifications.map((n) => notificationFromApi(n, userId)),
        unreadCount: res.unreadCount,
        hasMore: !!res.hasMore,
      })),
    );
  }

  save(search: SavedSearch): Observable<void> {
    return this.http.put<void>(
      `${this.baseUrl}/searches/${encodeURIComponent(search.id)}`,
      searchToApi(search),
    );
  }

  update(
    id: string,
    patch: { enabled?: boolean; browserNotifications?: boolean },
  ): Observable<void> {
    return this.http.patch<void>(`${this.baseUrl}/searches/${encodeURIComponent(id)}`, patch);
  }

  remove(id: string): Observable<void> {
    return this.http.delete<void>(`${this.baseUrl}/searches/${encodeURIComponent(id)}`);
  }

  markSeen(id: string): Observable<void> {
    return this.http.patch<void>(`${this.baseUrl}/searches/${encodeURIComponent(id)}/seen`, {});
  }

  markRead(notificationId: string): Observable<void> {
    return this.http.patch<void>(
      `${this.baseUrl}/notifications/${encodeURIComponent(notificationId)}/read`,
      {},
    );
  }

  markAllRead(): Observable<void> {
    return this.http.patch<void>(`${this.baseUrl}/notifications/read`, {});
  }

  matchCount(request: ApiMatchCountRequest): Observable<number> {
    return this.http
      .post<{ count: number }>(`${this.baseUrl}/match-count`, request)
      .pipe(map((res) => res.count));
  }
}

export function searchFromApi(dto: ApiSavedSearch, userId: string): SavedSearch {
  const category: CategoryFilter =
    dto.category === null || dto.category === undefined ? 'All' : categoryFromApi(dto.category);
  return {
    id: dto.id,
    userId,
    name: dto.name,
    category: CATEGORIES.includes(category as Category) ? category : 'All',
    // Everything the server has, rooms included ("Dorm, 305").
    places: [...dto.places],
    query: dto.query ?? undefined,
    channel: dto.browserNotifications ? 'BROWSER' : 'IN-APP',
    on: dto.enabled,
    newMatches: dto.newMatches,
  };
}

export function searchToApi(search: SavedSearch): ApiSaveSearchRequest {
  return {
    name: search.name,
    category: search.category === 'All' ? null : categoryToApi(search.category),
    places: [...search.places],
    query: search.query?.trim() || null,
    browserNotifications: search.channel === 'BROWSER',
    enabled: search.on,
  };
}

export function notificationFromApi(dto: ApiAlertNotification, userId: string): AppNotification {
  return {
    id: dto.id,
    userId,
    searchId: dto.searchId,
    title: `New match for “${dto.searchName}”: ${dto.itemName}`,
    sub: placeLabel(splitCabinet(dto.cabinet)),
    createdAt: dto.createdAt,
    read: dto.read,
    browser: dto.browserNotifications,
    link: `/item/${formatNo(dto.itemNumber)}`,
    ...(dto.isAvailable === false
      ? {
          unavailable:
            dto.itemStatus === ApiFoundItemStatus.Returned
              ? ('returned' as const)
              : ('closed' as const),
        }
      : {}),
  };
}
