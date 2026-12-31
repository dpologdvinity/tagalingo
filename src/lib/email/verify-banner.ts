/**
 * The "confirm your email" banner's dismissal cookie, shared by the app layout (which reads it, so a dismissed
 * banner is never rendered and never flashes) and the banner (which writes it). Dismissing hides it for a week.
 */
export const VERIFY_BANNER_COOKIE = "tl-verify-dismissed";
export const VERIFY_BANNER_DISMISS_SECONDS = 7 * 24 * 60 * 60;
