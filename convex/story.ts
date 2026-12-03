import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { getAuthUserId } from "@convex-dev/auth/server";
import { rateLimiter } from "./rateLimiter";
import { getOrCreateStats } from "./playerStats";

/**
 * STORY CAMPAIGN SAVES.
 *
 * The whole campaign profile (three save slots + the commendation bitmask) is
 * ONE compact JSON string on the player's existing playerStats row — no new
 * table, one small field, read once when the Solo screen opens and written only
 * at checkpoints, chapter ends and menu actions. Because it lives on that row,
 * account deletion (account.purgeUser) already removes it.
 *
 * Guests never reach this file: their progress stays in sessionStorage and is
 * gone when the tab closes.
 */

/** Matches MAX_STORY_BYTES in src/story/storySave.ts. */
const MAX_STORY_BYTES = 9000;
const MAX_SLOTS = 3;

export const getStory = query({
  args: {},
  returns: v.union(v.string(), v.null()),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    const stats = await ctx.db
      .query("playerStats")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    return stats?.story ?? null;
  },
});

export const saveStory = mutation({
  args: { story: v.string() },
  returns: v.object({ saved: v.boolean() }),
  handler: async (ctx, { story }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return { saved: false };
    if (story.length > MAX_STORY_BYTES) return { saved: false };
    // The client JSON.parses this on every load; never store something that
    // would poison that read on every device.
    try {
      const parsed: unknown = JSON.parse(story);
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return { saved: false };
      const slots = (parsed as { slots?: unknown }).slots;
      if (!Array.isArray(slots) || slots.length > MAX_SLOTS) return { saved: false };
    } catch {
      return { saved: false };
    }
    const { ok } = await rateLimiter.limit(ctx, "storySave", { key: userId });
    if (!ok) return { saved: false };
    const stats = await getOrCreateStats(ctx, userId);
    await ctx.db.patch(stats._id, { story, updatedAt: Date.now() });
    return { saved: true };
  },
});
