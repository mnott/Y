/**
 * Y MCP — Tweet and profile parsing from X GraphQL responses.
 *
 * Handles the 2026 X API quirks:
 *   - user.core vs user.legacy field split
 *   - timeline_v2 renamed to timeline
 *   - TweetWithVisibilityResults wrapper
 */

import type { Tweet, Profile, TimelineResult, MediaItem } from "./types.js";

// ---------------------------------------------------------------------------
// Profile parsing
// ---------------------------------------------------------------------------

export function parseProfile(
  user: Record<string, any>,
  isBlueVerified = false
): Profile {
  return {
    avatar: user.profile_image_url_https?.replace("_normal", ""),
    banner: user.profile_banner_url,
    biography: user.description,
    followersCount: user.followers_count ?? 0,
    followingCount: user.friends_count ?? 0,
    mediaCount: user.media_count ?? 0,
    isPrivate: user.protected ?? false,
    isVerified: user.verified ?? false,
    isBlueVerified,
    likesCount: user.favourites_count ?? 0,
    listedCount: user.listed_count ?? 0,
    location: user.location ?? "",
    name: user.name ?? "",
    pinnedTweetIds: user.pinned_tweet_ids_str,
    tweetsCount: user.statuses_count ?? 0,
    url: `https://x.com/${user.screen_name}`,
    userId: user.id_str ?? "",
    username: user.screen_name ?? "",
    joined: user.created_at
      ? new Date(Date.parse(user.created_at))
      : undefined,
    website: user.entities?.url?.urls?.[0]?.expanded_url,
  };
}

/**
 * Extract profile from a UserByScreenName or UserByRestId response.
 * Handles the core→legacy field migration.
 */
export function parseProfileResponse(
  data: Record<string, any>
): Profile | null {
  const userResult = data?.data?.user?.result;
  if (!userResult?.legacy) return null;

  const legacy = userResult.legacy;

  // X moved screen_name, name, created_at from legacy to core
  if (userResult.core) {
    if (userResult.core.screen_name)
      legacy.screen_name = userResult.core.screen_name;
    if (userResult.core.name) legacy.name = userResult.core.name;
    if (userResult.core.created_at)
      legacy.created_at = userResult.core.created_at;
  }
  legacy.id_str = userResult.rest_id;

  return parseProfile(legacy, userResult.is_blue_verified);
}

// ---------------------------------------------------------------------------
// Tweet parsing
// ---------------------------------------------------------------------------

function parseMediaGroups(media: any[]): {
  photos: MediaItem[];
  videos: MediaItem[];
} {
  const photos: MediaItem[] = [];
  const videos: MediaItem[] = [];

  for (const m of media) {
    if (m.type === "photo") {
      photos.push({
        id: m.id_str,
        url: m.media_url_https,
        alt: m.ext_alt_text,
      });
    } else if (m.type === "video" || m.type === "animated_gif") {
      const variants = m.video_info?.variants ?? [];
      const best = variants
        .filter((v: any) => v.content_type === "video/mp4")
        .sort((a: any, b: any) => (b.bitrate ?? 0) - (a.bitrate ?? 0))[0];
      if (best) {
        videos.push({
          id: m.id_str,
          url: best.url,
          preview: m.media_url_https,
        });
      }
    }
  }
  return { photos, videos };
}

/**
 * Merge user.core fields into user.legacy (X 2026 migration).
 */
function mergeCoreLegacy(userResult: Record<string, any> | undefined): void {
  if (!userResult?.core || !userResult?.legacy) return;
  const { core, legacy } = userResult;
  if (core.screen_name) legacy.screen_name = core.screen_name;
  if (core.name) legacy.name = core.name;
  if (core.created_at) legacy.created_at = core.created_at;
}

function parseLegacyTweet(
  user: Record<string, any> | undefined,
  tweet: Record<string, any> | undefined
): { success: boolean; tweet?: Tweet; err?: Error } {
  if (!tweet) return { success: false, err: new Error("Tweet not found") };
  if (!user) return { success: false, err: new Error("User not found") };

  if (!tweet.id_str) {
    if (!tweet.conversation_id_str)
      return { success: false, err: new Error("Tweet ID not found") };
    tweet.id_str = tweet.conversation_id_str;
  }

  const hashtags = tweet.entities?.hashtags ?? [];
  const mentions = tweet.entities?.user_mentions ?? [];
  const media = tweet.extended_entities?.media ?? [];
  const urls = tweet.entities?.urls ?? [];
  const { photos, videos } = parseMediaGroups(media);

  const tw: Tweet = {
    id: tweet.id_str,
    text: tweet.full_text ?? "",
    username: user.screen_name ?? "",
    name: user.name ?? "",
    userId: tweet.user_id_str ?? "",
    conversationId: tweet.conversation_id_str,
    permanentUrl: `https://x.com/${user.screen_name}/status/${tweet.id_str}`,
    likes: tweet.favorite_count ?? 0,
    retweets: tweet.retweet_count ?? 0,
    replies: tweet.reply_count ?? 0,
    bookmarkCount: tweet.bookmark_count,
    hashtags: hashtags.filter((h: any) => h.text).map((h: any) => h.text),
    mentions: mentions
      .filter((m: any) => m.id_str)
      .map((m: any) => ({
        id: m.id_str,
        username: m.screen_name,
        name: m.name,
      })),
    urls: urls
      .filter((u: any) => u.expanded_url)
      .map((u: any) => u.expanded_url),
    photos,
    videos,
    isReply: !!tweet.in_reply_to_status_id_str,
    isRetweet: !!(
      tweet.retweeted_status_id_str || tweet.retweeted_status_result?.result
    ),
    isQuoted: !!tweet.quoted_status_id_str,
    isPin: false,
    sensitiveContent: false,
    inReplyToStatusId: tweet.in_reply_to_status_id_str,
    retweetedStatusId: tweet.retweeted_status_id_str,
    quotedStatusId: tweet.quoted_status_id_str,
  };

  if (tweet.created_at) {
    tw.timeParsed = new Date(Date.parse(tweet.created_at));
    tw.timestamp = Math.floor(tw.timeParsed.valueOf() / 1000);
  }

  if (tweet.place?.id) {
    tw.place = tweet.place;
  }

  // Parse embedded retweet
  const rtResult = tweet.retweeted_status_result?.result;
  if (rtResult) {
    mergeCoreLegacy(rtResult?.core?.user_results?.result);
    const parsed = parseLegacyTweet(
      rtResult?.core?.user_results?.result?.legacy,
      rtResult?.legacy
    );
    if (parsed.success && parsed.tweet) {
      tw.retweetedStatus = parsed.tweet;
    }
  }

  const views = parseInt(tweet.ext_views?.count ?? "");
  if (!isNaN(views)) tw.views = views;

  return { success: true, tweet: tw };
}

/**
 * Parse a single tweet result from GraphQL response.
 */
export function parseResult(
  result: Record<string, any>
): { success: boolean; tweet?: Tweet; err?: Error } {
  // Long-form note tweet text
  const noteTweetText =
    result?.note_tweet?.note_tweet_results?.result?.text;
  if (result?.legacy && noteTweetText) {
    result.legacy.full_text = noteTweetText;
  }

  // Merge core→legacy for the tweet author
  mergeCoreLegacy(result?.core?.user_results?.result);

  const tweetResult = parseLegacyTweet(
    result?.core?.user_results?.result?.legacy,
    result?.legacy
  );
  if (!tweetResult.success) return tweetResult;

  // View count
  if (!tweetResult.tweet!.views && result?.views?.count) {
    const views = parseInt(result.views.count);
    if (!isNaN(views)) tweetResult.tweet!.views = views;
  }

  // Quoted tweet
  const quotedResult = result?.quoted_status_result?.result;
  if (quotedResult) {
    if (quotedResult.legacy && quotedResult.rest_id) {
      quotedResult.legacy.id_str = quotedResult.rest_id;
    }
    const quotedParsed = parseResult(quotedResult);
    if (quotedParsed.success && quotedParsed.tweet) {
      tweetResult.tweet!.quotedStatus = quotedParsed.tweet;
    }
  }

  return tweetResult;
}

/**
 * Parse a single timeline entry's content into a Tweet.
 */
function parseTimelineEntry(
  content: Record<string, any>,
  entryId: string
): Tweet | null {
  let result =
    content.tweet_results?.result ?? content.tweetResult?.result;

  // Unwrap TweetWithVisibilityResults
  if (result?.__typename === "TweetWithVisibilityResults" && result?.tweet) {
    result = result.tweet;
  }

  if (result?.__typename === "Tweet" || result?.legacy) {
    if (result?.legacy) {
      result.legacy.id_str =
        result.rest_id ??
        entryId.replace("conversation-", "").replace("tweet-", "");
    }
    const parsed = parseResult(result);
    if (parsed.success && parsed.tweet) return parsed.tweet;
  }
  return null;
}

/**
 * Parse a full timeline response (UserTweets, TweetDetail, etc.).
 * Handles both timeline_v2 and timeline keys (X renamed it in 2026).
 */
export function parseTimeline(
  data: Record<string, any>
): TimelineResult {
  const tweets: Tweet[] = [];
  let bottomCursor: string | undefined;
  let topCursor: string | undefined;

  // X renamed timeline_v2 → timeline in 2026
  const instructions =
    data?.data?.user?.result?.timeline_v2?.timeline?.instructions ??
    data?.data?.user?.result?.timeline?.timeline?.instructions ??
    [];

  for (const instruction of instructions) {
    for (const entry of instruction.entries ?? []) {
      const entryContent = entry.content;
      if (!entryContent) continue;

      if (entryContent.cursorType === "Bottom") {
        bottomCursor = entryContent.value;
        continue;
      }
      if (entryContent.cursorType === "Top") {
        topCursor = entryContent.value;
        continue;
      }

      const id: string = entry.entryId ?? "";
      if (
        !["tweet", "profile-conversation"].some((t) => id.startsWith(t))
      )
        continue;

      if (entryContent.itemContent) {
        const tweet = parseTimelineEntry(entryContent.itemContent, id);
        if (tweet) tweets.push(tweet);
      } else if (entryContent.items) {
        for (const item of entryContent.items) {
          if (item.item?.itemContent) {
            const tweet = parseTimelineEntry(
              item.item.itemContent,
              id
            );
            if (tweet) tweets.push(tweet);
          }
        }
      }
    }
  }

  return { tweets, next: bottomCursor, previous: topCursor };
}

/**
 * Parse a TweetDetail response for a single tweet.
 */
export function parseTweetDetail(
  data: Record<string, any>
): Tweet | null {
  const instructions =
    data?.data?.tweetResult?.result ??
    null;

  // Direct result path (TweetResultByRestId)
  if (instructions) {
    if (instructions.legacy) {
      instructions.legacy.id_str = instructions.rest_id;
    }
    const parsed = parseResult(instructions);
    if (parsed.success && parsed.tweet) return parsed.tweet;
  }

  // TweetDetail path (threaded view)
  const detailInstructions =
    data?.data?.threaded_conversation_with_injections_v2?.instructions ?? [];
  for (const instruction of detailInstructions) {
    for (const entry of instruction.entries ?? []) {
      if (entry.content?.itemContent) {
        const tweet = parseTimelineEntry(
          entry.content.itemContent,
          entry.entryId ?? ""
        );
        if (tweet) return tweet;
      }
    }
  }

  return null;
}
