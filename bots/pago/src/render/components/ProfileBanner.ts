/**
 * The /stats banner (docs/14-pago-images-plan.md, sections 2.10 and 4.5). 960 × 416
 * without a figure; 960 × 528 with one (D-50), where the card sits 112 px down
 * under a transparent headroom, the figure rises out of it and a front plate
 * carries the stat and the achievements. Layout follows bundle.css
 * (`.pg-banner-fig`, `.pg-banner-plate`).
 */
import type { Achievement, StatsModel } from '../../profile.js';
import { formatNumber, positionLabel, seasonLabel, weekLabel } from '../format.js';
import type { FigureArt } from '../figure-pick.js';
import { Card } from '../primitives/Card.js';
import { AchievementBadge } from '../primitives/AchievementBadge.js';
import { Avatar } from '../primitives/Avatar.js';
import { Figure } from '../primitives/Figure.js';
import { Label } from '../primitives/Label.js';
import { Medal, tierForPosition } from '../primitives/Medal.js';
import { Motif } from '../primitives/Motif.js';
import { Panel, ShadowStrip } from '../primitives/Panel.js';
import { StreakWeek } from '../primitives/StreakWeek.js';
import { BANNER_STAT_SIZE, Stat } from '../primitives/Stat.js';
import { Target } from '../primitives/Target.js';
import { h, type Node } from '@platform/render';
import { SIZE, SPACE, TYPE, type ColorTokens } from '../tokens.js';

export const BANNER_SIZE = { width: 960, height: 416 } as const;

/** Canvas height with a figure: the 112 px headroom above the 416 px card. */
const FIGURE_BANNER_HEIGHT = SIZE.figureHeadroom + BANNER_SIZE.height;
/** The top row stops short of the figure: its right margin (bundle.css `.pg-banner-fig .pg-banner-top`). */
const FIGURE_TOP_MARGIN = 320;
/** The plate's top edge, 88 px below the headroom (bundle.css `.pg-banner-plate`). */
const PLATE_TOP = SIZE.figureHeadroom + 88;
/** The plate's stat and achievements, both drawn at 80 px. */
const PLATE_SIZE = 80;

/** The canvas size of the banner: 960 × 416, or 960 × 528 with a figure. */
export function bannerSize(hasFigure: boolean): { width: number; height: number } {
  return {
    width: BANNER_SIZE.width,
    height: hasFigure ? FIGURE_BANNER_HEIGHT : BANNER_SIZE.height,
  };
}

/** The id column's labels ellipsise at its edge rather than run under the stat. */
const CLIPPED = { overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 } as const;

/** Target first, diamond second, shield last (section 4.5). */
const KIND_ORDER: Readonly<Record<Achievement['kind'], number>> = {
  checkins: 0,
  streak: 1,
  season: 2,
};

/** The stat: treinos on the big flaps, points on the small flap row under them (bundle.js, ProfileBanner). */
function statFor(model: StatsModel, t: ColorTokens, size: number): Node {
  const checkins = formatNumber(model.checkins);
  const secondary = { value: formatNumber(model.total), label: model.pointWord };
  return Stat({
    t,
    value: checkins,
    label: model.checkinWord,
    size,
    align: 'end',
    secondary,
  });
}

function achievementBadges(
  achievements: readonly Achievement[],
  t: ColorTokens,
  size?: number,
): Node[] {
  return achievements.map((a) =>
    AchievementBadge({
      t,
      kind: a.kind,
      value: a.value,
      tier: a.tier,
      ...(size === undefined ? {} : { size }),
    }),
  );
}

/**
 * The banner. With `art` it is drawn with the figure: the caller passes the
 * same art the model's `figure` names, or null for no figure (the size then is
 * `bannerSize(false)`).
 */
export function ProfileBanner(
  model: StatsModel,
  t: ColorTokens,
  art: FigureArt | null = null,
): Node {
  const figure = art !== null;
  const podium = model.position === undefined ? null : tierForPosition(model.position);
  const achievements = [...model.achievements]
    .sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind])
    .slice(0, 3);

  const who = h(
    'div',
    {
      style: {
        display: 'flex',
        position: 'relative',
        flexShrink: 0,
        width: SIZE.avatarBanner,
        height: SIZE.avatarBanner,
      },
    },
    Avatar(
      {
        size: SIZE.avatarBanner,
        name: model.name,
        tier: podium ?? 'pago',
        ...(model.avatar === null ? {} : { png: model.avatar }),
      },
      t,
    ),
    model.position === undefined
      ? null
      : Medal(
          {
            position: model.position,
            size: SIZE.medalBanner,
            style: { position: 'absolute', right: -12, bottom: -8 },
          },
          t,
        ),
  );

  // The name takes what the Stat leaves; its ellipsis lives on its own element.
  const idColumn = h(
    'div',
    {
      style: {
        display: 'flex',
        flexDirection: 'column',
        flexGrow: 1,
        flexShrink: 1,
        minWidth: 0,
        gap: SPACE[3],
      },
    },
    h(
      'div',
      {
        style: {
          ...TYPE.memberName,
          color: t.ink,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        },
      },
      model.name,
    ),
    model.position === undefined
      ? null
      : Label({ text: positionLabel(model.position), style: CLIPPED }, t),
    Label({ text: seasonLabel(model.season), style: CLIPPED }, t),
  );

  const top = h(
    'div',
    {
      style: {
        display: 'flex',
        position: 'relative',
        alignItems: 'center',
        gap: SPACE[8],
        height: SIZE.avatarBanner,
        ...(figure ? { marginRight: FIGURE_TOP_MARGIN } : {}),
      },
    },
    who,
    idColumn,
    figure ? null : statFor(model, t, BANNER_STAT_SIZE),
  );

  const bottom = h(
    'div',
    {
      style: {
        display: 'flex',
        position: 'relative',
        alignItems: 'flex-end',
        justifyContent: 'space-between',
        gap: SPACE[6],
        ...(figure ? { marginRight: SIZE.plateWidth } : {}),
      },
    },
    h(
      'div',
      { style: { display: 'flex', flexDirection: 'column', gap: SPACE[3] } },
      Label({ text: weekLabel(model.streak) }, t),
      StreakWeek({ t, days: model.week, start: model.weekStart }),
    ),
    figure
      ? null
      : h(
          'div',
          { style: { display: 'flex', gap: SPACE[3] } },
          ...achievementBadges(achievements, t),
        ),
  );

  if (art === null) {
    return Card(
      {
        width: BANNER_SIZE.width,
        height: BANNER_SIZE.height,
        notch: SIZE.notch,
        style: {
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: SPACE[12],
        },
        // Both rows are positioned too: Satori paints positioned boxes after
        // in-flow ones, as CSS does, so the absolute Motif would cover them.
        children: [Motif({}, t), top, bottom],
      },
      t,
    );
  }

  // The card sits 112 px down, under the headroom; the crosshair motif gives way to the target.
  const card = Card(
    {
      width: BANNER_SIZE.width,
      height: BANNER_SIZE.height,
      notch: SIZE.notch,
      position: 'absolute',
      style: {
        top: SIZE.figureHeadroom,
        left: 0,
        flexDirection: 'column',
        justifyContent: 'space-between',
        padding: SPACE[12],
      },
      children: [
        Target(
          { style: { position: 'absolute', top: SPACE[6], left: 600 }, width: 312, height: 175 },
          t,
        ),
        top,
        bottom,
      ],
    },
    t,
  );

  const plate = Panel(
    {
      style: {
        position: 'absolute',
        top: PLATE_TOP,
        right: SPACE[6],
        bottom: SPACE[6],
        width: SIZE.plateWidth,
        padding: SPACE[4],
        justifyContent: 'space-between',
        alignItems: 'flex-end',
      },
      children: [
        statFor(model, t, PLATE_SIZE),
        h(
          'div',
          { style: { display: 'flex', gap: SPACE[3] } },
          ...achievementBadges(achievements, t, PLATE_SIZE),
        ),
      ],
    },
    t,
  );

  return h(
    'div',
    {
      style: {
        display: 'flex',
        position: 'relative',
        width: BANNER_SIZE.width,
        height: FIGURE_BANNER_HEIGHT,
      },
    },
    card,
    ...Figure({ art, width: SIZE.figureBanner, left: 584, top: 0 }, t),
    ShadowStrip(
      {
        style: {
          position: 'absolute',
          top: PLATE_TOP - 24,
          right: SPACE[6],
          width: SIZE.plateWidth,
        },
      },
      t,
    ),
    plate,
  );
}
