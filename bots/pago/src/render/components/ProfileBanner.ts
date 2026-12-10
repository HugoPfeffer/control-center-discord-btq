/**
 * The /stats banner: 960 × 416, drawn from the StatsModel (docs/14-pago-images-plan.md,
 * sections 2.10 and 4.5). No figure variant (D-49 (7)).
 */
import type { Achievement, StatsModel } from '../../profile.js';
import { formatNumber, positionLabel, seasonLabel, weekLabel } from '../format.js';
import { Card } from '../primitives/Card.js';
import { AchievementBadge } from '../primitives/AchievementBadge.js';
import { Avatar } from '../primitives/Avatar.js';
import { Label } from '../primitives/Label.js';
import { Medal, tierForPosition } from '../primitives/Medal.js';
import { Motif } from '../primitives/Motif.js';
import { StreakWeek } from '../primitives/StreakWeek.js';
import { pickStatSize, Stat } from '../primitives/Stat.js';
import { h, type Node } from '../h.js';
import { SIZE, SPACE, TYPE, type ColorTokens } from '../tokens.js';

export const BANNER_SIZE = { width: 960, height: 416 } as const;

/** The id column's labels ellipsise at its edge rather than run under the stat. */
const CLIPPED = { overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 } as const;

/** Target first, diamond second, shield last (section 4.5). */
const KIND_ORDER: Readonly<Record<Achievement['kind'], number>> = {
  checkins: 0,
  streak: 1,
  season: 2,
};

/** The stat's flaps: check-ins over points when check-ins are shown, else the total alone. */
function statFor(model: StatsModel, t: ColorTokens): Node {
  const total = formatNumber(model.total);
  if (model.showCheckins) {
    const checkins = formatNumber(model.checkins);
    const secondary = { value: total, label: model.pointWord };
    return Stat({
      t,
      value: checkins,
      label: model.checkinWord,
      size: pickStatSize({ value: checkins, label: model.checkinWord }, secondary),
      align: 'end',
      secondary,
    });
  }
  return Stat({
    t,
    value: total,
    label: model.pointWord,
    size: pickStatSize({ value: total, label: model.pointWord }, null),
    align: 'end',
  });
}

export function ProfileBanner(model: StatsModel, t: ColorTokens): Node {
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
      },
    },
    who,
    idColumn,
    statFor(model, t),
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
      },
    },
    h(
      'div',
      { style: { display: 'flex', flexDirection: 'column', gap: SPACE[3] } },
      Label({ text: weekLabel(model.streak) }, t),
      StreakWeek({ t, days: model.week, start: model.weekStart }),
    ),
    h(
      'div',
      { style: { display: 'flex', gap: SPACE[3] } },
      ...achievements.map((a) =>
        AchievementBadge({ t, kind: a.kind, value: a.value, tier: a.tier }),
      ),
    ),
  );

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
