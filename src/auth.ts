/**
 * Y MCP — Cookie-based authentication for X/Twitter API.
 *
 * Reads cookies from the TWITTER_COOKIES environment variable.
 * Format: semicolon-separated "name=value" pairs, or full Set-Cookie strings.
 */

import type { AuthConfig } from "./types.js";

const BEARER_TOKEN =
  "AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA";

export function loadAuth(): AuthConfig {
  const raw = process.env.TWITTER_COOKIES ?? "";
  if (!raw) {
    throw new Error(
      "TWITTER_COOKIES environment variable is not set. " +
        "Provide auth_token, ct0, and twid cookies from x.com."
    );
  }

  // Parse cookies — handle both "name=value; name=value" and JSON array formats
  let cookies: string[];
  if (raw.trim().startsWith("[")) {
    try {
      cookies = JSON.parse(raw);
    } catch {
      throw new Error("TWITTER_COOKIES looks like JSON but failed to parse.");
    }
  } else {
    cookies = raw
      .split(/;\s*/)
      .map((c) => c.trim())
      .filter(Boolean);
  }

  // Extract csrf token from ct0 cookie
  let csrfToken = "";
  for (const cookie of cookies) {
    const match = cookie.match(/ct0=([^;]+)/);
    if (match) {
      csrfToken = match[1];
      break;
    }
  }

  if (!csrfToken) {
    throw new Error(
      "ct0 cookie not found in TWITTER_COOKIES. Required for CSRF protection."
    );
  }

  // Verify auth_token is present
  const hasAuthToken = cookies.some((c) => c.includes("auth_token="));
  if (!hasAuthToken) {
    throw new Error(
      "auth_token cookie not found in TWITTER_COOKIES. Required for authentication."
    );
  }

  return { bearerToken: BEARER_TOKEN, cookies, csrfToken };
}

/**
 * Build the cookie header string from the parsed cookies.
 */
export function cookieString(auth: AuthConfig): string {
  return auth.cookies
    .map((c) => {
      // If it's a full Set-Cookie string, extract just name=value
      const match = c.match(/^([^=]+)=([^;]*)/);
      return match ? `${match[1]}=${match[2]}` : c;
    })
    .join("; ");
}

/**
 * Build common headers for X API requests.
 */
export function apiHeaders(auth: AuthConfig): Record<string, string> {
  return {
    authorization: `Bearer ${auth.bearerToken}`,
    cookie: cookieString(auth),
    "x-csrf-token": auth.csrfToken,
    "x-twitter-auth-type": "OAuth2Session",
    "x-twitter-active-user": "yes",
    "x-twitter-client-language": "en",
    "user-agent":
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36",
    accept: "*/*",
    "accept-language": "en-US,en;q=0.9",
  };
}
