/**
 * Where GoodToLoad points to Good Looking Digital: the "Want us to fix it?"
 * offer and the "tell me when it is ready" signup. Fixed addresses only.
 * Nothing about the visitor's files (names, counts, values) ever goes into
 * these links, so following one sends nothing but the visit itself, and "your
 * data never leaves your computer" stays true.
 */
const GLD = "https://goodlookingdigital.com";

/**
 * The service page: what the data health check is and how it works. Tagged
 * like the quote link below, and GLD remembers the tag for the visit, so an
 * enquiry sent after reading this page still counts as coming from here.
 */
export const HEALTH_CHECK_URL = `${GLD}/services/data-health-check?from=goodtoload`;

/**
 * The contact form, opened already set to a data health check quote.
 * from=goodtoload is the same for everyone: it tells GLD the enquiry came
 * from here rather than from its own pages, and nothing about who sent it.
 */
export const FIX_IT_QUOTE_URL = `${GLD}/contact?service=data-health-check&from=goodtoload#quote`;

/**
 * Where the signup box sends the one email address typed into it. GLD only
 * accepts it from goodtoload.com. Set VITE_NOTIFY_URL to try the box against
 * a local GLD (http://localhost:3000/api/notify-me).
 */
export const NOTIFY_URL: string = import.meta.env.VITE_NOTIFY_URL || `${GLD}/api/notify-me`;

/** The list the signup joins, as GLD names it. */
export const NOTIFY_LIST = "goodtoload-alerts";

/** What GLD promises about that address, in full. */
export const NOTIFY_PRIVACY_URL = `${GLD}/privacy#goodtoload`;
