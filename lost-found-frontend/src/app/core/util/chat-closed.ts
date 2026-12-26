import { Item } from '../models/models';

const REASONS: Record<string, string> = {
  ITEM_RETURNED: 'This item was returned. The chat is closed.',
  ITEM_DELETED: 'This post was deleted. The chat is read-only.',
  ITEM_UNAVAILABLE: 'This post is no longer active. The chat is read-only.',
};

/** Why nobody can write in a chat about this item, or null if they can. */
export function chatClosedReason(
  item: Item | undefined,
  deleted: boolean,
  code?: string,
): string | null {
  if (deleted) return REASONS['ITEM_DELETED'];
  if (item?.status === 'returned') return REASONS['ITEM_RETURNED'];
  return code ? (REASONS[code] ?? REASONS['ITEM_UNAVAILABLE']) : null;
}
