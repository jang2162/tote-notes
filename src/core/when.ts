/** How the app says when something was. Korean only, as all its words are. */

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

const two = (value: number) => String(value).padStart(2, "0");

/** How many midnights lie between `ms` and `now`. */
function daysBefore(ms: number, now: number): number {
  const midnight = (time: number) => {
    const day = new Date(time);
    // As UTC: a day is 24 hours there, whatever the clocks do here.
    return Date.UTC(day.getFullYear(), day.getMonth(), day.getDate());
  };
  return (midnight(now) - midnight(ms)) / DAY_MS;
}

/** 「3월 7일」, with the year when it is not this one. */
function dateLabel(ms: number, now: number): string {
  const day = new Date(ms);
  const date = `${day.getMonth() + 1}월 ${day.getDate()}일`;
  return day.getFullYear() === new Date(now).getFullYear()
    ? date
    : `${day.getFullYear()}년 ${date}`;
}

/** 「오늘 09:00」, 「어제 18:10」, 「3월 7일 14:10」. */
export function clockLabel(ms: number, now: number = Date.now()): string {
  const days = daysBefore(ms, now);
  const day = days === 0 ? "오늘" : days === 1 ? "어제" : dateLabel(ms, now);
  const time = new Date(ms);
  return `${day} ${two(time.getHours())}:${two(time.getMinutes())}`;
}

/** How long ago, in the words of @develma/ui's `RelativeTime`: 「방금」, 「3분 전」, 「2일 전」, and from
 * the seventh day on the date, with the year when that is long past. For the rows drawn without
 * React. */
export function agoLabel(ms: number, now: number = Date.now()): string {
  const gone = now - ms;
  if (gone < MINUTE_MS) return "방금";
  if (gone < HOUR_MS) return `${Math.floor(gone / MINUTE_MS)}분 전`;
  if (gone < DAY_MS) return `${Math.floor(gone / HOUR_MS)}시간 전`;
  if (gone < 7 * DAY_MS) return `${Math.floor(gone / DAY_MS)}일 전`;
  const day = new Date(ms);
  const [year, month, date] = [day.getFullYear(), day.getMonth() + 1, day.getDate()];
  return year === new Date(now).getFullYear() || gone < 180 * DAY_MS
    ? `${month}월 ${date}일`
    : `${year}. ${month}. ${date}.`;
}

/** When the snapshot named `20270311-181059` was taken: its folder's name is the local time. */
export function snapshotTime(name: string): number | null {
  const parts = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/.exec(name)?.slice(1).map(Number);
  if (!parts) return null;
  const [year, month, day, hour, minute, second] = parts;
  return new Date(year, month - 1, day, hour, minute, second).getTime();
}
