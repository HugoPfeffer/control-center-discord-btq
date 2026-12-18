/**
 * bebu's image renderer (docs/17-bebu-plan.md, Design Handoff). The trees are
 * built here and drawn by @platform/render at SCALE (2x): Satori lays them
 * out at 1x and resvg zooms. Nothing in this folder reads the network or writes
 * to disk during a render.
 */
import { warmRenderer, type Node, type RenderLog, type Size } from '@platform/render';
import { getFonts } from './fonts.js';
import { Leaderboard, leaderboardSize } from './components/Leaderboard.js';
import { RankBadge, profileSize } from './components/RankBadge.js';
import type { LeaderboardModel, ProfileModel } from '../types.js';

export { getFonts } from './fonts.js';
export { canvasName } from './text.js';
export { leaderboardSize, MAX_ROWS } from './components/Leaderboard.js';
export { profileSize, PROFILE_HEIGHT } from './components/RankBadge.js';

/** Output scale: the images are drawn at 1x in the design and exported at 2x. */
export const SCALE = 2;

/** The Leaderboard tree and its 1x size (720 wide). */
export function leaderboardTree(model: LeaderboardModel): { tree: Node; size: Size } {
  const { tree } = Leaderboard(model);
  return { tree, size: leaderboardSize(model.rows.length) };
}

/** The profile card tree and its 1x size (400 wide). */
export function profileTree(model: ProfileModel): { tree: Node; size: Size } {
  return { tree: RankBadge(model), size: profileSize() };
}

/** Startup self-render with bebu's fonts (docs/14, section 2.8). Call from onReady. */
export async function warmBebuRenderer(logger: RenderLog): Promise<void> {
  await warmRenderer(logger, getFonts());
}
