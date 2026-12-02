import { Ionicons } from '@expo/vector-icons';

/**
 * Strips Unicode emoji pictographs and variation selectors from notification
 * strings when rendering inside the mobile UI, where outline vector icons
 * represent alert categories instead.
 */
export function stripNotificationEmojis(text?: string | null): string {
  if (!text) return '';
  return String(text)
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0E\uFE0F\u200D]/gu, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Maps a notification type (and optional title) to a unified Ionicons `-outline` glyph.
 */
export function getNotificationVectorIcon(
  type?: string,
  title?: string,
): keyof typeof Ionicons.glyphMap {
  const t = (type || '').toLowerCase();
  const lowerTitle = (title || '').toLowerCase();

  if (t === 'overdue') return 'alert-circle-outline';
  if (t === 'due') return 'time-outline';
  if (t === 'issued') return 'book-outline';
  if (t === 'returned') return 'checkmark-circle-outline';
  if (t === 'renewed') return 'refresh-outline';
  if (t === 'fine') return 'cash-outline';
  if (t === 'reserve') return 'bookmark-outline';
  if (t === 'paper' || t === 'academic') return 'document-text-outline';
  if (t === 'book') return 'book-outline';
  if (t === 'security') return 'lock-closed-outline';
  if (lowerTitle.includes('declined') || lowerTitle.includes('rejected')) {
    return 'alert-circle-outline';
  }
  return 'megaphone-outline';
}

