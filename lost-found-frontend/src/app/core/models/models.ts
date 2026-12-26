// Domain model of the frontend (from docs/design/README.md "State / data model").
//
// These are the shapes the UI works with. The backend's DTOs live separately in
// core/api/api.types.ts, and a mapper converts between the two. Keeping them
// apart means a backend rename breaks one mapper, not every component.

export const CATEGORIES = [
  'Electronics',
  'Cards & IDs',
  'Keys',
  'Clothing',
  'Bottles',
  'Books & notes',
  'Other',
] as const;

/** `(typeof X)[number]` turns the readonly array above into a string union type. */
export type Category = (typeof CATEGORIES)[number];
export type CategoryFilter = Category | 'All';

/** The buildings the API accepts (also served by GET /api/locations). */
export const PLACES: readonly string[] = ['Main building', 'Dorm', 'New building'];

/**
 * A building ("Dorm"), or in filters and saved searches also a room in it ("Dorm, 305").
 * Old records can still hold a building that no longer exists ("Library").
 */
export type Place = string;

/** Same rule as the API: 210, 349A, 210-1. */
export const ROOM_PATTERN = /^[0-9]{1,4}(?:[A-Za-zА-Яа-яЁё]|-[0-9]{1,3})?$/;
export const ROOM_MAX_LENGTH = 10;

export const HELD_OPTIONS = ['With finder', 'Security desk', 'Library desk'] as const;

export type ItemStatus = 'open' | 'returned';

export interface User {
  id: string;
  name: string;
  email: string;
  initials: string;
  returnedCount: number;
}

export interface Item {
  /** Backend id (GUID). Missing only on the Post form preview. */
  id?: string;
  /** Human-facing number shown as "Nº 0412". Also the URL id: /item/0412. */
  no: string;
  title: string;
  category: Category;
  place: Place;
  placeDetail?: string;
  /** Where the item is now: "With finder", "Security desk", ... */
  held: string;
  /** ISO timestamp. */
  foundAt: string;
  description: string;
  /** Data URLs (Post preview) or API photo URLs. */
  photos: string[];
  /** Short caption shown on the striped placeholder when there is no photo. */
  photoCaption?: string;
  finderId: string;
  /** Finder's display name, from the API. */
  finderName?: string;
  /** When it was posted (ISO). */
  createdAt?: string;
  status: ItemStatus;
}

/** BROWSER: a system notification as well as the in-app one. IN-APP: only the Alerts inbox. */
export type NotifyChannel = 'BROWSER' | 'IN-APP';

export interface SavedSearch {
  id: string;
  userId: string;
  name: string;
  category: CategoryFilter;
  places: Place[];
  query?: string;
  channel: NotifyChannel;
  on: boolean;
  /** New matches not yet opened from the Alerts page (counted by the server). */
  newMatches: number;
}

export interface AppNotification {
  id: string;
  userId: string;
  /** The saved search that produced it. */
  searchId?: string;
  title: string;
  sub: string;
  createdAt: string;
  read: boolean;
  /** Also show it as a browser (system) notification. */
  browser?: boolean;
  /** Router link, e.g. "/item/0412". */
  link: string;
  /** Set when the item can't be claimed any more. */
  unavailable?: 'returned' | 'closed';
}

export interface ChatMessage {
  /** Server message id (missing while a send is in flight). */
  id?: string;
  /** clientMessageId: generated per new message, reused on retry. */
  clientId?: string;
  from: string;
  text: string;
  at: string;
  system?: boolean;
  /** Sent, waiting for the server. */
  pending?: boolean;
  /** Could not be sent after retries. */
  failed?: boolean;
}

export interface Thread {
  id: string;
  itemNo: string;
  participants: string[];
  messages: ChatMessage[];
  /** userId -> ISO time they last opened the thread. Drives unread badges. */
  lastReadAt: Record<string, string>;
}

/**
 * What is still kept in localStorage: a directory of names seen in chats.
 * Saved searches and notifications live on the server (/api/alerts), so they follow
 * the account to every device.
 */
export interface Db {
  version: number;
  users: User[];
  items: Item[];
  threads: Thread[];
}

/** Filters of the Browse page. Also what a saved search stores. */
export interface ItemFilter {
  category: CategoryFilter;
  places: Place[];
  query?: string;
}

export type TimeRange = 'today' | 'week' | 'month';
export type SortOrder = 'newest' | 'oldest';
