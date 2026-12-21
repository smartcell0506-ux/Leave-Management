export interface CircleSeatSnippet {
  id: string;
  seat_code: string;
  title_en: string;
  title_hi: string;
  user_id?: string | null;
  acting_user_id?: string | null;
  current_officer_name: string | null;
}

export interface CircleInfo {
  circleKey: string;
  titleEn: string;
  titleHi: string;
  coName: string | null;
  sortOrder: number;
}

export function resolveUnitCircleInfo(
  unitId: string,
  unitType: string,
  l2SeatIdByUnitId: Record<string, string>,
  seatsById: Record<string, CircleSeatSnippet>,
  profilesById?: Record<string, { full_name?: string | null }>
): CircleInfo {
  const l2Id = l2SeatIdByUnitId[unitId];
  const l2Seat = l2Id ? seatsById[l2Id] : undefined;

  if (l2Seat) {
    const resolvedOfficerName =
      (l2Seat.user_id && profilesById?.[l2Seat.user_id]?.full_name) ||
      (l2Seat.acting_user_id && profilesById?.[l2Seat.acting_user_id]?.full_name) ||
      l2Seat.current_officer_name;

    return {
      circleKey: l2Seat.id,
      titleEn: l2Seat.title_en,
      titleHi: l2Seat.title_hi || l2Seat.title_en,
      coName: resolvedOfficerName ?? null,
      sortOrder: 1,
    };
  }

  if (unitType === 'THANA') {
    return {
      circleKey: 'OTHER_THANA',
      titleEn: 'Special / Unmapped Thanas',
      titleHi: 'विशेष / अन्य थाने',
      coName: null,
      sortOrder: 2,
    };
  }

  return {
    circleKey: 'HQ_OFFICES',
    titleEn: 'Reserve Police Line / Wings / Peshi / Offices',
    titleHi: 'रिजर्व पुलिस लाइन / विंग / पेशी / कार्यालय',
    coName: null,
    sortOrder: 3,
  };
}

export function groupRowsByCircle<T extends { circle: CircleInfo; unit: { name_en: string } }>(
  rows: T[]
): Array<{ circle: CircleInfo; rows: T[] }> {
  const map = new Map<string, { circle: CircleInfo; rows: T[] }>();

  for (const row of rows) {
    const existing = map.get(row.circle.circleKey);
    if (existing) {
      existing.rows.push(row);
    } else {
      map.set(row.circle.circleKey, { circle: row.circle, rows: [row] });
    }
  }

  const groups = Array.from(map.values());
  groups.sort((a, b) => {
    if (a.circle.sortOrder !== b.circle.sortOrder) {
      return a.circle.sortOrder - b.circle.sortOrder;
    }
    return a.circle.titleEn.localeCompare(b.circle.titleEn);
  });

  for (const g of groups) {
    g.rows.sort((a, b) => a.unit.name_en.localeCompare(b.unit.name_en));
  }

  return groups;
}
