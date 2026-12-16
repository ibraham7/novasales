/** A chat counts as read only while its page is open AND the tab is visible, never from a background fetch. */
export function shouldMarkRead(input: { unread: number; visible: boolean; ids: string[] }): boolean {
  return input.unread > 0 && input.visible && input.ids.length > 0;
}
