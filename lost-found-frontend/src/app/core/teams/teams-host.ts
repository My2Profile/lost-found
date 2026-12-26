/**
 * The same web app is also shipped as a Microsoft Teams tab (see /teams). Teams shows it in
 * an iframe, where redirect sign-in and system notifications don't work.
 */
export function isEmbedded(win: Window = window): boolean {
  return win.self !== win.top;
}

/** Tell Teams the tab has loaded (it waits for this). Does nothing in a normal browser tab. */
export async function initTeamsTab(): Promise<void> {
  if (!isEmbedded()) return;
  try {
    const { app } = await import('@microsoft/teams-js');
    await app.initialize();
    app.notifySuccess();
  } catch {
    /* framed by something that isn't Teams */
  }
}
