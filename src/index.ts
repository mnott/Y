#!/usr/bin/env node
/**
 * Y — Twitter/X MCP server for Claude Code.
 *
 * Hybrid architecture:
 *   - Read operations via direct GraphQL API (fast, no browser needed)
 *   - Write operations via direct API (with x-client-transaction-id caveat)
 *   - Future: browser bootstrap for x-client-transaction-id generation
 *
 * Authentication: Cookie-based (TWITTER_COOKIES env var).
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

import { loadAuth } from "./auth.js";
import type { AuthConfig } from "./types.js";
import * as api from "./api.js";

// ---------------------------------------------------------------------------
// Server initialization
// ---------------------------------------------------------------------------

const server = new McpServer(
  { name: "y-mcp", version: "0.1.0" },
  {
    instructions: [
      "## Y — Twitter/X MCP for Claude Code",
      "",
      "Post tweets, read profiles, fetch timelines — all from Claude Code.",
      "",
      "### Available tools",
      "- `get_user_profile` — Fetch a user's profile by username",
      "- `get_user_tweets` — Fetch recent tweets from a user",
      "- `get_tweet_by_id` — Fetch a single tweet by ID",
      "- `send_tweet` — Post a new tweet (or reply to one)",
      "- `like_tweet` — Like a tweet by ID",
      "- `retweet` — Retweet a tweet by ID",
      "",
      "### Authentication",
      "Set TWITTER_COOKIES with auth_token, ct0, and twid from x.com.",
    ].join("\n"),
  }
);

let auth: AuthConfig;

function ensureAuth(): AuthConfig {
  if (!auth) auth = loadAuth();
  return auth;
}

function errorResponse(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`[y-mcp] Error: ${message}\n`);
  return {
    content: [{ type: "text" as const, text: `Error: ${message}` }],
    isError: true,
  };
}

// ---------------------------------------------------------------------------
// Tool: get_user_profile
// ---------------------------------------------------------------------------

server.registerTool(
  "get_user_profile",
  {
    description: "Fetch a Twitter/X user profile by username",
    inputSchema: {
      username: z
        .string()
        .min(1)
        .describe("Twitter username (without @)"),
    },
  },
  async ({ username }) => {
    try {
      const profile = await api.getProfile(ensureAuth(), username);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(profile, null, 2),
          },
        ],
      };
    } catch (err) {
      return errorResponse(err);
    }
  }
);

// ---------------------------------------------------------------------------
// Tool: get_user_tweets
// ---------------------------------------------------------------------------

server.registerTool(
  "get_user_tweets",
  {
    description: "Fetch recent tweets from a Twitter/X user",
    inputSchema: {
      username: z
        .string()
        .min(1)
        .describe("Twitter username (without @)"),
      count: z
        .number()
        .min(1)
        .max(200)
        .default(20)
        .describe("Number of tweets to fetch"),
    },
  },
  async ({ username, count }) => {
    try {
      // First resolve username to userId
      const profile = await api.getProfile(ensureAuth(), username);
      const result = await api.getUserTweets(
        ensureAuth(),
        profile.userId,
        count
      );
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                username,
                tweets: result.tweets,
                count: result.tweets.length,
              },
              null,
              2
            ),
          },
        ],
      };
    } catch (err) {
      return errorResponse(err);
    }
  }
);

// ---------------------------------------------------------------------------
// Tool: get_tweet_by_id
// ---------------------------------------------------------------------------

server.registerTool(
  "get_tweet_by_id",
  {
    description: "Fetch a specific tweet by its ID",
    inputSchema: {
      id: z.string().min(1).describe("Tweet ID"),
    },
  },
  async ({ id }) => {
    try {
      const tweet = await api.getTweetById(ensureAuth(), id);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(tweet, null, 2),
          },
        ],
      };
    } catch (err) {
      return errorResponse(err);
    }
  }
);

// ---------------------------------------------------------------------------
// Tool: send_tweet
// ---------------------------------------------------------------------------

server.registerTool(
  "send_tweet",
  {
    description:
      "Post a new tweet. Note: may be rate-limited by X anti-automation (error 226). " +
      "If that happens, use browser automation as fallback.",
    inputSchema: {
      text: z
        .string()
        .min(1)
        .max(280)
        .describe("Tweet content (max 280 characters)"),
      replyToTweetId: z
        .string()
        .optional()
        .describe("Tweet ID to reply to (optional)"),
    },
  },
  async ({ text, replyToTweetId }) => {
    try {
      const result = await api.sendTweet(
        ensureAuth(),
        text,
        replyToTweetId
      );
      // Fetch the full tweet to return
      const tweet = await api.getTweetById(
        ensureAuth(),
        result.tweetId
      );
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              { success: true, tweet },
              null,
              2
            ),
          },
        ],
      };
    } catch (err) {
      return errorResponse(err);
    }
  }
);

// ---------------------------------------------------------------------------
// Tool: like_tweet
// ---------------------------------------------------------------------------

server.registerTool(
  "like_tweet",
  {
    description: "Like a tweet by ID",
    inputSchema: {
      id: z.string().min(1).describe("Tweet ID to like"),
    },
  },
  async ({ id }) => {
    try {
      await api.likeTweet(ensureAuth(), id);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              success: true,
              message: `Liked tweet ${id}`,
            }),
          },
        ],
      };
    } catch (err) {
      return errorResponse(err);
    }
  }
);

// ---------------------------------------------------------------------------
// Tool: retweet
// ---------------------------------------------------------------------------

server.registerTool(
  "retweet",
  {
    description: "Retweet a tweet by ID",
    inputSchema: {
      id: z.string().min(1).describe("Tweet ID to retweet"),
    },
  },
  async ({ id }) => {
    try {
      await api.retweet(ensureAuth(), id);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              success: true,
              message: `Retweeted tweet ${id}`,
            }),
          },
        ],
      };
    } catch (err) {
      return errorResponse(err);
    }
  }
);

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  // Validate auth early
  try {
    loadAuth();
    process.stderr.write("[y-mcp] Authentication loaded successfully\n");
  } catch (err) {
    process.stderr.write(
      `[y-mcp] Warning: ${err instanceof Error ? err.message : err}\n`
    );
  }

  const transport = new StdioServerTransport();
  await server.connect(transport);
  process.stderr.write("[y-mcp] Server started\n");
}

main().catch((err) => {
  process.stderr.write(`[y-mcp] Fatal: ${err}\n`);
  process.exit(1);
});
