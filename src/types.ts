/**
 * Y MCP — Type definitions for Twitter/X API interactions.
 */

export interface Tweet {
  id: string;
  text: string;
  username: string;
  name: string;
  userId: string;
  conversationId?: string;
  permanentUrl: string;
  likes: number;
  retweets: number;
  replies: number;
  views?: number;
  bookmarkCount?: number;
  hashtags: string[];
  mentions: Mention[];
  urls: string[];
  photos: MediaItem[];
  videos: MediaItem[];
  timeParsed?: Date;
  timestamp?: number;
  isReply: boolean;
  isRetweet: boolean;
  isQuoted: boolean;
  isPin: boolean;
  inReplyToStatusId?: string;
  retweetedStatusId?: string;
  quotedStatusId?: string;
  quotedStatus?: Tweet;
  retweetedStatus?: Tweet;
  sensitiveContent: boolean;
  place?: Place;
}

export interface Mention {
  id: string;
  username: string;
  name: string;
}

export interface MediaItem {
  id?: string;
  url: string;
  preview?: string;
  alt?: string;
}

export interface Place {
  id: string;
  full_name: string;
  name: string;
  country: string;
  country_code: string;
}

export interface Profile {
  avatar?: string;
  banner?: string;
  biography?: string;
  followersCount: number;
  followingCount: number;
  mediaCount: number;
  isPrivate: boolean;
  isVerified: boolean;
  isBlueVerified: boolean;
  likesCount: number;
  listedCount: number;
  location: string;
  name: string;
  pinnedTweetIds?: string[];
  tweetsCount: number;
  url: string;
  userId: string;
  username: string;
  joined?: Date;
  website?: string;
}

export interface TimelineResult {
  tweets: Tweet[];
  next?: string;
  previous?: string;
}

export interface ApiResult<T> {
  success: boolean;
  value?: T;
  err?: Error;
}

export interface AuthConfig {
  bearerToken: string;
  cookies: string[];
  csrfToken: string;
}

export class YMcpError extends Error {
  code: string;
  status: number;
  constructor(message: string, code: string, status: number) {
    super(message);
    this.name = "YMcpError";
    this.code = code;
    this.status = status;
  }
}
