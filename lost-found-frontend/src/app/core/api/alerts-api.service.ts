import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ApiAlertsResponse, ApiSaveSearchRequest, ApiUpdateSearchRequest } from './api.types';

/** Typed client for the alerts API (saved searches and their notifications). */
@Injectable({ providedIn: 'root' })
export class AlertsApiService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiBaseUrl}/alerts`;

  /** Saved searches, notifications and the unread count of the signed-in user. */
  list(): Observable<ApiAlertsResponse> {
    return this.http.get<ApiAlertsResponse>(this.baseUrl);
  }

  /** Save a search under an id made by the client. Saving the same id twice does nothing. */
  save(id: string, request: ApiSaveSearchRequest): Observable<void> {
    return this.http.put<void>(`${this.baseUrl}/searches/${id}`, request);
  }

  /** Switch a search on or off, or change its browser notifications. */
  update(id: string, request: ApiUpdateSearchRequest): Observable<void> {
    return this.http.patch<void>(`${this.baseUrl}/searches/${id}`, request);
  }

  remove(id: string): Observable<void> {
    return this.http.delete<void>(`${this.baseUrl}/searches/${id}`);
  }

  /** The user opened the search: its "N new" counter goes to zero. */
  markMatchesSeen(id: string): Observable<void> {
    return this.http.patch<void>(`${this.baseUrl}/searches/${id}/seen`, null);
  }

  markRead(notificationId: string): Observable<void> {
    return this.http.patch<void>(`${this.baseUrl}/notifications/${notificationId}/read`, null);
  }

  markAllRead(): Observable<void> {
    return this.http.patch<void>(`${this.baseUrl}/notifications/read`, null);
  }
}
