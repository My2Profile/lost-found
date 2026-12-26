/** What to tell the user when Microsoft sign-in fails. Never MSAL's own text. */
export function signInError(error: unknown): string {
  const code = (error as { errorCode?: string } | null)?.errorCode ?? '';
  if (code === 'timed_out' || code.endsWith('_timeout')) {
    return 'Sign-in took too long. Please try again.';
  }
  if (code === 'user_cancelled') return 'Sign-in was cancelled.';
  return 'Sign-in failed. Please try again.';
}

/**
 * MSAL v5 renews tokens in a hidden frame (or popup) that comes back to this site, and waits
 * for that page to hand the answer over. Without this the whole app started inside the frame
 * and the sign-in ended with "timed_out".
 */
export function isAuthReturnFrame(win: Window = window): boolean {
  const params = `${win.location.hash}&${win.location.search}`;
  const hasResponse = /[#?&](code|error)=/.test(params) && /[#?&]state=/.test(params);
  return hasResponse && (win.self !== win.top || !!win.opener);
}
