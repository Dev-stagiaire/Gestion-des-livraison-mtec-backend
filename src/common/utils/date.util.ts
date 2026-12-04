// src/common/utils/date.util.ts
import { DateTime } from 'luxon';

export function getDayRange(timezone: string, date: Date | string = new Date()) {
  const dt =
    typeof date === 'string'
      ? DateTime.fromISO(date, { zone: timezone })
      : DateTime.fromJSDate(date, { zone: timezone });

  if (!dt.isValid) throw new Error(`Date ou fuseau invalide : ${dt.invalidExplanation}`);

  const startOfDay = dt.startOf('day');
  return {
    start: startOfDay.toJSDate(),
    end: startOfDay.plus({ days: 1 }).toJSDate(),
    day: startOfDay.toISODate()!,
  };
}