/**
 * Where "Want us to fix it?" sends people: Good Looking Digital's Data health
 * check. Fixed addresses only. Nothing about the visitor's files (names,
 * counts, values) ever goes into these links, so following one sends nothing
 * but the visit itself, and "your data never leaves your computer" stays true.
 */
const GLD = "https://goodlookingdigital.com";

/** The service page: what the data health check is and how it works. */
export const HEALTH_CHECK_URL = `${GLD}/services/data-health-check`;

/** The contact form, opened already set to a data health check quote. */
export const FIX_IT_QUOTE_URL = `${GLD}/contact?service=data-health-check#quote`;
