/**
 * Y MCP — Direct X/Twitter GraphQL API client.
 *
 * Handles reads (profile, tweets, tweet by ID) via direct fetch.
 * Handles writes (send tweet, like, retweet) with x-client-transaction-id caveat.
 */

import type {
  AuthConfig,
  Tweet,
  Profile,
  TimelineResult,
} from "./types.js";
import { YMcpError } from "./types.js";
import { apiHeaders } from "./auth.js";
import {
  parseProfileResponse,
  parseTimeline,
  parseTweetDetail,
  parseResult,
} from "./parsers.js";

// ---------------------------------------------------------------------------
// GraphQL endpoints (as of 2026-03)
// ---------------------------------------------------------------------------

const ENDPOINTS = {
  UserByScreenName:
    "https://x.com/i/api/graphql/pLsOiyHJ1eFwPJlNmLp4Bg/UserByScreenName",
  UserByRestId:
    "https://x.com/i/api/graphql/xf3jd90KKBCUxdlI_tNHZw/UserByRestId",
  UserTweets:
    "https://x.com/i/api/graphql/LhtwFV9WwCOurTanx8NNfg/UserTweets",
  TweetDetail:
    "https://x.com/i/api/graphql/xOhkmRac04YFZmOzU9PJHg/TweetDetail",
  TweetResultByRestId:
    "https://x.com/i/api/graphql/DJS3BdhUhcaEpZ7B7irJDg/TweetResultByRestId",
  CreateTweet:
    "https://x.com/i/api/graphql/y362cgN7cwMppu6Hy3JzrQ/CreateTweet",
  FavoriteTweet:
    "https://x.com/i/api/graphql/lI07N6Otwv1PhnEgXILM7A/FavoriteTweet",
  CreateRetweet:
    "https://x.com/i/api/graphql/ojPdsZsimiJrUGLR1sjUtA/CreateRetweet",
  SearchTimeline:
    "https://x.com/i/api/graphql/9AW3D-T7t9Vkvfdmq2L-iQ/SearchTimeline",
  Following:
    "https://x.com/i/api/graphql/iSicc7LrzWGBgDPL0tM_TQ/Following",
  Followers:
    "https://x.com/i/api/graphql/rRXFSG5vR6drKr5M37YOTw/Followers",
} as const;

// Common feature flags for different operation types
const PROFILE_FEATURES = {
  hidden_profile_likes_enabled: false,
  hidden_profile_subscriptions_enabled: false,
  responsive_web_graphql_exclude_directive_enabled: true,
  verified_phone_label_enabled: false,
  subscriptions_verification_info_is_identity_verified_enabled: false,
  subscriptions_verification_info_verified_since_enabled: true,
  highlights_tweets_tab_ui_enabled: true,
  creator_subscriptions_tweet_preview_api_enabled: true,
  responsive_web_graphql_skip_user_profile_image_extensions_enabled: false,
  responsive_web_graphql_timeline_navigation_enabled: true,
};

const TWEET_FEATURES = {
  rweb_tipjar_consumption_enabled: true,
  responsive_web_graphql_exclude_directive_enabled: true,
  verified_phone_label_enabled: false,
  creator_subscriptions_tweet_preview_api_enabled: true,
  responsive_web_graphql_timeline_navigation_enabled: true,
  responsive_web_graphql_skip_user_profile_image_extensions_enabled: false,
  communities_web_enable_tweet_community_results_fetch: true,
  c9s_tweet_anatomy_moderator_badge_enabled: true,
  articles_preview_enabled: true,
  tweetypie_unmention_optimization_enabled: true,
  responsive_web_edit_tweet_api_enabled: true,
  graphql_is_translatable_rweb_tweet_is_translatable_enabled: true,
  view_counts_everywhere_api_enabled: true,
  longform_notetweets_consumption_enabled: true,
  responsive_web_twitter_article_tweet_consumption_enabled: true,
  tweet_awards_web_tipping_enabled: false,
  creator_subscriptions_quote_tweet_preview_enabled: false,
  freedom_of_speech_not_reach_fetch_enabled: true,
  standardized_nudges_misinfo: true,
  tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled: true,
  rweb_video_timestamps_enabled: true,
  longform_notetweets_rich_text_read_enabled: true,
  longform_notetweets_inline_media_enabled: true,
  responsive_web_enhance_cards_enabled: false,
};

const CREATE_TWEET_FEATURES = {
  interactive_text_enabled: true,
  longform_notetweets_inline_media_enabled: false,
  responsive_web_text_conversations_enabled: false,
  tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled: false,
  vibe_api_enabled: false,
  rweb_lists_timeline_redesign_enabled: true,
  responsive_web_graphql_exclude_directive_enabled: true,
  verified_phone_label_enabled: false,
  creator_subscriptions_tweet_preview_api_enabled: true,
  responsive_web_graphql_timeline_navigation_enabled: true,
  responsive_web_graphql_skip_user_profile_image_extensions_enabled: false,
  tweetypie_unmention_optimization_enabled: true,
  responsive_web_edit_tweet_api_enabled: true,
  graphql_is_translatable_rweb_tweet_is_translatable_enabled: true,
  view_counts_everywhere_api_enabled: true,
  longform_notetweets_consumption_enabled: true,
  tweet_awards_web_tipping_enabled: false,
  freedom_of_speech_not_reach_fetch_enabled: true,
  standardized_nudges_misinfo: true,
  longform_notetweets_rich_text_read_enabled: true,
  responsive_web_enhance_cards_enabled: false,
  subscriptions_verification_info_enabled: true,
  subscriptions_verification_info_reason_enabled: true,
  subscriptions_verification_info_verified_since_enabled: true,
  super_follow_badge_privacy_enabled: false,
  super_follow_exclusive_tweet_notifications_enabled: false,
  super_follow_tweet_api_enabled: false,
  super_follow_user_api_enabled: false,
  android_graphql_skip_api_media_color_palette: false,
  creator_subscriptions_subscription_count_enabled: false,
  blue_business_profile_image_shape_enabled: false,
  unified_cards_ad_metadata_container_dynamic_card_content_query_enabled: false,
  rweb_video_timestamps_enabled: false,
  c9s_tweet_anatomy_moderator_badge_enabled: false,
  responsive_web_twitter_article_tweet_consumption_enabled: false,
};

// ---------------------------------------------------------------------------
// Generic API request with rate-limit retry
// ---------------------------------------------------------------------------

async function apiGet(
  url: string,
  auth: AuthConfig
): Promise<Record<string, any>> {
  const headers = apiHeaders(auth);

  let res: Response;
  let attempts = 0;
  do {
    res = await fetch(url, { method: "GET", headers });
    if (res.status === 429) {
      const resetStr = res.headers.get("x-rate-limit-reset");
      if (resetStr) {
        const waitMs = Math.max(
          1000,
          (parseInt(resetStr) - Date.now() / 1000) * 1000
        );
        await new Promise((r) => setTimeout(r, Math.min(waitMs, 60000)));
      }
    }
    attempts++;
  } while (res.status === 429 && attempts < 3);

  if (!res.ok) {
    const body = await res.text();
    throw new YMcpError(
      `API request failed (${res.status}): ${body.substring(0, 300)}`,
      "api_error",
      res.status
    );
  }

  return res.json() as Promise<Record<string, any>>;
}

async function apiPost(
  url: string,
  body: Record<string, any>,
  auth: AuthConfig,
  extraHeaders?: Record<string, string>
): Promise<Record<string, any>> {
  const headers: Record<string, string> = {
    ...apiHeaders(auth),
    "content-type": "application/json",
    origin: "https://x.com",
    referer: "https://x.com/compose/post",
    ...extraHeaders,
  };

  const res = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });

  const text = await res.text();
  let data: Record<string, any>;
  try {
    data = JSON.parse(text);
  } catch {
    throw new YMcpError(
      `Invalid JSON response: ${text.substring(0, 300)}`,
      "parse_error",
      res.status
    );
  }

  // Check for GraphQL-level errors
  if (data.errors?.length > 0) {
    const err = data.errors[0];
    throw new YMcpError(
      `X API error: ${err.message} (code ${err.code})`,
      err.name ?? "api_error",
      err.code ?? res.status
    );
  }

  return data;
}

// ---------------------------------------------------------------------------
// Read operations — direct API, no x-client-transaction-id needed
// ---------------------------------------------------------------------------

export async function getProfile(
  auth: AuthConfig,
  username: string
): Promise<Profile> {
  const params = new URLSearchParams();
  params.set(
    "variables",
    JSON.stringify({
      screen_name: username,
      withSafetyModeUserFields: true,
    })
  );
  params.set("features", JSON.stringify(PROFILE_FEATURES));
  params.set(
    "fieldToggles",
    JSON.stringify({ withAuxiliaryUserLabels: false })
  );

  const data = await apiGet(
    `${ENDPOINTS.UserByScreenName}?${params}`,
    auth
  );

  if (data.errors?.length > 0) {
    throw new YMcpError(data.errors[0].message, "user_error", 404);
  }

  const profile = parseProfileResponse(data);
  if (!profile) {
    throw new YMcpError(`User @${username} not found`, "not_found", 404);
  }
  return profile;
}

export async function getUserTweets(
  auth: AuthConfig,
  userId: string,
  count = 20
): Promise<TimelineResult> {
  if (count > 200) count = 200;

  const params = new URLSearchParams();
  params.set(
    "variables",
    JSON.stringify({
      userId,
      count,
      includePromotedContent: false,
      withQuickPromoteEligibilityTweetFields: true,
      withVoice: true,
      withV2Timeline: true,
    })
  );
  params.set("features", JSON.stringify(TWEET_FEATURES));
  params.set(
    "fieldToggles",
    JSON.stringify({ withArticlePlainText: false })
  );

  const data = await apiGet(`${ENDPOINTS.UserTweets}?${params}`, auth);
  return parseTimeline(data);
}

export async function getTweetById(
  auth: AuthConfig,
  tweetId: string
): Promise<Tweet> {
  const params = new URLSearchParams();
  params.set(
    "variables",
    JSON.stringify({
      tweetId,
      withCommunity: false,
      includePromotedContent: false,
      withVoice: false,
    })
  );
  params.set("features", JSON.stringify(TWEET_FEATURES));
  params.set("fieldToggles", JSON.stringify({ withArticleRichContentState: false }));

  const data = await apiGet(
    `${ENDPOINTS.TweetResultByRestId}?${params}`,
    auth
  );

  const tweet = parseTweetDetail(data);
  if (!tweet) {
    throw new YMcpError(
      `Tweet ${tweetId} not found`,
      "not_found",
      404
    );
  }
  return tweet;
}

// ---------------------------------------------------------------------------
// Write operations — require x-client-transaction-id for reliability
// ---------------------------------------------------------------------------

export async function sendTweet(
  auth: AuthConfig,
  text: string,
  replyToId?: string
): Promise<Record<string, any>> {
  const variables: Record<string, any> = {
    tweet_text: text,
    dark_request: false,
    media: { media_entities: [], possibly_sensitive: false },
    semantic_annotation_ids: [],
  };
  if (replyToId) {
    variables.reply = { in_reply_to_tweet_id: replyToId };
  }

  const data = await apiPost(
    ENDPOINTS.CreateTweet,
    { variables, features: CREATE_TWEET_FEATURES, fieldToggles: {} },
    auth
  );

  const tweetId =
    data?.data?.create_tweet?.tweet_results?.result?.rest_id;
  if (!tweetId) {
    throw new YMcpError(
      "Failed to extract tweet ID from response",
      "create_error",
      500
    );
  }

  return { tweetId, success: true };
}

export async function likeTweet(
  auth: AuthConfig,
  tweetId: string
): Promise<void> {
  await apiPost(
    ENDPOINTS.FavoriteTweet,
    { variables: { tweet_id: tweetId } },
    auth
  );
}

export async function retweet(
  auth: AuthConfig,
  tweetId: string
): Promise<void> {
  await apiPost(
    ENDPOINTS.CreateRetweet,
    { variables: { tweet_id: tweetId, dark_request: false } },
    auth
  );
}
